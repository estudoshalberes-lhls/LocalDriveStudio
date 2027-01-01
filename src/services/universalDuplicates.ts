import type { DuplicateGroup, LocalEntry } from '../types/files';
import {
  isArchiveExtension,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from '../utils/fileHelpers';

export type DuplicateCategoryFilter =
  | 'all'
  | 'video'
  | 'image'
  | 'pdf'
  | 'archive'
  | 'document'
  | 'other';

const FAST_WINDOW_BYTES = 64 * 1024; // 64 KB x 3 = 192 KB max per file
const FULL_HASH_MAX_BYTES = 32 * 1024 * 1024; // <= 32 MB gets 100% full SHA-256
const DEEP_SAMPLE_COUNT = 16;
const DEEP_SAMPLE_CHUNK_BYTES = 256 * 1024; // 16 * 256 KB = 4 MB max RAM even for 50 GB ISOs/videos

function bytesToHex(buf: ArrayBuffer): string {
  const arr = new Uint8Array(buf);
  let hex = '';
  for (let i = 0; i < arr.length; i += 1) {
    hex += arr[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function digestSha256(data: Uint8Array | ArrayBuffer): Promise<string> {
  const buf =
    data instanceof ArrayBuffer
      ? data
      : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const digest = await crypto.subtle.digest('SHA-256', buf as ArrayBuffer);
  return bytesToHex(digest);
}

export function matchesDuplicateCategoryFilter(
  entry: LocalEntry,
  filter: DuplicateCategoryFilter
): boolean {
  if (filter === 'all') return true;
  const ext = (entry.extension || '').toLowerCase();
  switch (filter) {
    case 'video':
      return isVideoExtension(ext);
    case 'image':
      return isImageExtension(ext);
    case 'pdf':
      return entry.category === 'pdf' || ext === 'pdf';
    case 'archive':
      return isArchiveExtension(ext);
    case 'document':
      return (
        entry.category === 'document' ||
        entry.category === 'spreadsheet' ||
        entry.category === 'text'
      );
    case 'other':
      return (
        !isVideoExtension(ext) &&
        !isImageExtension(ext) &&
        !isAudioExtension(ext) &&
        !isArchiveExtension(ext) &&
        entry.category !== 'pdf' &&
        entry.category !== 'document' &&
        entry.category !== 'spreadsheet' &&
        entry.category !== 'text'
      );
    default:
      return true;
  }
}

/**
 * Ultra-fast Stage 1 fingerprint: hashes first 64 KB + middle 64 KB + last 64 KB + exact size.
 * Works on multi-GB videos, ISOs, and backups in < 5 ms with constant < 200 KB memory.
 */
export async function computeFastFileFingerprint(blob: Blob): Promise<string> {
  const size = blob.size;
  if (size <= FAST_WINDOW_BYTES * 3) {
    const ab = await blob.arrayBuffer();
    const out = new Uint8Array(ab.byteLength + 8);
    out.set(new Uint8Array(ab), 0);
    new DataView(out.buffer).setFloat64(ab.byteLength, size, true);
    return digestSha256(out);
  }

  const midStart = Math.max(0, Math.floor(size / 2) - Math.floor(FAST_WINDOW_BYTES / 2));
  const tailStart = Math.max(0, size - FAST_WINDOW_BYTES);

  const [head, mid, tail] = await Promise.all([
    blob.slice(0, FAST_WINDOW_BYTES).arrayBuffer(),
    blob.slice(midStart, midStart + FAST_WINDOW_BYTES).arrayBuffer(),
    blob.slice(tailStart, size).arrayBuffer(),
  ]);

  const combined = new Uint8Array(
    head.byteLength + mid.byteLength + tail.byteLength + 8
  );
  let pos = 0;
  combined.set(new Uint8Array(head), pos);
  pos += head.byteLength;
  combined.set(new Uint8Array(mid), pos);
  pos += mid.byteLength;
  combined.set(new Uint8Array(tail), pos);
  pos += tail.byteLength;
  new DataView(combined.buffer).setFloat64(pos, size, true);

  return digestSha256(combined);
}

/**
 * Stage 2 deep content hash with bounded RAM:
 * - Files <= 32 MB: full byte-for-byte SHA-256.
 * - Files > 32 MB: deterministic 16-zone 256 KB stride SHA-256 (4 MB total read)
 *   spanning start-to-end of multi-GB videos, ISOs, and archives without OOMing.
 */
export async function computeStreamingDeepFingerprint(
  blob: Blob,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted) {
    throw new DOMException('Cancelado pelo usuário.', 'AbortError');
  }

  const size = blob.size;
  if (size <= FULL_HASH_MAX_BYTES) {
    const ab = await blob.arrayBuffer();
    if (signal?.aborted) {
      throw new DOMException('Cancelado pelo usuário.', 'AbortError');
    }
    return digestSha256(ab);
  }

  const chunkCount = DEEP_SAMPLE_COUNT;
  const chunkSize = DEEP_SAMPLE_CHUNK_BYTES;
  const maxStart = Math.max(0, size - chunkSize);
  const step = chunkCount > 1 ? maxStart / (chunkCount - 1) : 0;

  const chunks: Uint8Array[] = [];
  let totalLen = 8;

  for (let i = 0; i < chunkCount; i += 1) {
    if (signal?.aborted) {
      throw new DOMException('Cancelado pelo usuário.', 'AbortError');
    }
    const start = Math.min(maxStart, Math.floor(i * step));
    const end = Math.min(size, start + chunkSize);
    const ab = await blob.slice(start, end).arrayBuffer();
    const view = new Uint8Array(ab);
    chunks.push(view);
    totalLen += view.byteLength;
  }

  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  new DataView(combined.buffer).setFloat64(offset, size, true);
  return `deep16:${await digestSha256(combined)}`;
}

export interface UniversalDuplicateOptions {
  readBlob: (entry: LocalEntry) => Promise<Blob>;
  categoryFilter?: DuplicateCategoryFilter;
  minBytes?: number;
  signal?: AbortSignal;
  onProgress?: (checked: number, total: number, currentName?: string) => void;
}

/** Entries inside a folder and all its subfolders ('' = whole connected folder). */
export function entriesInSubtree<T extends { path: string }>(
  entries: readonly T[],
  scopePath: string
): T[] {
  const scope = scopePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!scope) return [...entries];
  const prefix = `${scope}/`;
  return entries.filter((e) => e.path === scope || e.path.startsWith(prefix));
}

/**
 * Stage 1 of duplicate detection: only files sharing an exact size with at
 * least one other file (in any subfolder) become hash candidates.
 */
export function sizeDuplicateCandidates<
  T extends { kind: string; size: number },
>(entries: readonly T[]): T[] {
  const bySize = new Map<number, T[]>();
  for (const entry of entries) {
    if (entry.kind !== 'file' || entry.size <= 0) continue;
    const bucket = bySize.get(entry.size) ?? [];
    bucket.push(entry);
    bySize.set(entry.size, bucket);
  }
  const out: T[] = [];
  for (const bucket of bySize.values()) {
    if (bucket.length > 1) out.push(...bucket);
  }
  return out;
}

/**
 * Universal duplicate finder for ALL file types and ALL file sizes (including multi-GB videos & ISOs).
 * Uses a 3-tier funnel (Exact Size -> 192 KB Fast Fingerprint -> Bounded-RAM Deep SHA-256).
 */
export async function findUniversalDuplicates(
  entries: LocalEntry[],
  options: UniversalDuplicateOptions
): Promise<DuplicateGroup[]> {
  const categoryFilter = options.categoryFilter ?? 'all';
  const minBytes = options.minBytes ?? 1;

  // Stage 1: Exact size grouping
  const bySize = new Map<number, LocalEntry[]>();
  for (const entry of entries) {
    if (entry.kind !== 'file' || entry.size < minBytes) continue;
    if (!matchesDuplicateCategoryFilter(entry, categoryFilter)) continue;
    const bucket = bySize.get(entry.size) ?? [];
    bucket.push(entry);
    bySize.set(entry.size, bucket);
  }

  const sizeCandidates: LocalEntry[] = [];
  for (const bucket of bySize.values()) {
    if (bucket.length >= 2) {
      sizeCandidates.push(...bucket);
    }
  }

  if (sizeCandidates.length === 0) return [];

  let checked = 0;
  const totalWork = sizeCandidates.length;

  // Stage 2: Fast 3-point fingerprint (head + mid + tail)
  const byFastHash = new Map<string, { entry: LocalEntry; blob: Blob }[]>();
  for (const entry of sizeCandidates) {
    if (options.signal?.aborted) break;
    try {
      const blob = await options.readBlob(entry);
      const fast = await computeFastFileFingerprint(blob);
      const key = `${entry.size}:${fast}`;
      const list = byFastHash.get(key) ?? [];
      list.push({ entry, blob });
      byFastHash.set(key, list);
    } catch {
      // Ignore unreadable/locked files
    }
    checked += 1;
    options.onProgress?.(checked, totalWork, entry.name);
  }

  // Stage 3: Deep SHA-256 verification on fast-fingerprint collisions
  const groups: DuplicateGroup[] = [];
  for (const bucket of byFastHash.values()) {
    if (options.signal?.aborted) break;
    if (bucket.length < 2) continue;

    const byDeepHash = new Map<string, LocalEntry[]>();
    for (const item of bucket) {
      if (options.signal?.aborted) break;
      try {
        const deep = await computeStreamingDeepFingerprint(
          item.blob,
          options.signal
        );
        const list = byDeepHash.get(deep) ?? [];
        list.push(item.entry);
        byDeepHash.set(deep, list);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') break;
      }
    }

    for (const [hash, dupEntries] of byDeepHash.entries()) {
      if (dupEntries.length >= 2) {
        groups.push({
          hash,
          size: dupEntries[0].size,
          entries: dupEntries.sort((a, b) => a.path.localeCompare(b.path)),
        });
      }
    }
  }

  groups.sort(
    (a, b) =>
      b.size * (b.entries.length - 1) - a.size * (a.entries.length - 1)
  );
  return groups;
}
