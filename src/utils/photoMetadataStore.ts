import { readEntryAsArrayBuffer } from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { parseJpegExif } from './exifTools';

const PHOTO_TAGS_PREFIX = 'localdrive_photo_tags_v1::';
const PHOTO_EXIF_INDEX_PREFIX = 'localdrive_photo_exif_idx_v1::';

export const SUGGESTED_PHOTO_TAGS = [
  'Documentos',
  'Família',
  'Viagem',
  'Estudos',
  'Trabalho',
  'Recibos',
  'Eventos',
] as const;

export interface PhotoExifIndexRecord {
  camera?: string;
  year?: number;
  dateTime?: string;
  hasGps?: boolean;
  gpsLabel?: string;
  scannedAt: number;
}

export type PhotoTagsMap = Record<string, string[]>;
export type PhotoExifIndexMap = Record<string, PhotoExifIndexRecord>;

export function normalizeTagLabel(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, 32);
}

export function loadPhotoTags(workspaceKey: string): PhotoTagsMap {
  try {
    const raw = localStorage.getItem(PHOTO_TAGS_PREFIX + workspaceKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const result: PhotoTagsMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        const clean = v
          .filter((item): item is string => typeof item === 'string')
          .map(normalizeTagLabel)
          .filter(Boolean);
        if (clean.length > 0) {
          result[k] = Array.from(new Set(clean));
        }
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function savePhotoTags(workspaceKey: string, map: PhotoTagsMap): void {
  try {
    localStorage.setItem(PHOTO_TAGS_PREFIX + workspaceKey, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPhotoExifIndex(workspaceKey: string): PhotoExifIndexMap {
  try {
    const raw = localStorage.getItem(PHOTO_EXIF_INDEX_PREFIX + workspaceKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as PhotoExifIndexMap;
  } catch {
    return {};
  }
}

export function savePhotoExifIndex(
  workspaceKey: string,
  map: PhotoExifIndexMap
): void {
  try {
    localStorage.setItem(
      PHOTO_EXIF_INDEX_PREFIX + workspaceKey,
      JSON.stringify(map)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function parseExifYear(dateTime?: string): number | undefined {
  if (!dateTime) return undefined;
  const match = dateTime.match(/^(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  if (year >= 1970 && year <= 2100) return year;
  return undefined;
}

/**
 * Incrementally extracts lightweight EXIF metadata (camera model, capture year,
 * GPS presence) from JPEG entries for instant camera/date/location filtering.
 * Skips already-indexed entries unless `force` is true.
 */
export async function scanPhotosExifMetadata(
  entries: LocalEntry[],
  existing: PhotoExifIndexMap,
  options?: {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, updated: PhotoExifIndexMap) => void;
    maxEntries?: number;
  }
): Promise<PhotoExifIndexMap> {
  const next: PhotoExifIndexMap = { ...existing };
  const candidates = entries
    .filter((entry) => {
      if (next[entry.path]) return false;
      const ext = entry.extension.toLowerCase();
      return ext === 'jpg' || ext === 'jpeg';
    })
    .slice(0, options?.maxEntries ?? 400);

  const total = candidates.length;
  let done = 0;

  for (const entry of candidates) {
    if (options?.signal?.aborted) break;
    try {
      const buf = await readEntryAsArrayBuffer(entry);
      const exif = parseJpegExif(buf);
      const camera = [exif.make, exif.model]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      const year =
        parseExifYear(exif.dateTime) ??
        (entry.lastModified ? new Date(entry.lastModified).getFullYear() : undefined);

      next[entry.path] = {
        camera: camera || undefined,
        year,
        dateTime: exif.dateTime || undefined,
        hasGps: Boolean(exif.hasGps),
        gpsLabel:
          exif.hasGps && exif.gpsLat !== undefined && exif.gpsLng !== undefined
            ? `${exif.gpsLat.toFixed(3)}, ${exif.gpsLng.toFixed(3)}`
            : undefined,
        scannedAt: Date.now(),
      };
    } catch {
      next[entry.path] = {
        year: entry.lastModified
          ? new Date(entry.lastModified).getFullYear()
          : undefined,
        scannedAt: Date.now(),
      };
    }

    done += 1;
    if (done % 5 === 0 || done === total) {
      options?.onProgress?.(done, total, { ...next });
    }
  }

  return next;
}
