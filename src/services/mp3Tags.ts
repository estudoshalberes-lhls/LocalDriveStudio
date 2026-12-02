import type { Mp3Id3Metadata } from '../types/files';

const EMPTY_ID3: Mp3Id3Metadata = {
  title: '',
  artist: '',
  album: '',
  year: '',
  track: '',
  lyrics: '',
  coverDataUrl: null,
  coverMime: null,
  coverBytes: null,
};

function decodeSyncSafeInt(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function encodeSyncSafeInt(value: number): [number, number, number, number] {
  return [
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ];
}

function decodeUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function encodeUint32BE(value: number): [number, number, number, number] {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ];
}

function decodeId3TextPayload(payload: Uint8Array): string {
  if (payload.length === 0) return '';
  const encoding = payload[0];
  const body = payload.subarray(1);
  if (encoding === 0) {
    return new TextDecoder('iso-8859-1').decode(body).replace(/\0+$/, '').trim();
  }
  if (encoding === 1) {
    if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
      return new TextDecoder('utf-16le')
        .decode(body.subarray(2))
        .replace(/\0+$/, '')
        .trim();
    }
    if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
      return new TextDecoder('utf-16be')
        .decode(body.subarray(2))
        .replace(/\0+$/, '')
        .trim();
    }
    return new TextDecoder('utf-16le').decode(body).replace(/\0+$/, '').trim();
  }
  if (encoding === 2) {
    return new TextDecoder('utf-16be').decode(body).replace(/\0+$/, '').trim();
  }
  return new TextDecoder('utf-8').decode(body).replace(/\0+$/, '').trim();
}

function findNullTerminator(
  bytes: Uint8Array,
  start: number,
  doubleByte: boolean
): number {
  if (!doubleByte) {
    for (let i = start; i < bytes.length; i++) {
      if (bytes[i] === 0) return i;
    }
    return bytes.length;
  }
  for (let i = start; i + 1 < bytes.length; i += 2) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
  }
  return bytes.length;
}

function bytesToBase64DataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function parseApicPayload(payload: Uint8Array): {
  mime: string;
  bytes: Uint8Array;
  dataUrl: string;
} | null {
  if (payload.length < 6) return null;
  const encoding = payload[0];
  let cursor = 1;
  const mimeEnd = findNullTerminator(payload, cursor, false);
  const rawMime = new TextDecoder('iso-8859-1')
    .decode(payload.subarray(cursor, mimeEnd))
    .trim()
    .toLowerCase();
  cursor = mimeEnd + 1;
  if (cursor >= payload.length) return null;

  // Picture type byte (1 byte)
  cursor += 1;
  if (cursor >= payload.length) return null;

  const isUtf16 = encoding === 1 || encoding === 2;
  const descEnd = findNullTerminator(payload, cursor, isUtf16);
  cursor = descEnd + (isUtf16 ? 2 : 1);
  if (cursor >= payload.length) return null;

  const imgBytes = payload.slice(cursor);
  if (imgBytes.length < 8) return null;

  const mime =
    rawMime === 'image/png' ||
    (imgBytes[0] === 0x89 && imgBytes[1] === 0x50 && imgBytes[2] === 0x4e)
      ? 'image/png'
      : rawMime === 'image/webp'
        ? 'image/webp'
        : 'image/jpeg';

  return {
    mime,
    bytes: imgBytes,
    dataUrl: bytesToBase64DataUrl(imgBytes, mime),
  };
}

function parseUsltPayload(payload: Uint8Array): string {
  if (payload.length < 5) return '';
  const encoding = payload[0];
  const isUtf16 = encoding === 1 || encoding === 2;
  // encoding (1) + language (3)
  let cursor = 4;
  const descEnd = findNullTerminator(payload, cursor, isUtf16);
  cursor = descEnd + (isUtf16 ? 2 : 1);
  if (cursor >= payload.length) return '';
  const textSlice = payload.subarray(cursor);
  const synthetic = new Uint8Array(1 + textSlice.length);
  synthetic[0] = encoding;
  synthetic.set(textSlice, 1);
  return decodeId3TextPayload(synthetic);
}

/** Parses "-6.20 dB" / "+1.5 dB" into a number of decibels. */
export function parseReplayGainDb(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const m = /([-+]?\d+(?:[.,]\d+)?)/.exec(raw);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) && Math.abs(n) <= 30 ? n : null;
}

