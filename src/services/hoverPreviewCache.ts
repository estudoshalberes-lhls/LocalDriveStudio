/**
 * The last hover previews stay ready, so that coming back to a file does not
 * read it from disk again. An object URL of a disk file is only a reference:
 * the contents are not copied into memory.
 */
export interface HoverPreviewMedia {
  url: string;
  /** Video only: a small still shown while the player starts. */
  poster?: string;
  dims?: { w: number; h: number };
  duration?: number;
}

const LIMIT = 30;
const cache = new Map<string, HoverPreviewMedia>();

export function getHoverPreview(key: string): HoverPreviewMedia | null {
  const hit = cache.get(key);
  if (!hit) return null;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

export function forgetHoverPreview(key: string): void {
  const hit = cache.get(key);
  if (!hit) return;
  URL.revokeObjectURL(hit.url);
  cache.delete(key);
}

export function rememberHoverPreview(key: string, media: HoverPreviewMedia): void {
  cache.set(key, media);
  while (cache.size > LIMIT) forgetHoverPreview(cache.keys().next().value!);
}
