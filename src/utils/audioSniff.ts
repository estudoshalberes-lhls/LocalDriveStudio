/**
 * Chromium plays the picture of a movie with Dolby or DTS sound and says
 * nothing about the missing audio, so look at the file's own track list.
 */

const UNPLAYABLE: Record<string, string> = {
  'ac-3': 'AC-3', 'ec-3': 'E-AC-3', dtsc: 'DTS', dtse: 'DTS', dtsh: 'DTS', dtsl: 'DTS', mlpa: 'TrueHD',
  A_AC3: 'AC-3', A_EAC3: 'E-AC-3', A_DTS: 'DTS', A_TRUEHD: 'TrueHD', A_MLP: 'TrueHD',
};
const PLAYABLE = /^(mp4a|\.mp3|Opus|fLaC|sowt|twos|lpcm|A_AAC.*|A_MPEG\/L3|A_OPUS|A_VORBIS|A_FLAC|A_PCM.*)$/;

const MATROSKA_HEAD_BYTES = 4 * 1024 * 1024;
const MAX_INDEX_BYTES = 32 * 1024 * 1024;

const read = async (file: Blob, from: number, to: number) =>
  new Uint8Array(await file.slice(from, to).arrayBuffer());
const latin1 = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

async function mp4AudioCodecs(file: Blob): Promise<string[]> {
  // Walk the top-level boxes up to the index ("moov"), often at the very end.
  for (let offset = 0; offset + 8 <= file.size; ) {
    const head = await read(file, offset, offset + 16);
    const view = new DataView(head.buffer);
    let size = view.getUint32(0);
    if (size === 1 && head.length >= 16) size = Number(view.getBigUint64(8));
    else if (size === 0) size = file.size - offset;
    if (size < 8) return [];
    if (latin1(head, 4, 8) === 'moov') {
      const index = await read(file, offset, offset + Math.min(size, MAX_INDEX_BYTES));
      const codecs: string[] = [];
      for (let i = 0; i + 20 <= index.length; i++) {
        // "stsd", version/flags, entry count, entry size, then the codec name.
        if (index[i] === 0x73 && latin1(index, i, i + 4) === 'stsd') codecs.push(latin1(index, i + 16, i + 20));
      }
      return codecs;
    }
    offset += size;
  }
  return [];
}

async function matroskaAudioCodecs(file: Blob): Promise<string[]> {
  const head = await read(file, 0, MATROSKA_HEAD_BYTES);
  const codecs: string[] = [];
  for (let i = 0; i + 4 < head.length; i++) {
    // CodecID element (0x86), one-byte length, "A_..." for audio tracks.
    if (head[i] !== 0x86 || head[i + 2] !== 0x41 || head[i + 3] !== 0x5f) continue;
    const length = head[i + 1] & 0x7f;
    codecs.push(latin1(head, i + 2, i + 2 + length).replace(/\0+$/, ''));
  }
  return codecs;
}

const MIME: Record<string, string> = { 'AC-3': 'ac-3', 'E-AC-3': 'ec-3', DTS: 'dtsc', TrueHD: 'mlpa' };

/** Some browsers do ship Dolby or DTS decoders; then nothing needs converting. */
export const canPlayAudio = (player: HTMLMediaElement, format: string): boolean =>
  player.canPlayType(`audio/mp4; codecs="${MIME[format]}"`) !== '';

/** Video codecs worth copying as they are when only the sound is converted. */
export const playableVideoCodecs = (player: HTMLMediaElement): string[] =>
  ['h264', 'vp9', 'av1', ...(player.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') ? ['hevc'] : [])];

/** Name of the sound format when none of the file's audio tracks can play here. */
export async function findUnplayableAudio(file: Blob): Promise<string | null> {
  const magic = await read(file, 0, 12);
  if (magic.length < 12) return null;
  const codecs =
    magic[0] === 0x1a && magic[1] === 0x45 && magic[2] === 0xdf && magic[3] === 0xa3
      ? await matroskaAudioCodecs(file)
      : latin1(magic, 4, 8) === 'ftyp'
        ? await mp4AudioCodecs(file)
        : [];
  if (codecs.some((codec) => PLAYABLE.test(codec))) return null;
  const found = codecs.find((codec) => codec in UNPLAYABLE);
  return found ? UNPLAYABLE[found] : null;
}