/** TXXX: user-defined text (description \0 value). Only ReplayGain is used. */
function applyTxxx(result: Mp3Id3Metadata, payload: Uint8Array): void {
  if (payload.length < 3) return;
  const encoding = payload[0];
  const isUtf16 = encoding === 1 || encoding === 2;
  const descEnd = findNullTerminator(payload, 1, isUtf16);
  const descPayload = new Uint8Array(1 + descEnd - 1);
  descPayload[0] = encoding;
  descPayload.set(payload.subarray(1, descEnd), 1);
  const description = decodeId3TextPayload(descPayload).toUpperCase();
  if (description !== 'REPLAYGAIN_TRACK_GAIN') return;
  const valueStart = descEnd + (isUtf16 ? 2 : 1);
  if (valueStart >= payload.length) return;
  const valuePayload = new Uint8Array(1 + payload.length - valueStart);
  valuePayload[0] = encoding;
  valuePayload.set(payload.subarray(valueStart), 1);
  const gain = parseReplayGainDb(decodeId3TextPayload(valuePayload));
  if (gain !== null) result.replayGainDb = gain;
}

/** Reads ID3v2.3 / ID3v2.4 metadata and cover art from an MP3 File or ArrayBuffer */
export async function readMp3Tags(source: File | ArrayBuffer): Promise<Mp3Id3Metadata> {
  const result: Mp3Id3Metadata = { ...EMPTY_ID3 };

  let headBytes: Uint8Array;
  if (source instanceof File) {
    const headerBuf = await source.slice(0, 10).arrayBuffer();
    headBytes = new Uint8Array(headerBuf);
  } else {
    headBytes = new Uint8Array(source, 0, Math.min(10, source.byteLength));
  }

  if (
    headBytes.length < 10 ||
    headBytes[0] !== 0x49 || // I
    headBytes[1] !== 0x44 || // D
    headBytes[2] !== 0x33 // 3
  ) {
    return result;
  }

  const majorVersion = headBytes[3];
  const flags = headBytes[5];
  const tagSize = decodeSyncSafeInt(headBytes, 6);
  const totalTagBytes = 10 + tagSize;

  let tagBytes: Uint8Array;
  if (source instanceof File) {
    const fullTagBuf = await source
      .slice(0, Math.min(source.size, totalTagBytes))
      .arrayBuffer();
    tagBytes = new Uint8Array(fullTagBuf);
  } else {
    tagBytes = new Uint8Array(
      source,
      0,
      Math.min(source.byteLength, totalTagBytes)
    );
  }

  let cursor = 10;
  // Skip optional extended header
  if ((flags & 0x40) !== 0 && cursor + 4 <= tagBytes.length) {
    const extSize =
      majorVersion === 4
        ? decodeSyncSafeInt(tagBytes, cursor)
        : decodeUint32BE(tagBytes, cursor);
    cursor += Math.max(4, extSize);
  }

  const end = Math.min(tagBytes.length, totalTagBytes);

  if (majorVersion === 2) {
    // ID3v2.2: 3-char frame ID + 3-byte size
    while (cursor + 6 <= end) {
      const id = String.fromCharCode(
        tagBytes[cursor],
        tagBytes[cursor + 1],
        tagBytes[cursor + 2]
      );
      if (tagBytes[cursor] === 0) break;
      const frameSize =
        (tagBytes[cursor + 3] << 16) |
        (tagBytes[cursor + 4] << 8) |
        tagBytes[cursor + 5];
      cursor += 6;
      if (frameSize <= 0 || cursor + frameSize > end) break;
      const payload = tagBytes.subarray(cursor, cursor + frameSize);
      if (id === 'TT2' && !result.title) result.title = decodeId3TextPayload(payload);
      else if (id === 'TP1' && !result.artist) result.artist = decodeId3TextPayload(payload);
      else if (id === 'TAL' && !result.album) result.album = decodeId3TextPayload(payload);
      else if (id === 'TYE' && !result.year) result.year = decodeId3TextPayload(payload);
      else if (id === 'TRK' && !result.track) result.track = decodeId3TextPayload(payload);
      else if (id === 'TCO' && !result.genre) result.genre = decodeId3TextPayload(payload);
      else if (id === 'TXX') applyTxxx(result, payload);
      cursor += frameSize;
    }
    return result;
  }

  while (cursor + 10 <= end) {
    if (tagBytes[cursor] === 0) break;
    const frameId = String.fromCharCode(
      tagBytes[cursor],
      tagBytes[cursor + 1],
      tagBytes[cursor + 2],
      tagBytes[cursor + 3]
    );
    const frameSize =
      majorVersion === 4
        ? decodeSyncSafeInt(tagBytes, cursor + 4)
        : decodeUint32BE(tagBytes, cursor + 4);
    cursor += 10;
    if (frameSize <= 0 || cursor + frameSize > end) break;

    const payload = tagBytes.subarray(cursor, cursor + frameSize);
    if (frameId === 'TIT2') result.title = decodeId3TextPayload(payload);
    else if (frameId === 'TPE1') result.artist = decodeId3TextPayload(payload);
    else if (frameId === 'TALB') result.album = decodeId3TextPayload(payload);
    else if (frameId === 'TYER' || frameId === 'TDRC') {
      if (!result.year) result.year = decodeId3TextPayload(payload).slice(0, 10);
    } else if (frameId === 'TRCK') result.track = decodeId3TextPayload(payload);
    else if (frameId === 'TCON' && !result.genre) result.genre = decodeId3TextPayload(payload);
    else if (frameId === 'TXXX') applyTxxx(result, payload);
    else if (frameId === 'USLT' && !result.lyrics) {
      result.lyrics = parseUsltPayload(payload);
    } else if (frameId === 'APIC' && !result.coverDataUrl) {
      const parsed = parseApicPayload(payload);
      if (parsed) {
        result.coverMime = parsed.mime;
        result.coverBytes = parsed.bytes;
        result.coverDataUrl = parsed.dataUrl;
      }
    }

    cursor += frameSize;
  }

  return result;
}

