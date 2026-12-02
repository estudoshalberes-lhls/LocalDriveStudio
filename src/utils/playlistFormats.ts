/**
 * Portable playlist formats: M3U/M3U8 (read and write) and CUE sheets (read).
 * Paths inside playlists are resolved against the connected root, so a
 * playlist saved next to the music keeps working in VLC, foobar, phones, etc.
 */

export interface M3uItem {
  /** Path exactly as written in the file (normalized to forward slashes). */
  location: string;
  title?: string;
  durationSec?: number;
}

export interface CueTrack {
  number: number;
  title: string;
  performer: string;
  /** Start of the track inside the audio file, in seconds. */
  startSec: number;
}

export interface CueSheet {
  title: string;
  performer: string;
  /** Audio file named by the first FILE command. */
  file: string;
  tracks: CueTrack[];
}

const stripBom = (text: string) => text.replace(/^﻿/, '');

export function normalizePlaylistPath(raw: string): string {
  let p = raw.trim().replace(/\\/g, '/');
  if (/^file:\/\//i.test(p)) {
    try {
      p = decodeURIComponent(p.replace(/^file:\/\/(localhost)?/i, ''));
    } catch {
      p = p.replace(/^file:\/\/(localhost)?/i, '');
    }
  }
  // "/C:/Music" (from file:///C:/Music) → "C:/Music"
  p = p.replace(/^\/([a-zA-Z]:\/)/, '$1');
  return p.replace(/\/{2,}/g, '/');
}

export function parseM3u(text: string): M3uItem[] {
  const items: M3uItem[] = [];
  let pending: { title?: string; durationSec?: number } = {};
  for (const rawLine of stripBom(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const m = /^#EXTINF:\s*(-?\d+(?:\.\d+)?)?[^,]*,(.*)$/i.exec(line);
      if (m) {
        const dur = m[1] !== undefined ? Number(m[1]) : NaN;
        pending = {
          title: m[2].trim() || undefined,
          durationSec: Number.isFinite(dur) && dur >= 0 ? dur : undefined,
        };
      }
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(line) && !/^file:\/\//i.test(line)) {
      // Web streams are not local files; skip them.
      pending = {};
      continue;
    }
    items.push({ location: normalizePlaylistPath(line), ...pending });
    pending = {};
  }
  return items;
}

export function buildM3u(
  tracks: { path: string; title?: string; artist?: string; durationSec?: number }[],
  /** Folder (relative to root) where the .m3u8 will live; paths become relative to it. */
  playlistDir = ''
): string {
  const lines = ['#EXTM3U'];
  for (const t of tracks) {
    const dur = t.durationSec && t.durationSec > 0 ? Math.round(t.durationSec) : -1;
    const label = [t.artist, t.title].filter(Boolean).join(' - ');
    if (label) lines.push(`#EXTINF:${dur},${label}`);
    lines.push(relativePath(playlistDir, t.path));
  }
  return `${lines.join('\n')}\n`;
}

/** Relative path from directory `fromDir` to file `toPath` (both relative to root). */
export function relativePath(fromDir: string, toPath: string): string {
  const from = fromDir.split('/').filter(Boolean);
  const to = toPath.split('/').filter(Boolean);
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/');
}

/** Joins `baseDir` and a relative location, resolving "." and "..". */
export function joinPlaylistPath(baseDir: string, location: string): string {
  const parts = location.startsWith('/') ? [] : baseDir.split('/').filter(Boolean);
  for (const seg of location.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

const foldPath = (p: string) =>
  p
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/**
 * Finds the library file a playlist line points to. Tries the exact path
 * relative to the playlist folder first, then the longest matching path
 * suffix (absolute Windows/Linux paths from other apps still match when the
 * same folder structure is connected here).
 */
export function resolvePlaylistLocations<T extends { path: string }>(
  locations: string[],
  library: T[],
  playlistDir = ''
): { found: T[]; missing: string[] } {
  const byPath = new Map<string, T>();
  for (const t of library) byPath.set(foldPath(t.path), t);
  const found: T[] = [];
  const missing: string[] = [];
  for (const loc of locations) {
    const direct = byPath.get(foldPath(joinPlaylistPath(playlistDir, loc)));
    if (direct) {
      found.push(direct);
      continue;
    }
    const segs = foldPath(loc).split('/').filter((s) => s && s !== '.' && s !== '..');
    let match: T | undefined;
    for (let take = Math.min(segs.length, 6); take >= 1 && !match; take--) {
      const suffix = segs.slice(-take).join('/');
      const candidates = library.filter((t) => {
        const fp = foldPath(t.path);
        return fp === suffix || fp.endsWith(`/${suffix}`);
      });
      if (candidates.length === 1) match = candidates[0];
      else if (candidates.length > 1 && take === segs.length) match = candidates[0];
    }
    if (match) found.push(match);
    else missing.push(loc);
  }
  return { found, missing };
}

function unquote(value: string): string {
  const v = value.trim();
  const m = /^"(.*)"/.exec(v);
  return m ? m[1] : v.split(/\s+/)[0] ?? '';
}

export function parseCue(text: string): CueSheet {
  const sheet: CueSheet = { title: '', performer: '', file: '', tracks: [] };
  let current: CueTrack | null = null;
  for (const rawLine of stripBom(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = /^([A-Z]+)\s+(.*)$/i.exec(line);
    if (!m) continue;
    const cmd = m[1].toUpperCase();
    const arg = m[2];
    if (cmd === 'FILE') {
      if (!sheet.file) {
        const fm = /^"(.*)"\s+\S+$/.exec(arg) ?? /^(\S+)\s+\S+$/.exec(arg);
        sheet.file = normalizePlaylistPath(fm ? fm[1] : unquote(arg));
      }
    } else if (cmd === 'TRACK') {
      const n = parseInt(arg, 10);
      current = { number: Number.isFinite(n) ? n : sheet.tracks.length + 1, title: '', performer: '', startSec: -1 };
      sheet.tracks.push(current);
    } else if (cmd === 'TITLE') {
      if (current) current.title = unquote(arg);
      else sheet.title = unquote(arg);
    } else if (cmd === 'PERFORMER') {
      if (current) current.performer = unquote(arg);
      else sheet.performer = unquote(arg);
    } else if (cmd === 'INDEX' && current) {
      const im = /^(\d+)\s+(\d+):(\d+):(\d+)/.exec(arg);
      if (!im) continue;
      const idx = Number(im[1]);
      const sec = Number(im[2]) * 60 + Number(im[3]) + Number(im[4]) / 75;
      if (idx === 1 || current.startSec < 0) current.startSec = sec;
    }
  }
  sheet.tracks = sheet.tracks
    .filter((t) => t.startSec >= 0)
    .map((t) => ({
      ...t,
      title: t.title || `Faixa ${t.number}`,
      performer: t.performer || sheet.performer,
    }))
    .sort((a, b) => a.startSec - b.startSec);
  return sheet;
}

/** Index of the CUE track playing at `timeSec`, or -1 before the first one. */
export function findCueTrackIndex(tracks: CueTrack[], timeSec: number): number {
  let idx = -1;
  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i].startSec <= timeSec + 0.05) idx = i;
    else break;
  }
  return idx;
}

export const isPlaylistExtension = (ext: string) => ['m3u', 'm3u8'].includes(ext.toLowerCase());
export const isCueExtension = (ext: string) => ext.toLowerCase() === 'cue';
