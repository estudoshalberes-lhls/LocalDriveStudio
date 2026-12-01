import type { LocalEntry } from '../types/files';

export const DOSSIER_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']);
export const DOSSIER_TEXT_EXTS = new Set(['md', 'markdown', 'txt', 'log']);

export function isDossierCompatibleEntry(entry: LocalEntry): boolean {
  if (entry.kind !== 'file') return false;
  const ext = entry.extension.toLowerCase();
  return (
    ext === 'pdf' ||
    DOSSIER_IMAGE_EXTS.has(ext) ||
    DOSSIER_TEXT_EXTS.has(ext)
  );
}
