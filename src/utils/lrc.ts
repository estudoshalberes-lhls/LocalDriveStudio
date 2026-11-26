export interface LrcLine {
  id: string;
  timeSec: number;
  text: string;
}

export interface ParsedLrcDocument {
  title?: string;
  artist?: string;
  album?: string;
  offsetMs: number;
  lines: LrcLine[];
}

export function formatLrcTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.floor((safe - Math.floor(safe)) * 100);
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
}

export function parseLrcText(raw: string): ParsedLrcDocument {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let title: string | undefined;
  let artist: string | undefined;
  let album: string | undefined;
  let offsetMs = 0;
  const lines: LrcLine[] = [];

  const timeTagRegex = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const metaTagRegex = /^\[(ti|ar|al|offset):([^\]]*)\]$/i;

  let seq = 0;
  for (const rawLine of normalized.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const metaMatch = metaTagRegex.exec(trimmed);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const val = metaMatch[2].trim();
      if (key === 'ti' && val) title = val;
      else if (key === 'ar' && val) artist = val;
      else if (key === 'al' && val) album = val;
      else if (key === 'offset') {
        const parsed = Number(val);
        if (Number.isFinite(parsed)) offsetMs = parsed;
      }
      continue;
    }

    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    timeTagRegex.lastIndex = 0;
    while ((match = timeTagRegex.exec(trimmed)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] ?? '0';
      const fracMs =
        fracRaw.length === 1
          ? Number(fracRaw) * 100
          : fracRaw.length === 2
            ? Number(fracRaw) * 10
            : Number(fracRaw.slice(0, 3));
      if (Number.isFinite(mins) && Number.isFinite(secs) && Number.isFinite(fracMs)) {
        timestamps.push(mins * 60 + secs + fracMs / 1000);
      }
    }

    if (timestamps.length === 0) continue;
    const lyricText = trimmed.replace(timeTagRegex, '').trim();
    for (const t of timestamps) {
      lines.push({
        id: `lrc-${seq++}`,
        timeSec: Math.max(0, t + offsetMs / 1000),
        text: lyricText || '♪',
      });
    }
  }

  lines.sort((a, b) => a.timeSec - b.timeSec);
  return { title, artist, album, offsetMs, lines };
}

export function findActiveLrcIndex(lines: LrcLine[], currentTimeSec: number): number {
  if (lines.length === 0) return -1;
  if (currentTimeSec < lines[0].timeSec) return -1;

  let lo = 0;
  let hi = lines.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeSec <= currentTimeSec + 0.08) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function serializeLrcText(
  lines: { timeSec: number; text: string }[],
  meta?: { title?: string; artist?: string; album?: string }
): string {
  const out: string[] = [];
  if (meta?.title?.trim()) out.push(`[ti:${meta.title.trim()}]`);
  if (meta?.artist?.trim()) out.push(`[ar:${meta.artist.trim()}]`);
  if (meta?.album?.trim()) out.push(`[al:${meta.album.trim()}]`);

  const sorted = [...lines].sort((a, b) => a.timeSec - b.timeSec);
  for (const item of sorted) {
    out.push(`${formatLrcTimestamp(item.timeSec)} ${item.text.trim()}`);
  }
  return `${out.join('\n')}\n`;
}

export function isLrcExtension(ext: string): boolean {
  return ext.toLowerCase() === 'lrc';
}