function encodeUtf16LeWithBom(str: string): Uint8Array {
  const buf = new Uint8Array(2 + str.length * 2);
  buf[0] = 0xff;
  buf[1] = 0xfe;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    buf[2 + i * 2] = code & 0xff;
    buf[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  return buf;
}

function buildTextFrame(frameId: string, value: string): Uint8Array | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const textBytes = encodeUtf16LeWithBom(trimmed);
  const payloadSize = 1 + textBytes.length;
  const frame = new Uint8Array(10 + payloadSize);
  for (let i = 0; i < 4; i++) frame[i] = frameId.charCodeAt(i);
  const [s0, s1, s2, s3] = encodeUint32BE(payloadSize);
  frame[4] = s0;
  frame[5] = s1;
  frame[6] = s2;
  frame[7] = s3;
  // flags = 0x00, 0x00; encoding = 1 (UTF-16 with BOM)
  frame[10] = 1;
  frame.set(textBytes, 11);
  return frame;
}

function buildUsltFrame(lyrics: string): Uint8Array | null {
  const trimmed = lyrics.trim();
  if (!trimmed) return null;
  const textBytes = encodeUtf16LeWithBom(trimmed);
  // encoding (1) + lang ("por" = 3) + empty descriptor UTF-16 null (2) + textBytes
  const payloadSize = 1 + 3 + 2 + textBytes.length;
  const frame = new Uint8Array(10 + payloadSize);
  frame[0] = 'U'.charCodeAt(0);
  frame[1] = 'S'.charCodeAt(0);
  frame[2] = 'L'.charCodeAt(0);
  frame[3] = 'T'.charCodeAt(0);
  const [s0, s1, s2, s3] = encodeUint32BE(payloadSize);
  frame[4] = s0;
  frame[5] = s1;
  frame[6] = s2;
  frame[7] = s3;
  frame[10] = 1; // UTF-16 BOM
  frame[11] = 'p'.charCodeAt(0);
  frame[12] = 'o'.charCodeAt(0);
  frame[13] = 'r'.charCodeAt(0);
  frame[14] = 0;
  frame[15] = 0;
  frame.set(textBytes, 16);
  return frame;
}

