import type { LocalEntry } from '../types/files';
import type { LibraryTrackTags } from '../utils/musicLibrary';
import { parseReplayGainDb, readMp3Tags } from './mp3Tags';
import { parseOpusMetadata } from './opusAudio';
import { readEntryFile } from './fileSystem';

/**
 * Reads just enough of an audio file to place it in the music library:
 * title, artist, album, genre, track number, duration, ReplayGain and a
 * small cover thumbnail. Results are cached in IndexedDB by path + size +
 * modification time, so a folder is only scanned once.
 */

const DB_NAME = 'localdrive-music-library';
const STORE = 'tags';
const CACHE_VERSION = 1;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

const cacheKey = (workspaceKey: string, e: Pick<LocalEntry, 'path' | 'size' | 'lastModified'>) =>
  `${CACHE_VERSION}|${workspaceKey}|${e.path}|${e.size}|${e.lastModified}`;

export async function getCachedLibraryTags(
  workspaceKey: string,
  entries: LocalEntry[]
): Promise<Map<string, LibraryTrackTags>> {
  const out = new Map<string, LibraryTrackTags>();
  const db = await openDb();
  if (!db || entries.length === 0) return out;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      for (const e of entries) {
        const req = store.get(cacheKey(workspaceKey, e));
        req.onsuccess = () => {
          if (req.result) out.set(e.path, req.result as LibraryTrackTags);
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  return out;
}

export async function putCachedLibraryTags(
  workspaceKey: string,
  items: { entry: LocalEntry; tags: LibraryTrackTags }[]
): Promise<void> {
  const db = await openDb();
  if (!db || items.length === 0) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const { entry, tags } of items) store.put(tags, cacheKey(workspaceKey, entry));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Downscales cover art to a small JPEG so thousands of albums stay cheap. */
export async function makeCoverThumbnail(source: Blob | string, size = 160): Promise<string | null> {
  try {
    const blob = typeof source === 'string' ? await (await fetch(source)).blob() : source;
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// FLAC (metadata blocks: STREAMINFO, VORBIS_COMMENT, PICTURE)
// ---------------------------------------------------------------------------

export interface FlacInfo {
  durationSec: number | null;
  tags: Record<string, string>;
  picture: { mime: string; bytes: Uint8Array } | null;
}

export function parseFlacMetadata(bytes: Uint8Array): FlacInfo | null {
  if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'fLaC') return null;
  const info: FlacInfo = { durationSec: null, tags: {}, picture: null };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 4;
  const utf8 = new TextDecoder('utf-8');
  while (pos + 4 <= bytes.length) {
    const header = bytes[pos];
    const isLast = (header & 0x80) !== 0;
    const type = header & 0x7f;
    const len = (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3];
    const start = pos + 4;
    const end = start + len;
    if (end > bytes.length) break;
    if (type === 0 && len >= 18) {
      const sampleRate = (bytes[start + 10] << 12) | (bytes[start + 11] << 4) | (bytes[start + 12] >> 4);
      const totalHigh = bytes[start + 13] & 0x0f;
      const totalLow = view.getUint32(start + 14);
      const total = totalHigh * 2 ** 32 + totalLow;
      if (sampleRate > 0 && total > 0) info.durationSec = total / sampleRate;
    } else if (type === 4) {
      let p = start;
      const vendorLen = view.getUint32(p, true);
      p += 4 + vendorLen;
      if (p + 4 <= end) {
        const count = view.getUint32(p, true);
        p += 4;
        for (let i = 0; i < count && p + 4 <= end; i++) {
          const l = view.getUint32(p, true);
          p += 4;
          if (p + l > end) break;
          const text = utf8.decode(bytes.subarray(p, p + l));
          p += l;
          const eq = text.indexOf('=');
          if (eq > 0) {
            const key = text.slice(0, eq).toUpperCase();
            if (!(key in info.tags)) info.tags[key] = text.slice(eq + 1);
          }
        }
      }
    } else if (type === 6 && !info.picture) {
      let p = start + 4; // picture type
      const mimeLen = view.getUint32(p);
      p += 4;
      const mime = utf8.decode(bytes.subarray(p, p + mimeLen));
      p += mimeLen;
      const descLen = view.getUint32(p);
      p += 4 + descLen + 16;
      const dataLen = view.getUint32(p);
      p += 4;
      if (p + dataLen <= end) info.picture = { mime: mime || 'image/jpeg', bytes: bytes.slice(p, p + dataLen) };
    }
    pos = end;
    if (isLast) break;
  }
  return info;
}

function tagsFromVorbis(tags: Record<string, string>): LibraryTrackTags {
  const r128 = tags.R128_TRACK_GAIN ? Number(tags.R128_TRACK_GAIN) : NaN;
  return {
    title: tags.TITLE,
    artist: tags.ARTIST || tags.ALBUMARTIST,
    album: tags.ALBUM,
    genre: tags.GENRE,
    year: tags.DATE || tags.YEAR,
    track: tags.TRACKNUMBER,
    // R128 gain is Q7.8 relative to -23 LUFS; ReplayGain targets ~-18 LUFS.
    replayGainDb:
      parseReplayGainDb(tags.REPLAYGAIN_TRACK_GAIN) ??
      (Number.isFinite(r128) ? r128 / 256 + 5 : null),
  };
}

export async function readFlacTags(file: File): Promise<{ tags: LibraryTrackTags; coverBlob: Blob | null }> {
  // Metadata comes first; covers can be large, so read up to 8 MB.
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, 8 * 1024 * 1024)).arrayBuffer());
  const info = parseFlacMetadata(head);
  if (!info) return { tags: {}, coverBlob: null };
  const tags = tagsFromVorbis(info.tags);
  if (info.durationSec) tags.durationSec = info.durationSec;
  const coverBlob = info.picture
    ? new Blob([info.picture.bytes as BlobPart], { type: info.picture.mime })
    : null;
  return { tags, coverBlob };
}

