import { isAudioExtension, isImageExtension, isVideoExtension } from './fileHelpers';
import type { LocalEntry } from '../types/files';

/**
 * Editor tab policy (Explorer-like): photos are ephemeral — opening a photo
 * replaces the previous photo tab instead of piling up a separate tab per
 * picture, and leaving the viewer closes that tab automatically. Audio and
 * video already behaved this way; images now follow the same rule. Other
 * files keep their persistent tabs until the user closes them.
 */
export function isEphemeralEditorEntry(entry: Pick<LocalEntry, 'extension'>): boolean {
  return (
    isImageExtension(entry.extension) ||
    isAudioExtension(entry.extension) ||
    isVideoExtension(entry.extension)
  );
}

function sameEphemeralKind(a: LocalEntry, b: LocalEntry): boolean {
  if (isImageExtension(a.extension) && isImageExtension(b.extension)) return true;
  if (isAudioExtension(a.extension) && isAudioExtension(b.extension)) return true;
  if (isVideoExtension(a.extension) && isVideoExtension(b.extension)) return true;
  return false;
}

/** Adds/replaces the tab for an opened entry, honouring the ephemeral rule. */
export function upsertEditorTab(prev: LocalEntry[], entry: LocalEntry): LocalEntry[] {
  const existingIdx = prev.findIndex((t) => t.path === entry.path);
  if (existingIdx >= 0) {
    return prev.map((t, idx) => (idx === existingIdx ? entry : t));
  }
  if (isEphemeralEditorEntry(entry)) {
    const kindIdx = prev.findIndex((t) => sameEphemeralKind(t, entry));
    if (kindIdx >= 0) {
      return prev.map((t, idx) => (idx === kindIdx ? entry : t));
    }
  }
  return [...prev, entry].slice(-12);
}

/**
 * Tabs to keep after leaving the viewer for `entry`: ephemeral entries
 * (photos above all) close their tab automatically; persistent files keep
 * theirs. Tabs the user opened for other files are never touched.
 */
export function tabsAfterLeavingViewer(
  prev: LocalEntry[],
  entry: LocalEntry | null
): LocalEntry[] {
  if (!entry || !isEphemeralEditorEntry(entry)) return prev;
  return prev.filter((t) => t.path !== entry.path);
}
