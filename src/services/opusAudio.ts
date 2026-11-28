export interface OpusAudioInfo {
  container: 'ogg-opus' | 'webm-opus' | 'unknown';
  version: number;
  channels: number;
  channelLabel: string;
  preSkip: number;
  inputSampleRate: number;
  outputGainDb: number;
  mappingFamily: number;
  vendor: string;
  durationSec: number | null;
  bitrateKbps: number | null;
  tags: Record<string, string>;
  title?: string;
  artist?: string;
  album?: string;
  date?: string;
  genre?: string;
  comment?: string;
  coverDataUrl?: string;
}

export interface OpusWaveformData {
  peaks: number[];
  duration: number;
  sampleRate: number;
  channels: number;
}

const OPUS_SAMPLE_RATE = 48_000;

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readInt16LE(bytes: Uint8Array, offset: number): number {
  const val = bytes[offset] | (bytes[offset + 1] << 8);
  return val & 0x8000 ? val - 0x10000 : val;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint64LEAsNumber(bytes: Uint8Array, offset: number): number {
  const lo = readUint32LE(bytes, offset);
  const hi = readUint32LE(bytes, offset + 4);
  if (hi === 0xffffffff && lo === 0xffffffff) return -1;
  return hi * 0x100000000 + lo;
}

function matchAscii(bytes: Uint8Array, offset: number, str: string): boolean {
  if (offset + str.length > bytes.length) return false;
  for (let i = 0; i < str.length; i++) {
    if (bytes[offset + i] !== str.charCodeAt(i)) return false;
  }
  return true;
}

function formatChannelLabel(channels: number): string {
  if (channels === 1) return 'Mono (1 ch)';
  if (channels === 2) return 'Estéreo (2 ch)';
  if (channels === 6) return '5.1 Surround (6 ch)';
  if (channels === 8) return '7.1 Surround (8 ch)';
  return `${channels} canais`;
}

export function detectOpusContainer(
  headerBytes: Uint8Array
): 'ogg-opus' | 'webm-opus' | 'unknown' {
  if (headerBytes.length >= 4 && matchAscii(headerBytes, 0, 'OggS')) {
    return 'ogg-opus';
  }
  if (
    headerBytes.length >= 4 &&
    headerBytes[0] === 0x1a &&
    headerBytes[1] === 0x45 &&
    headerBytes[2] === 0xdf &&
    headerBytes[3] === 0xa3
  ) {
    return 'webm-opus';
  }
  return 'unknown';
}

/**
 * Wraps an Opus file with the proper container MIME type (`audio/ogg; codecs=opus`
 * or `audio/webm; codecs=opus`) by inspecting its binary magic bytes.
 * Local files read via File System Access API often report an empty MIME type for `.opus`,
 * which causes some browsers to refuse playback unless the MIME type is explicit.
 */
export async function prepareOpusPlaybackBlob(file: File): Promise<{
  blob: Blob;
  mimeType: string;
  container: 'ogg-opus' | 'webm-opus' | 'unknown';
}> {
  const headBuf = await file.slice(0, 16).arrayBuffer();
  const container = detectOpusContainer(new Uint8Array(headBuf));
  const mimeType =
    container === 'webm-opus'
      ? 'audio/webm; codecs=opus'
      : 'audio/ogg; codecs=opus';

  if (file.type === mimeType) {
    return { blob: file, mimeType, container };
  }
  return {
    blob: new Blob([file], { type: mimeType }),
    mimeType,
    container,
  };
}

function parseFlacPictureBlockBase64(b64: string): string | undefined {
  try {
    const clean = b64.replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const view = new DataView(bytes.buffer);
    if (bytes.length < 32) return undefined;
    let offset = 4; // picture type (uint32 BE)
    const mimeLen = view.getUint32(offset, false);
    offset += 4;
    if (offset + mimeLen > bytes.length) return undefined;
    const mime = new TextDecoder('ascii').decode(
      bytes.subarray(offset, offset + mimeLen)
    );
    offset += mimeLen;

    const descLen = view.getUint32(offset, false);
    offset += 4 + descLen;
    offset += 16; // width, height, depth, colors (4x uint32 BE)
    if (offset + 4 > bytes.length) return undefined;
    const dataLen = view.getUint32(offset, false);
    offset += 4;
    if (dataLen <= 0 || offset + dataLen > bytes.length) return undefined;

    const imgBytes = bytes.subarray(offset, offset + dataLen);
    let imgBin = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < imgBytes.length; i += chunkSize) {
      imgBin += String.fromCharCode(
        ...imgBytes.subarray(i, Math.min(i + chunkSize, imgBytes.length))
      );
    }
    const safeMime =
      mime && /^image\/(jpeg|jpg|png|webp|gif)$/i.test(mime)
        ? mime
        : 'image/jpeg';
    return `data:${safeMime};base64,${btoa(imgBin)}`;
  } catch {
    return undefined;
  }
}