function probeDuration(file: File, timeoutMs = 5000): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    let done = false;
    const finish = (v: number | null) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      resolve(v);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () =>
      finish(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null);
    audio.onerror = () => finish(null);
    audio.src = url;
  });
}

export async function readLibraryTags(entry: LocalEntry): Promise<LibraryTrackTags> {
  const file = await readEntryFile(entry);
  const ext = entry.extension.toLowerCase();
  let tags: LibraryTrackTags = {};
  let cover: string | null = null;
  try {
    if (ext === 'mp3') {
      const meta = await readMp3Tags(file);
      tags = {
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        genre: meta.genre,
        year: meta.year,
        track: meta.track,
        replayGainDb: meta.replayGainDb ?? null,
      };
      if (meta.coverBytes && meta.coverMime) {
        cover = await makeCoverThumbnail(new Blob([meta.coverBytes as BlobPart], { type: meta.coverMime }));
      }
    } else if (ext === 'flac') {
      const res = await readFlacTags(file);
      tags = res.tags;
      if (res.coverBlob) cover = await makeCoverThumbnail(res.coverBlob);
    } else if (ext === 'opus' || ext === 'ogg' || ext === 'oga') {
      const info = await parseOpusMetadata(file);
      if (info) {
        tags = { ...tagsFromVorbis(info.tags), durationSec: info.durationSec ?? undefined };
        tags.title ||= info.title;
        tags.artist ||= info.artist;
        tags.album ||= info.album;
        tags.genre ||= info.genre;
        if (info.coverDataUrl) cover = await makeCoverThumbnail(info.coverDataUrl);
      }
    }
  } catch {
    // Unreadable tags: the library falls back to the folder and file name.
  }
  if (!tags.durationSec) {
    const d = await probeDuration(file);
    if (d) tags.durationSec = d;
  }
  tags.cover = cover;
  return tags;
}
