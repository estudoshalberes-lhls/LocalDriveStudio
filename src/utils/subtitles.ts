export interface SubtitleCue {
  id: number;
  start: number; // seconds
  end: number; // seconds
  text: string;
}

function parseTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/.exec(
    cleaned
  );
  if (!match) return null;
  const h = match[1] ? Number(match[1]) : 0;
  const m = Number(match[2]);
  const s = Number(match[3]);
  const ms = match[4] ? Number(match[4].padEnd(3, '0')) : 0;
  if (
    !Number.isFinite(h) ||
    !Number.isFinite(m) ||
    !Number.isFinite(s) ||
    !Number.isFinite(ms)
  ) {
    return null;
  }
  return h * 3600 + m * 60 + s + ms / 1000;
}

function stripTags(line: string): string {
  return line
    .replace(/<\/?(?:b|i|u|font|c|v|lang)[^>]*>/gi, '')
    .replace(/\{\\[^}]+\}/g, '')
    .trim();
}

export function parseSubtitleText(
  rawText: string,
  extension?: string
): SubtitleCue[] {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const ext = extension?.toLowerCase();
  if (ext === 'ass' || ext === 'ssa' || /^\s*\[Script Info\]/i.test(normalized)) {
    return parseAssText(normalized);
  }
  const isVtt =
    extension?.toLowerCase() === 'vtt' ||
    normalized.trimStart().startsWith('WEBVTT');

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  let cueId = 1;

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;

    if (
      isVtt &&
      (lines[0].startsWith('WEBVTT') ||
        lines[0].startsWith('NOTE') ||
        lines[0].startsWith('STYLE') ||
        lines[0].startsWith('REGION'))
    ) {
      continue;
    }

    let timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx < 0) continue;

    const timeLine = lines[timeLineIdx];
    const arrowParts = timeLine.split('-->');
    if (arrowParts.length < 2) continue;

    const start = parseTimestamp(arrowParts[0]);
    const endRaw = arrowParts[1].trim().split(/\s+/)[0] ?? '';
    const end = parseTimestamp(endRaw);
    if (start === null || end === null || end <= start) continue;

    const textLines = lines
      .slice(timeLineIdx + 1)
      .map(stripTags)
      .filter(Boolean);
    if (textLines.length === 0) continue;

    cues.push({
      id: cueId++,
      start,
      end,
      text: textLines.join('\n'),
    });
  }

  return cues.sort((a, b) => a.start - b.start);
}

export function findActiveSubtitleCue(
  cues: SubtitleCue[],
  timeSec: number
): SubtitleCue | null {
  if (cues.length === 0) return null;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (timeSec < cue.start) {
      hi = mid - 1;
    } else if (timeSec > cue.end) {
      lo = mid + 1;
    } else {
      return cue;
    }
  }
  return null;
}

export function isSubtitleExtension(ext: string): boolean {
  const lower = ext.toLowerCase();
  return lower === 'srt' || lower === 'vtt' || lower === 'ass' || lower === 'ssa';
}

/** "0:01:02.50" (ASS uses centiseconds) → seconds. */
function parseAssTime(raw: string): number | null {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(raw.trim());
  if (!m) return null;
  const frac = m[4] ? Number(`0.${m[4]}`) : 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + frac;
}

/**
 * Advanced SubStation Alpha (.ass / .ssa): reads the [Events] Dialogue lines,
 * honoring the Format order, removing override tags ({\\b1}, {\\pos(..)}) and
 * turning \\N line breaks into real ones. Drawing commands are skipped.
 * Cues that start at the same moment are merged so both lines show.
 */
