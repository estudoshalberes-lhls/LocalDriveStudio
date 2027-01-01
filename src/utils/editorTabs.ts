import { isAudioExtension, isImageExtension, isVideoExtension } from './fileHelpers';
import { normalizeTabPath } from './folderTabs';
import type { LocalEntry } from '../types/files';

/**
 * One identity for "already open", everywhere: local files by normalized
 * path (Windows separators/case), Google Drive files by id (the same file
 * can arrive as gdrive://<id>/name or as a bare id). Clicking something
 * already open focuses its tab instead of opening another.
 */
export function entryOpenIdentity(entry: Pick<LocalEntry, 'path'>): string {
  const path = entry.path ?? '';
  const drive = /^gdrive:\/\/([^/]+)/.exec(path);
  if (drive) return `drive:${drive[1]}`;
  return `local:${normalizeTabPath(path)}`;
}

export function sameOpenEntry(
  a: Pick<LocalEntry, 'path'>,
  b: Pick<LocalEntry, 'path'>
): boolean {
  return entryOpenIdentity(a) === entryOpenIdentity(b);
}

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
  const existingIdx = prev.findIndex((t) => sameOpenEntry(t, entry));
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
  return prev.filter((t) => !sameOpenEntry(t, entry));
}

const viewerFamily = (entry: Pick<LocalEntry, 'extension'>): string =>
  isImageExtension(entry.extension)
    ? 'imagem'
    : isVideoExtension(entry.extension)
      ? 'video'
      : isAudioExtension(entry.extension)
        ? 'audio'
        : 'documento';

/**
 * Files the previous/next arrows go through from `entry`: photos with photos,
 * videos with videos, songs with songs and documents with documents.
 */
export function viewerGroup<T extends Pick<LocalEntry, 'extension' | 'path'>>(
  entry: Pick<LocalEntry, 'extension'>,
  files: T[]
): T[] {
  const family = viewerFamily(entry);
  return files.filter((file) => viewerFamily(file) === family);
}

/** Stepping with the arrows keeps one tab: the next file takes the current one's place. */
export function tabsAfterStepping(prev: LocalEntry[], from: LocalEntry, to: LocalEntry): LocalEntry[] {
  if (prev.some((t) => sameOpenEntry(t, to))) return prev.filter((t) => !sameOpenEntry(t, from));
  const index = prev.findIndex((t) => sameOpenEntry(t, from));
  return index < 0 ? prev : prev.map((t, i) => (i === index ? to : t));
}
