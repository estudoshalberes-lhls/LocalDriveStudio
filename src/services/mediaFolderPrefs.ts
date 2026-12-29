import type { ExtendedFileSystemDirectoryHandle, LocalEntry } from '../types/files';
import { compareNames } from '../utils/compareNames';

export type MediaLibraryKind = 'video' | 'music' | 'photo';

const PINNED_FOLDER_PREFIX = 'localdrive_media_pinned_folder_v1::';
const VIDEO_MYLIST_PREFIX = 'localdrive_video_mylist_v1::';
const VIDEO_LIKED_PREFIX = 'localdrive_video_liked_v1::';
const VIDEO_PROFILE_PREFIX = 'localdrive_video_profile_v1::';

const HANDLE_DB_NAME = 'localdrive-pinned-media-handles';
const HANDLE_STORE_NAME = 'handles';

export interface VideoProfileOption {
  id: string;
  name: string;
  color: string;
  initials: string;
}

export const VIDEO_PROFILES: VideoProfileOption[] = [
  { id: 'main', name: 'Principal', color: '#E50914', initials: 'PR' },
  { id: 'animes', name: 'Animes', color: '#2563EB', initials: 'AN' },
  { id: 'cinema', name: 'Cinema', color: '#D97706', initials: 'CI' },
  { id: 'family', name: 'Família', color: '#059669', initials: 'FA' },
];

function normalizeFolderPath(p: string | null | undefined): string {
  if (!p) return '';
  return p.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

export function loadPinnedMediaFolder(
  workspaceKey: string,
  kind: MediaLibraryKind
): string {
  if (!workspaceKey) return '';
  try {
    return normalizeFolderPath(
      localStorage.getItem(`${PINNED_FOLDER_PREFIX}${workspaceKey}::${kind}`)
    );
  } catch {
    return '';
  }
}

export function savePinnedMediaFolder(
  workspaceKey: string,
  kind: MediaLibraryKind,
  folderPath: string
): void {
  if (!workspaceKey) return;
  const clean = normalizeFolderPath(folderPath);
  try {
    const key = `${PINNED_FOLDER_PREFIX}${workspaceKey}::${kind}`;
    if (!clean) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, clean);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Filters a list of entries so only files inside `pinnedFolderPath` (recursively) are returned.
 * Returns the original list untouched when `pinnedFolderPath` is empty (meaning whole HD).
 */
export function filterEntriesByPinnedFolder(
  entries: LocalEntry[],
  pinnedFolderPath: string
): LocalEntry[] {
  const clean = normalizeFolderPath(pinnedFolderPath);
  if (!clean) return entries;
  const prefix = `${clean}/`;
  return entries.filter(
    (entry) =>
      entry.parentPath === clean ||
      entry.path === clean ||
      entry.path.startsWith(prefix)
  );
}

/** Counts how many media entries live inside each folder (including nested subfolders). */
export function countMediaEntriesByFolder(
  mediaEntries: LocalEntry[],
  allFolderPaths: string[]
): Array<{ path: string; count: number }> {
  const counts = new Map<string, number>();
  for (const fp of allFolderPaths) {
    const clean = normalizeFolderPath(fp);
    if (clean) counts.set(clean, 0);
  }
  for (const entry of mediaEntries) {
    if (entry.kind !== 'file') continue;
    const parent = normalizeFolderPath(entry.parentPath);
    if (!parent) continue;
    const parts = parent.split('/').filter(Boolean);
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      counts.set(acc, (counts.get(acc) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([path, count]) => ({ path, count }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        compareNames(a.path, b.path)
    );
}

// ---- Video Library "Minha Lista", "Curtidos" & Profile persistence ----------

function loadStringSet(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];
  } catch {
    return [];
  }
}

function saveStringSet(key: string, list: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(new Set(list))));
  } catch {
    // ignore
  }
}

export function loadVideoMyList(workspaceKey: string): string[] {
  if (!workspaceKey) return [];
  return loadStringSet(`${VIDEO_MYLIST_PREFIX}${workspaceKey}`);
}

export function saveVideoMyList(workspaceKey: string, items: string[]): void {
  if (!workspaceKey) return;
  saveStringSet(`${VIDEO_MYLIST_PREFIX}${workspaceKey}`, items);
}

export function loadVideoLiked(workspaceKey: string): string[] {
  if (!workspaceKey) return [];
  return loadStringSet(`${VIDEO_LIKED_PREFIX}${workspaceKey}`);
}

export function saveVideoLiked(workspaceKey: string, items: string[]): void {
  if (!workspaceKey) return;
  saveStringSet(`${VIDEO_LIKED_PREFIX}${workspaceKey}`, items);
}

export function loadVideoProfileId(workspaceKey: string): string {
  if (!workspaceKey) return VIDEO_PROFILES[0].id;
  try {
    const raw = localStorage.getItem(`${VIDEO_PROFILE_PREFIX}${workspaceKey}`);
    if (raw && VIDEO_PROFILES.some((p) => p.id === raw)) return raw;
  } catch {
    // ignore
  }
  return VIDEO_PROFILES[0].id;
}

export function saveVideoProfileId(workspaceKey: string, profileId: string): void {
  if (!workspaceKey) return;
  try {
    localStorage.setItem(`${VIDEO_PROFILE_PREFIX}${workspaceKey}`, profileId);
  } catch {
    // ignore
  }
}

// ---- Optional dedicated external OS directory handle persisted in IndexedDB ---

function openHandleDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(HANDLE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(HANDLE_STORE_NAME)) {
          req.result.createObjectStore(HANDLE_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadDedicatedMediaDirHandle(
  kind: MediaLibraryKind
): Promise<ExtendedFileSystemDirectoryHandle | null> {
  const db = await openHandleDb();
  if (!db) return null;
  return await new Promise((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readonly');
      const req = tx.objectStore(HANDLE_STORE_NAME).get(`dedicated::${kind}`);
      req.onsuccess = () =>
        resolve((req.result as ExtendedFileSystemDirectoryHandle) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveDedicatedMediaDirHandle(
  kind: MediaLibraryKind,
  handle: ExtendedFileSystemDirectoryHandle | null
): Promise<void> {
  const db = await openHandleDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(HANDLE_STORE_NAME);
      if (handle) {
        store.put(handle, `dedicated::${kind}`);
      } else {
        store.delete(`dedicated::${kind}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ---- Optional linked Google Drive folder per media library ------------------

export interface LinkedDriveMediaFolder {
  folderId: string;
  folderName: string;
}

const DRIVE_MEDIA_FOLDER_PREFIX = 'localdrive_drive_media_folder_v1_';

export function loadLinkedDriveMediaFolder(
  kind: MediaLibraryKind
): LinkedDriveMediaFolder | null {
  try {
    const raw = localStorage.getItem(`${DRIVE_MEDIA_FOLDER_PREFIX}${kind}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LinkedDriveMediaFolder>;
    if (
      typeof parsed?.folderId === 'string' &&
      parsed.folderId.trim() &&
      typeof parsed?.folderName === 'string'
    ) {
      return {
        folderId: parsed.folderId.trim(),
        folderName: parsed.folderName.trim() || 'Google Drive',
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveLinkedDriveMediaFolder(
  kind: MediaLibraryKind,
  folder: LinkedDriveMediaFolder | null
): void {
  try {
    const key = `${DRIVE_MEDIA_FOLDER_PREFIX}${kind}`;
    if (!folder) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(
        key,
        JSON.stringify({
          folderId: folder.folderId,
          folderName: folder.folderName,
        })
      );
    }
  } catch {
    // ignore
  }
}