export function parseAssText(rawText: string): SubtitleCue[] {
  const text = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let inEvents = false;
  let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  const raw: { start: number; end: number; text: string }[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (/^\[.+\]$/.test(trimmed)) {
      inEvents = /^\[events\]$/i.test(trimmed);
      continue;
    }
    if (!inEvents) continue;
    const fm = /^Format\s*:(.*)$/i.exec(trimmed);
    if (fm) {
      format = fm[1].split(',').map((f) => f.trim().toLowerCase());
      continue;
    }
    const dm = /^Dialogue\s*:(.*)$/i.exec(trimmed);
    if (!dm) continue;
    // Text is the last field and may itself contain commas.
    const parts = dm[1].split(',');
    const fields = parts.slice(0, format.length - 1);
    fields.push(parts.slice(format.length - 1).join(','));
    const get = (name: string) => fields[format.indexOf(name)] ?? '';
    const start = parseAssTime(get('start'));
    const end = parseAssTime(get('end'));
    if (start === null || end === null || end <= start) continue;
    let body = get('text');
    if (/\{[^}]*\\p[1-9]/.test(body)) continue; // vector drawing, not text
    body = body
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
    if (!body) continue;
    raw.push({ start, end, text: body });
  }
  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: { start: number; end: number; text: string }[] = [];
  for (const c of raw) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.start - c.start) < 0.01 && Math.abs(last.end - c.end) < 0.01) {
      if (!last.text.split('\n').includes(c.text)) last.text += `\n${c.text}`;
    } else {
      merged.push({ ...c });
    }
  }
  // Keep cues from overlapping so the time lookup stays a simple binary search.
  for (let i = 0; i < merged.length - 1; i++) {
    if (merged[i].end > merged[i + 1].start) merged[i].end = Math.max(merged[i].start + 0.05, merged[i + 1].start);
  }
  return merged.map((c, i) => ({ id: i + 1, ...c }));
}

/**
 * Decodes subtitle bytes. Many .srt files from the internet are saved in
 * Windows-1252 (Latin-1); reading them as UTF-8 shows "aÃ§Ã£o". UTF-8 is tried
 * strictly first, then UTF-16 by BOM, then Windows-1252.
 */
export function decodeSubtitleBytes(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'UTF-16' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'UTF-16' };
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: text.replace(/^\uFEFF/, ''), encoding: 'UTF-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'Windows-1252' };
  }
}

const LANGUAGE_NAMES: Record<string, string> = {
  pt: 'Português', 'pt-br': 'Português (Brasil)', 'pt-pt': 'Português (Portugal)', por: 'Português', pob: 'Português (Brasil)', ptbr: 'Português (Brasil)',
  en: 'Inglês', eng: 'Inglês', es: 'Espanhol', spa: 'Espanhol', 'es-419': 'Espanhol (América Latina)', fr: 'Francês', fre: 'Francês', fra: 'Francês',
  de: 'Alemão', ger: 'Alemão', deu: 'Alemão', it: 'Italiano', ita: 'Italiano', ja: 'Japonês', jpn: 'Japonês', ko: 'Coreano', kor: 'Coreano',
  zh: 'Chinês', chi: 'Chinês', zho: 'Chinês', ru: 'Russo', rus: 'Russo', ar: 'Árabe', ara: 'Árabe', nl: 'Holandês', dut: 'Holandês', pl: 'Polonês', pol: 'Polonês',
  tr: 'Turco', tur: 'Turco', sv: 'Sueco', swe: 'Sueco', hi: 'Hindi', hin: 'Hindi', und: 'Indefinido',
};

/** Human name for a language code ("pt-BR", "eng", "por") or null when unknown. */
export function languageLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  return LANGUAGE_NAMES[code.toLowerCase()] ?? null;
}

export interface SubtitleOption<T> {
  entry: T;
  /** Language code found in the file name (e.g. "pt-BR"), if any. */
  language: string | null;
  label: string;
  /** Flags such as "forced" / "sdh" found in the name. */
  flags: string[];
}

/**
 * Subtitles that belong to a video: "Filme.srt", "Filme.pt-BR.srt",
 * "Filme.eng.forced.ass". Portuguese comes first, then no language, then others.
 */
