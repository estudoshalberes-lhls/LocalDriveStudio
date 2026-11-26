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
  return lower === 'srt' || lower === 'vtt';
}
