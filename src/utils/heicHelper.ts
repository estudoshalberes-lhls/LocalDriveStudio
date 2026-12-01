import { readEntryFile } from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { isHeicExtension } from './fileHelpers';

/**
 * Converts HEIC/HEIF blobs to JPEG in-browser via heic2any for display in <img> and canvas.
 * For non-HEIC entries, returns the raw File directly with zero overhead.
 */
export async function resolveRenderableImageBlob(
  entry: LocalEntry
): Promise<{ blob: Blob; convertedFromHeic: boolean }> {
  const file = await readEntryFile(entry);
  if (!isHeicExtension(entry.extension) && file.type !== 'image/heic' && file.type !== 'image/heif') {
    return { blob: file, convertedFromHeic: false };
  }

  const { default: heic2any } = await import('heic2any');
  const out = await heic2any({
    blob: file,
    toType: 'image/jpeg',
    quality: 0.92,
  });
  const blob = Array.isArray(out) ? out[0] : out;
  return { blob, convertedFromHeic: true };
}