function buildApicFrame(mime: string, imageBytes: Uint8Array): Uint8Array {
  const cleanMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
  const mimeBytes = new TextEncoder().encode(cleanMime);
  // encoding (1) + mime + \0 + pictureType (1=0x03 Front Cover) + empty description \0 + imageBytes
  const payloadSize = 1 + mimeBytes.length + 1 + 1 + 1 + imageBytes.length;
  const frame = new Uint8Array(10 + payloadSize);
  frame[0] = 'A'.charCodeAt(0);
  frame[1] = 'P'.charCodeAt(0);
  frame[2] = 'I'.charCodeAt(0);
  frame[3] = 'C'.charCodeAt(0);
  const [s0, s1, s2, s3] = encodeUint32BE(payloadSize);
  frame[4] = s0;
  frame[5] = s1;
  frame[6] = s2;
  frame[7] = s3;

  let cursor = 10;
  frame[cursor++] = 0; // ISO-8859-1 description
  frame.set(mimeBytes, cursor);
  cursor += mimeBytes.length;
  frame[cursor++] = 0; // null terminator for mime
  frame[cursor++] = 0x03; // Cover (front)
  frame[cursor++] = 0; // empty description null
  frame.set(imageBytes, cursor);
  return frame;
}

/** Scales and compresses a user-picked image into clean JPEG bytes suitable for ID3 APIC cover art */
export async function prepareCoverArtBytes(
  imageFile: File
): Promise<{ bytes: Uint8Array; mime: string; dataUrl: string }> {
  const imgUrl = URL.createObjectURL(imageFile);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Imagem de capa inválida.'));
      el.src = imgUrl;
    });
    const maxDim = 720;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponível.');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Falha ao codificar capa JPEG.'))),
        'image/jpeg',
        0.88
      );
    });
    const bytes = new Uint8Array(await jpegBlob.arrayBuffer());
    return {
      bytes,
      mime: 'image/jpeg',
      dataUrl: bytesToBase64DataUrl(bytes, 'image/jpeg'),
    };
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

/** Rebuilds an MP3 file with a clean ID3v2.3 header containing updated text tags + APIC cover art */
export async function writeMp3Tags(
  source: File | ArrayBuffer,
  meta: Mp3Id3Metadata
): Promise<Blob> {
  const fullAb =
    source instanceof File ? await source.arrayBuffer() : source;
  const fullBytes = new Uint8Array(fullAb);

  // Determine where audio frames begin (strip old ID3v2 header if present)
  let audioStart = 0;
  if (
    fullBytes.length >= 10 &&
    fullBytes[0] === 0x49 &&
    fullBytes[1] === 0x44 &&
    fullBytes[2] === 0x33
  ) {
    const oldTagSize = decodeSyncSafeInt(fullBytes, 6);
    audioStart = Math.min(fullBytes.length, 10 + oldTagSize);
  }
  const audioPayload = fullBytes.subarray(audioStart);

  const frames: Uint8Array[] = [];
  const fTitle = buildTextFrame('TIT2', meta.title);
  const fArtist = buildTextFrame('TPE1', meta.artist);
  const fAlbum = buildTextFrame('TALB', meta.album);
  const fYear = buildTextFrame('TYER', meta.year);
  const fTrack = buildTextFrame('TRCK', meta.track);
  const fLyrics = buildUsltFrame(meta.lyrics);

  if (fTitle) frames.push(fTitle);
  if (fArtist) frames.push(fArtist);
  if (fAlbum) frames.push(fAlbum);
  if (fYear) frames.push(fYear);
  if (fTrack) frames.push(fTrack);
  if (fLyrics) frames.push(fLyrics);
  if (meta.coverBytes && meta.coverBytes.length > 0) {
    frames.push(buildApicFrame(meta.coverMime || 'image/jpeg', meta.coverBytes));
  }

  if (frames.length === 0) {
    return new Blob([audioPayload], { type: 'audio/mpeg' });
  }

  const padding = 256;
  const framesTotal = frames.reduce((acc, f) => acc + f.length, 0) + padding;
  const header = new Uint8Array(10);
  header[0] = 0x49; // I
  header[1] = 0x44; // D
  header[2] = 0x33; // 3
  header[3] = 3; // ID3v2.3
  header[4] = 0;
  header[5] = 0;
  const [sz0, sz1, sz2, sz3] = encodeSyncSafeInt(framesTotal);
  header[6] = sz0;
  header[7] = sz1;
  header[8] = sz2;
  header[9] = sz3;

  const tagBlock = new Uint8Array(10 + framesTotal);
  tagBlock.set(header, 0);
  let cursor = 10;
  for (const frame of frames) {
    tagBlock.set(frame, cursor);
    cursor += frame.length;
  }

  return new Blob([tagBlock, audioPayload], { type: 'audio/mpeg' });
}