/**
 * Extracts complete logical packets from Ogg pages in `bytes` (up to `maxPackets`).
 */
function extractOggPackets(bytes: Uint8Array, maxPackets = 3): Uint8Array[] {
  const packets: Uint8Array[] = [];
  let currentChunks: Uint8Array[] = [];
  let offset = 0;

  while (offset + 27 <= bytes.length && packets.length < maxPackets) {
    if (!matchAscii(bytes, offset, 'OggS')) {
      offset += 1;
      continue;
    }
    const numSegments = bytes[offset + 26];
    const segTableStart = offset + 27;
    const dataStart = segTableStart + numSegments;
    if (dataStart > bytes.length) break;

    let bodyCursor = dataStart;
    for (let i = 0; i < numSegments; i++) {
      const lace = bytes[segTableStart + i];
      if (bodyCursor + lace > bytes.length) {
        bodyCursor = bytes.length;
        break;
      }
      if (lace > 0) {
        currentChunks.push(bytes.subarray(bodyCursor, bodyCursor + lace));
      }
      bodyCursor += lace;

      if (lace < 255) {
        // Packet boundary reached
        const totalLen = currentChunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Uint8Array(totalLen);
        let pos = 0;
        for (const chunk of currentChunks) {
          merged.set(chunk, pos);
          pos += chunk.length;
        }
        packets.push(merged);
        currentChunks = [];
        if (packets.length >= maxPackets) break;
      }
    }

    offset = bodyCursor;
  }

  return packets;
}

/**
 * Scans the tail of an Ogg file for the highest valid granule position to compute
 * exact RFC 7845 Opus duration without decoding the entire file.
 */
function findLastOggGranulePosition(tailBytes: Uint8Array): number | null {
  let lastGranule = -1;
  for (let i = 0; i <= tailBytes.length - 27; i++) {
    if (
      tailBytes[i] === 0x4f &&
      tailBytes[i + 1] === 0x67 &&
      tailBytes[i + 2] === 0x67 &&
      tailBytes[i + 3] === 0x53 &&
      tailBytes[i + 4] === 0x00 // Ogg stream structure version 0
    ) {
      const granule = readUint64LEAsNumber(tailBytes, i + 6);
      if (granule > lastGranule) {
        lastGranule = granule;
      }
    }
  }
  return lastGranule > 0 ? lastGranule : null;
}

/**
 * Parses real binary Ogg Opus headers (`OpusHead` + `OpusTags` per RFC 7845)
 * and computes exact duration and average bitrate directly from the file bytes.
 */
