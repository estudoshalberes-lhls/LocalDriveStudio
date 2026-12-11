import type { LocalEntry } from '../types/files';
import { buildPhotoThumbnail, revokePhotoThumbUrl, type PhotoThumbData } from './photoMedia';

export interface PhotoFingerprint {
  entry: LocalEntry;
  /** 64-bit difference hash (dHash) stored as two 32-bit unsigned ints */
  hashHi: number;
  hashLo: number;
  width: number;
  height: number;
  pixels: number;
}

export interface PhotoDuplicateGroup {
  id: string;
  kind: 'exact' | 'similar';
  /** Similarity percentage (0..100) for display */
  similarityPct: number;
  /** Index of the recommended best-quality photo to keep (always 0 after sorting) */
  bestIndex: number;
  items: PhotoFingerprint[];
}

export type DuplicateSensitivity = 'exact' | 'high' | 'medium';

function popcount32(x: number): number {
  let v = x >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function hammingDistance64(
  aHi: number,
  aLo: number,
  bHi: number,
  bLo: number
): number {
  return popcount32((aHi ^ bHi) >>> 0) + popcount32((aLo ^ bLo) >>> 0);
}

/**
 * Computes a 64-bit perceptual difference hash (dHash) from an image source URL.
 * Draws onto a 9x8 grayscale canvas and compares adjacent horizontal pixels.
 */
async function computeDHashFromUrl(
  url: string
): Promise<{ hashHi: number; hashLo: number; width: number; height: number } | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.referrerPolicy = 'no-referrer';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao carregar imagem para hash'));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = 9;
    canvas.height = 8;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 9, 8);
    const data = ctx.getImageData(0, 0, 9, 8).data;

    let hi = 0;
    let lo = 0;
    let bit = 0;
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const iLeft = (y * 9 + x) * 4;
        const iRight = (y * 9 + x + 1) * 4;
        const lLeft =
          0.299 * data[iLeft] + 0.587 * data[iLeft + 1] + 0.114 * data[iLeft + 2];
        const lRight =
          0.299 * data[iRight] + 0.587 * data[iRight + 1] + 0.114 * data[iRight + 2];
        if (lLeft > lRight) {
          if (bit < 32) {
            hi = (hi | (1 << bit)) >>> 0;
          } else {
            lo = (lo | (1 << (bit - 32))) >>> 0;
          }
        }
        bit += 1;
      }
    }

    return {
      hashHi: hi,
      hashLo: lo,
      width: img.naturalWidth || img.width || 1,
      height: img.naturalHeight || img.height || 1,
    };
  } catch {
    return null;
  }
}

/**
 * Computes fingerprints for a list of photo entries, reusing already-loaded
 * thumbnails whenever possible (falling back to local blob decode if CORS
 * blocks canvas reading on remote thumbnails).
 */
export async function computePhotoFingerprints(
  entries: LocalEntry[],
  thumbLookup: (path: string) => PhotoThumbData | undefined,
  options?: {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, currentName: string) => void;
  }
): Promise<PhotoFingerprint[]> {
  const results: PhotoFingerprint[] = [];
  const total = entries.length;

  for (let i = 0; i < total; i += 1) {
    if (options?.signal?.aborted) break;
    const entry = entries[i];
    options?.onProgress?.(i, total, entry.name);

    const existingThumb = thumbLookup(entry.path);
    let computed: {
      hashHi: number;
      hashLo: number;
      width: number;
      height: number;
    } | null = null;

    if (existingThumb && !existingThumb.failed && existingThumb.url.startsWith('blob:')) {
      computed = await computeDHashFromUrl(existingThumb.url);
      if (computed) {
        computed.width = existingThumb.width || computed.width;
        computed.height = existingThumb.height || computed.height;
      }
    }

    if (!computed) {
      // Force local blob decoding (bypassing externalThumbnailUrl CORS taint)
      const localEntryForDecode: LocalEntry = entry.externalThumbnailUrl
        ? { ...entry, externalThumbnailUrl: null }
        : entry;
      try {
        const tempThumb = await buildPhotoThumbnail(localEntryForDecode, 200);
        try {
          computed = await computeDHashFromUrl(tempThumb.url);
          if (computed) {
            computed.width = tempThumb.width || computed.width;
            computed.height = tempThumb.height || computed.height;
          }
        } finally {
          revokePhotoThumbUrl(tempThumb.url);
        }
      } catch {
        computed = null;
      }
    }

    if (computed) {
      results.push({
        entry,
        hashHi: computed.hashHi,
        hashLo: computed.hashLo,
        width: computed.width,
        height: computed.height,
        pixels: computed.width * computed.height,
      });
    }
  }

  options?.onProgress?.(total, total, '');
  return results;
}

/**
 * Clusters photo fingerprints into exact & visually similar groups using
 * union-find over dHash Hamming distance + exact size/name match.
 */
export function groupPhotoDuplicates(
  fingerprints: PhotoFingerprint[],
  sensitivity: DuplicateSensitivity
): PhotoDuplicateGroup[] {
  const maxDist =
    sensitivity === 'exact' ? 2 : sensitivity === 'high' ? 6 : 11;

  const n = fingerprints.length;
  if (n < 2) return [];

  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    let cur = x;
    while (parent[cur] !== root) {
      const nxt = parent[cur];
      parent[cur] = root;
      cur = nxt;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < n; i += 1) {
    const a = fingerprints[i];
    const ratioA = a.width / Math.max(1, a.height);
    for (let j = i + 1; j < n; j += 1) {
      const b = fingerprints[j];
      const ratioB = b.width / Math.max(1, b.height);
      // Avoid false matches between wildly different aspect ratios (e.g. portrait vs landscape)
      if (Math.abs(ratioA - ratioB) > 0.35) continue;

      const dist = hammingDistance64(a.hashHi, a.hashLo, b.hashHi, b.hashLo);
      if (dist <= maxDist) {
        union(i, j);
      }
    }
  }

  const buckets = new Map<number, PhotoFingerprint[]>();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    const arr = buckets.get(root) ?? [];
    arr.push(fingerprints[i]);
    buckets.set(root, arr);
  }

  const groups: PhotoDuplicateGroup[] = [];
  for (const [, rawItems] of buckets) {
    if (rawItems.length < 2) continue;
    // Sort best quality first: highest pixel count, then largest file size, then earliest/original name
    const items = [...rawItems].sort((a, b) => {
      if (b.pixels !== a.pixels) return b.pixels - a.pixels;
      if (b.entry.size !== a.entry.size) return b.entry.size - a.entry.size;
      return a.entry.name.length - b.entry.name.length;
    });

    // Compute average distance to best item
    let totalDist = 0;
    let exactCount = 0;
    for (let k = 1; k < items.length; k += 1) {
      const d = hammingDistance64(
        items[0].hashHi,
        items[0].hashLo,
        items[k].hashHi,
        items[k].hashLo
      );
      totalDist += d;
      if (d <= 2) exactCount += 1;
    }
    const avgDist = totalDist / Math.max(1, items.length - 1);
    const similarityPct = Math.max(
      50,
      Math.min(100, Math.round((1 - avgDist / 64) * 100))
    );
    const isExact = exactCount === items.length - 1;

    groups.push({
      id: items[0].entry.path,
      kind: isExact ? 'exact' : 'similar',
      similarityPct,
      bestIndex: 0,
      items,
    });
  }

  // Sort exact groups first, then largest duplicate clusters
  groups.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'exact' ? -1 : 1;
    if (b.items.length !== a.items.length) return b.items.length - a.items.length;
    return b.similarityPct - a.similarityPct;
  });

  return groups;
}