export function matchSubtitlesForVideo<T extends { name: string }>(
  videoName: string,
  candidates: T[]
): SubtitleOption<T>[] {
  const base = videoName.replace(/\.[^.]+$/, '').toLowerCase();
  const out: SubtitleOption<T>[] = [];
  for (const entry of candidates) {
    const m = /^(.*)\.(srt|vtt|ass|ssa)$/i.exec(entry.name);
    if (!m) continue;
    const stem = m[1];
    if (stem.toLowerCase() !== base && !stem.toLowerCase().startsWith(`${base}.`)) continue;
    const tags = stem.slice(base.length).split('.').filter(Boolean);
    const flags = tags.filter((t) => /^(forced|sdh|cc|hi|default)$/i.test(t)).map((t) => t.toLowerCase());
    const langTag = tags.find((t) => languageLabel(t)) ?? null;
    const lang = langTag;
    const name = languageLabel(lang) ?? (tags.filter((t) => !flags.includes(t.toLowerCase())).join(' ') || 'Legenda');
    const flagText = flags.length ? ` (${flags.map((f) => (f === 'forced' ? 'forçada' : f.toUpperCase())).join(', ')})` : '';
    out.push({ entry, language: lang, label: `${name}${flagText} · .${m[2].toLowerCase()}`, flags });
  }
  const rank = (o: SubtitleOption<T>) =>
    o.language && /^(pt|por|pob|ptbr|pt-br)/i.test(o.language) ? 0 : o.language === null ? 1 : 2;
  return out.sort((a, b) => rank(a) - rank(b) || (a.flags.includes('forced') ? 1 : 0) - (b.flags.includes('forced') ? 1 : 0));
}

// ---------------------------------------------------------------- online search helpers
/**
 * OpenSubtitles "moviehash": file size plus the 64-bit sums of the first and
 * last 64 KB (little-endian words), as 16 hex digits.
 */
export function openSubtitlesHash(size: number, head: ArrayBuffer, tail: ArrayBuffer): string {
  let sum = BigInt(size);
  const mask = (1n << 64n) - 1n;
  for (const buf of [head, tail]) {
    const v = new DataView(buf);
    for (let i = 0; i + 8 <= v.byteLength; i += 8) sum = (sum + v.getBigUint64(i, true)) & mask;
  }
  return sum.toString(16).padStart(16, '0');
}

export async function fileOpenSubtitlesHash(file: Blob): Promise<string | null> {
  const CHUNK = 65536;
  if (file.size < CHUNK * 2) return null;
  const [head, tail] = await Promise.all([file.slice(0, CHUNK).arrayBuffer(), file.slice(file.size - CHUNK).arrayBuffer()]);
  return openSubtitlesHash(file.size, head, tail);
}

/** "Boruto.S01E05.1080p.WEB-DL.mkv" → { query: "Boruto", season: 1, episode: 5 }. */
export function subtitleQueryFromName(name: string): { query: string; season?: number; episode?: number; year?: number } {
  const base = name.replace(/\.[^.]+$/, '');
  const ep = /[ ._-]S(\d{1,2})[ ._-]?E(\d{1,3})/i.exec(base) ?? /[ ._-](\d{1,2})x(\d{2,3})(?:\D|$)/i.exec(base);
  const yearM = /[ ._(\[-]((?:19|20)\d{2})(?:[ ._)\]-]|$)/.exec(base);
  let cut = base.length;
  if (ep) cut = Math.min(cut, ep.index);
  if (yearM) cut = Math.min(cut, yearM.index);
  const tag = /[ ._-](1080p|720p|2160p|480p|4k|web[-.]?dl|webrip|bluray|brrip|hdtv|x264|x265|hevc|dublado|legendado)\b/i.exec(base);
  if (tag) cut = Math.min(cut, tag.index);
  const query = base.slice(0, cut).replace(/[._]+/g, ' ').replace(/[\s\-–(\[]+$/, '').replace(/\s+/g, ' ').trim() || base;
  return {
    query,
    ...(ep ? { season: Number(ep[1]), episode: Number(ep[2]) } : {}),
    ...(yearM && !ep ? { year: Number(yearM[1]) } : {}),
  };
}
