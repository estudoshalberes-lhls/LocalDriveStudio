import type { WasmTranscodeResult } from './videoPlayerEngine';

const OPFS_VIDEO_CACHE_DIR = 'localdrive-video-cache-v1';
const MANIFEST_STORAGE_KEY = 'localdrive_opfs_video_cache_manifest_v1';
const MAX_CACHE_BYTES = 550 * 1024 * 1024; // 550 MB LRU cap
const MAX_CACHE_ENTRIES = 12;

export interface OpfsVideoCacheEntry {
  key: string;
  fileName: string;
  suggestedFileName: string;
  mimeType: string;
  mode: 'wasm-remux' | 'wasm-transcode' | 'wasm-webm';
  audioDropped?: boolean;
  size: number;
  lastUsedAt: number;
}

function isOpfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.storage) &&
    typeof navigator.storage.getDirectory === 'function'
  );
}

function readManifest(): OpfsVideoCacheEntry[] {
  try {
    const raw = window.localStorage.getItem(MANIFEST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OpfsVideoCacheEntry[]) : [];
  } catch {
    return [];
  }
}

function writeManifest(entries: OpfsVideoCacheEntry[]): void {
  try {
    window.localStorage.setItem(MANIFEST_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage quota errors
  }
}

async function getCacheDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!isOpfsSupported()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_VIDEO_CACHE_DIR, { create: true });
  } catch {
    return null;
  }
}

export function buildOpfsVideoCacheKey(params: {
  path: string;
  size: number;
  lastModified: number;
  strategy?: string;
}): string {
  const raw = `${params.path}|${params.size}|${params.lastModified}|${params.strategy || 'auto'}`;
  // Fast deterministic hash for safe OPFS filename
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  return `vid_${hash}`;
}

export async function getCachedTranscodedVideoFromOpfs(
  cacheKey: string
): Promise<(WasmTranscodeResult & { fromOpfsCache: true }) | null> {
  const dir = await getCacheDirectory();
  if (!dir) return null;

  const manifest = readManifest();
  const entry = manifest.find((m) => m.key === cacheKey);
  if (!entry) return null;

  try {
    const fh = await dir.getFileHandle(entry.fileName, { create: false });
    const file = await fh.getFile();
    if (!file || file.size < 256) {
      return null;
    }

    // Touch LRU timestamp
    entry.lastUsedAt = Date.now();
    writeManifest(manifest);

    const blob = new Blob([file], { type: entry.mimeType || 'video/mp4' });
    const blobUrl = URL.createObjectURL(blob);
    return {
      blob,
      blobUrl,
      mimeType: entry.mimeType || 'video/mp4',
      mode: entry.mode,
      suggestedFileName: entry.suggestedFileName,
      audioDropped: entry.audioDropped,
      fromOpfsCache: true,
    };
  } catch {
    // Prune stale manifest reference
    writeManifest(manifest.filter((m) => m.key !== cacheKey));
    return null;
  }
}

export async function saveTranscodedVideoToOpfs(
  cacheKey: string,
  result: WasmTranscodeResult
): Promise<boolean> {
  if (!result.blob || result.blob.size < 256 || result.blob.size > 350 * 1024 * 1024) {
    return false;
  }
  const dir = await getCacheDirectory();
  if (!dir) return false;

  try {
    const ext = result.mimeType.includes('webm') ? 'webm' : 'mp4';
    const fileName = `${cacheKey}.${ext}`;
    const fh = await dir.getFileHandle(fileName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(result.blob);
    await writable.close();

    const now = Date.now();
    const manifest = readManifest().filter((m) => m.key !== cacheKey);
    manifest.push({
      key: cacheKey,
      fileName,
      suggestedFileName: result.suggestedFileName,
      mimeType: result.mimeType,
      mode: result.mode,
      audioDropped: result.audioDropped,
      size: result.blob.size,
      lastUsedAt: now,
    });

    // Enforce LRU quota cap
    manifest.sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    let totalBytes = 0;
    const kept: OpfsVideoCacheEntry[] = [];
    for (const item of manifest) {
      if (kept.length < MAX_CACHE_ENTRIES && totalBytes + item.size <= MAX_CACHE_BYTES) {
        kept.push(item);
        totalBytes += item.size;
      } else {
        await dir.removeEntry(item.fileName).catch(() => {});
      }
    }

    writeManifest(kept);
    return true;
  } catch {
    return false;
  }
}

export async function clearOpfsVideoCache(): Promise<{ clearedCount: number; freedBytes: number }> {
  const manifest = readManifest();
  const freedBytes = manifest.reduce((acc, m) => acc + (m.size || 0), 0);
  const clearedCount = manifest.length;

  const dir = await getCacheDirectory();
  if (dir) {
    for (const item of manifest) {
      await dir.removeEntry(item.fileName).catch(() => {});
    }
  }
  writeManifest([]);
  return { clearedCount, freedBytes };
}

export function getOpfsVideoCacheStats(): { count: number; totalBytes: number } {
  const manifest = readManifest();
  return {
    count: manifest.length,
    totalBytes: manifest.reduce((acc, m) => acc + (m.size || 0), 0),
  };
}