export async function parseOpusMetadata(
  file: File
): Promise<OpusAudioInfo | null> {
  try {
    const headSliceLen = Math.min(file.size, 256 * 1024);
    const headBytes = new Uint8Array(
      await file.slice(0, headSliceLen).arrayBuffer()
    );
    const container = detectOpusContainer(headBytes);

    if (container === 'webm-opus') {
      return {
        container: 'webm-opus',
        version: 1,
        channels: 2,
        channelLabel: 'Estéreo (WebM/Opus)',
        preSkip: 0,
        inputSampleRate: OPUS_SAMPLE_RATE,
        outputGainDb: 0,
        mappingFamily: 0,
        vendor: 'WebM / Matroska Opus',
        durationSec: null,
        bitrateKbps: null,
        tags: {},
      };
    }

    if (container !== 'ogg-opus') {
      return null;
    }

    const packets = extractOggPackets(headBytes, 3);
    const headPacket = packets.find(
      (p) => p.length >= 19 && matchAscii(p, 0, 'OpusHead')
    );
    if (!headPacket) {
      return null;
    }

    const version = headPacket[8];
    const channels = Math.max(1, headPacket[9]);
    const preSkip = readUint16LE(headPacket, 10);
    const inputSampleRate = readUint32LE(headPacket, 12) || OPUS_SAMPLE_RATE;
    const outputGainQ78 = readInt16LE(headPacket, 16);
    const outputGainDb = Math.round((outputGainQ78 / 256) * 10) / 10;
    const mappingFamily = headPacket[18];

    // Parse OpusTags (Vorbis Comments)
    let vendor = 'libopus';
    const tags: Record<string, string> = {};
    let coverDataUrl: string | undefined;

    const tagsPacket = packets.find(
      (p) => p.length >= 16 && matchAscii(p, 0, 'OpusTags')
    );
    if (tagsPacket) {
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let cursor = 8;
      if (cursor + 4 <= tagsPacket.length) {
        const vendorLen = readUint32LE(tagsPacket, cursor);
        cursor += 4;
        if (vendorLen > 0 && cursor + vendorLen <= tagsPacket.length) {
          vendor =
            decoder
              .decode(tagsPacket.subarray(cursor, cursor + vendorLen))
              .trim() || 'libopus';
          cursor += vendorLen;
        }
      }
      if (cursor + 4 <= tagsPacket.length) {
        const commentCount = Math.min(200, readUint32LE(tagsPacket, cursor));
        cursor += 4;
        for (let i = 0; i < commentCount; i++) {
          if (cursor + 4 > tagsPacket.length) break;
          const commentLen = readUint32LE(tagsPacket, cursor);
          cursor += 4;
          if (cursor + commentLen > tagsPacket.length) break;
          const rawComment = decoder.decode(
            tagsPacket.subarray(cursor, cursor + commentLen)
          );
          cursor += commentLen;
          const eqIdx = rawComment.indexOf('=');
          if (eqIdx > 0) {
            const key = rawComment.slice(0, eqIdx).trim().toUpperCase();
            const value = rawComment.slice(eqIdx + 1).trim();
            if (key === 'METADATA_BLOCK_PICTURE') {
              if (!coverDataUrl) {
                coverDataUrl = parseFlacPictureBlockBase64(value);
              }
            } else if (value) {
              tags[key] = tags[key] ? `${tags[key]}, ${value}` : value;
            }
          }
        }
      }
    }

    // Compute exact duration from last Ogg page granule position
    const tailLen = Math.min(file.size, 65_536);
    const tailBytes =
      tailLen === headSliceLen && file.size <= headSliceLen
        ? headBytes
        : new Uint8Array(
            await file.slice(file.size - tailLen, file.size).arrayBuffer()
          );

    const lastGranule = findLastOggGranulePosition(tailBytes);
    let durationSec: number | null = null;
    if (lastGranule !== null && lastGranule > preSkip) {
      durationSec = (lastGranule - preSkip) / OPUS_SAMPLE_RATE;
    }

    const bitrateKbps =
      durationSec && durationSec > 0.1
        ? Math.max(1, Math.round((file.size * 8) / (durationSec * 1000)))
        : null;

    return {
      container: 'ogg-opus',
      version,
      channels,
      channelLabel: formatChannelLabel(channels),
      preSkip,
      inputSampleRate,
      outputGainDb,
      mappingFamily,
      vendor,
      durationSec,
      bitrateKbps,
      tags,
      title: tags.TITLE || undefined,
      artist: tags.ARTIST || tags.ALBUMARTIST || undefined,
      album: tags.ALBUM || undefined,
      date: tags.DATE || tags.YEAR || undefined,
      genre: tags.GENRE || undefined,
      comment: tags.COMMENT || tags.DESCRIPTION || undefined,
      coverDataUrl,
    };
  } catch {
    return null;
  }
}

/**
 * Decodes an Opus (or other browser-supported audio) file into normalized waveform
 * peak bars for an interactive scrubber.
 */
export async function extractAudioWaveformPeaks(
  file: File,
  barCount = 72
): Promise<OpusWaveformData | null> {
  // Guard memory usage for very large audio files (> 45 MB)
  if (file.size > 45 * 1024 * 1024) return null;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channelData = audioBuffer.getChannelData(0);
    const secondChannel =
      audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

    const totalSamples = channelData.length;
    if (totalSamples === 0) return null;

    const safeBars = Math.max(16, Math.min(160, barCount));
    const blockSize = Math.max(1, Math.floor(totalSamples / safeBars));
    const rawPeaks = new Float32Array(safeBars);
    let maxPeak = 0.0001;

    for (let b = 0; b < safeBars; b++) {
      const start = b * blockSize;
      const end = Math.min(totalSamples, start + blockSize);
      const step = Math.max(1, Math.floor((end - start) / 256));
      let sumSq = 0;
      let count = 0;
      let localMax = 0;
      for (let i = start; i < end; i += step) {
        const s0 = Math.abs(channelData[i]);
        const s = secondChannel ? (s0 + Math.abs(secondChannel[i])) * 0.5 : s0;
        sumSq += s * s;
        if (s > localMax) localMax = s;
        count += 1;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      // Blend RMS + peak for natural visual envelope
      const val = rms * 0.65 + localMax * 0.35;
      rawPeaks[b] = val;
      if (val > maxPeak) maxPeak = val;
    }

    const peaks: number[] = [];
    for (let b = 0; b < safeBars; b++) {
      peaks.push(Math.max(0.08, Math.min(1, rawPeaks[b] / maxPeak)));
    }

    return {
      peaks,
      duration: audioBuffer.duration,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
    };
  } catch {
    return null;
  } finally {
    await ctx.close().catch(() => {});
  }
}
