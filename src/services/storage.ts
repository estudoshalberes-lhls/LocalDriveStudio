import type {
  AudioEqSettings,
  CachedFileHashRecord,
  CachedThumbnailRecord,
  CachedWorkspaceEntryMeta,
  CachedWorkspaceIndexRecord,
  EpubResumeRecord,
  ExtendedFileSystemDirectoryHandle,
  FileActivityEvent,
  FileAnnotationMeta,
  FileSnapshot,
  FileTag,
  FolderOrganizeRoutine,
  LocalEntry,
  MediaResumeRecord,
  MusicPlaylist,
  OperationHistoryItem,
  PinnedFolderShortcut,
  QuickAccessFolder,
  RecentFileMeta,
  SavedSessionProfile,
  SavedSignature,
  SmartFolder,
  SpatialBoardState,
  WorkspacePreferences,
  WorkspaceRecord,
  WorkspaceSessionState,
} from '../types/files';

const DB_NAME = 'localdrive-studio-db';
const DB_VERSION = 4;
const STORE_HANDLES = 'handles';
const STORE_META = 'meta';
const STORE_WORKSPACES = 'workspaces';
const STORE_SNAPSHOTS = 'snapshots';
const STORE_HASHES = 'hashes';
const STORE_THUMBS = 'thumbnails';
// 300 was smaller than one photo folder: opening a 500-photo folder evicted
// its own thumbnails, so every reopen regenerated them from scratch.
const MAX_THUMBS_PER_WORKSPACE = 2000;
let lastThumbEvictionCheckAt = 0;

const MAX_SNAPSHOTS_PER_FILE = 12;
const MAX_SNAPSHOT_BYTES = 15 * 1024 * 1024; // 15 MB safety cap per snapshot

const DEFAULT_PREFS: WorkspacePreferences = {
  theme: 'light',
  uiProfile: 'studio',
  viewMode: 'list',
  sortField: 'name',
  sortDirection: 'asc',
  density: 'comfortable',
  sidebarCollapsed: false,
};

// One shared connection: opening the database again for every thumbnail
// lookup made a cached folder reopen as slowly as generating the previews.
let databasePromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  databasePromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      databasePromise = null;
      reject(new Error('IndexedDB indisponível neste navegador.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_HANDLES)) {
        db.createObjectStore(STORE_HANDLES);
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
      if (!db.objectStoreNames.contains(STORE_WORKSPACES)) {
        db.createObjectStore(STORE_WORKSPACES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        const snapStore = db.createObjectStore(STORE_SNAPSHOTS, {
          keyPath: 'id',
        });
        snapStore.createIndex('by_file', ['workspaceKey', 'filePath'], {
          unique: false,
        });
      }
      if (!db.objectStoreNames.contains(STORE_HASHES)) {
        const hashStore = db.createObjectStore(STORE_HASHES, {
          keyPath: 'key',
        });
        hashStore.createIndex('by_workspace', 'workspaceKey', {
          unique: false,
        });
      }
      if (!db.objectStoreNames.contains(STORE_THUMBS)) {
        const thumbStore = db.createObjectStore(STORE_THUMBS, {
          keyPath: 'key',
        });
        thumbStore.createIndex('by_workspace', 'workspaceKey', {
          unique: false,
        });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => {
        databasePromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      databasePromise = null;
      reject(request.error);
    };
  });
  return databasePromise;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  try {
    const db = await openDatabase();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet<T>(storeName: string, key: string, value: T): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore IndexedDB quota or private browsing errors gracefully
  }
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore errors
  }
}

export async function saveRootDirectoryHandle(
  handle: ExtendedFileSystemDirectoryHandle
): Promise<void> {
  await idbSet(STORE_HANDLES, 'rootDirectory', handle);
}

export async function loadRootDirectoryHandle(): Promise<ExtendedFileSystemDirectoryHandle | null> {
  return idbGet<ExtendedFileSystemDirectoryHandle>(STORE_HANDLES, 'rootDirectory');
}

export async function clearRootDirectoryHandle(): Promise<void> {
  await idbDelete(STORE_HANDLES, 'rootDirectory');
}

export async function loadPreferences(): Promise<WorkspacePreferences> {
  const stored = await idbGet<Partial<WorkspacePreferences>>(STORE_META, 'preferences');
  return { ...DEFAULT_PREFS, ...(stored ?? {}) };
}

export async function savePreferences(prefs: WorkspacePreferences): Promise<void> {
  await idbSet(STORE_META, 'preferences', prefs);
}

export async function loadFavorites(): Promise<string[]> {
  const favs = await idbGet<string[]>(STORE_META, 'favorites');
  return Array.isArray(favs) ? favs : [];
}

export async function saveFavorites(favorites: string[]): Promise<void> {
  await idbSet(STORE_META, 'favorites', favorites);
}

export async function loadRecents(): Promise<RecentFileMeta[]> {
  const recents = await idbGet<RecentFileMeta[]>(STORE_META, 'recents');
  return Array.isArray(recents) ? recents : [];
}

export async function saveRecents(recents: RecentFileMeta[]): Promise<void> {
  await idbSet(STORE_META, 'recents', recents.slice(0, 40));
}

// --- Multi-Workspaces ---

export async function loadWorkspaces(): Promise<WorkspaceRecord[]> {
  try {
    const db = await openDatabase();
    const list = await new Promise<WorkspaceRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_WORKSPACES, 'readonly');
      const store = tx.objectStore(STORE_WORKSPACES);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as WorkspaceRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return list.sort((a, b) => b.lastUsed - a.lastUsed);
  } catch {
    return [];
  }
}

export type WorkspaceOverlapResult =
  | { kind: 'same'; workspace: WorkspaceRecord }
  | { kind: 'child-of-existing'; workspace: WorkspaceRecord; relativePath: string }
  | {
      kind: 'parent-of-existing';
      children: { workspace: WorkspaceRecord; relativePath: string }[];
    }
  | { kind: 'distinct' };

/**
 * Checks whether `handle` is identical to, nested inside, or a parent of any
 * already-connected HD workspace so folders are never duplicated across HDs.
 */
export async function resolveWorkspaceOverlap(
  handle: ExtendedFileSystemDirectoryHandle,
  existingList?: WorkspaceRecord[]
): Promise<WorkspaceOverlapResult> {
  const existing = existingList ?? (await loadWorkspaces());

  // 1. Exact same folder on disk
  for (const ws of existing) {
    try {
      if (await ws.handle.isSameEntry(handle)) {
        return { kind: 'same', workspace: ws };
      }
    } catch {
      // ignore stale handle comparison errors
    }
  }

  // 2. Newly picked folder is already a subfolder inside an existing connected HD
  let deepestParent: { workspace: WorkspaceRecord; relativePath: string } | null =
    null;
  for (const ws of existing) {
    try {
      if (typeof ws.handle.resolve === 'function') {
        const rel = await ws.handle.resolve(handle);
        if (Array.isArray(rel) && rel.length > 0) {
          const relPath = rel.join('/');
          if (
            !deepestParent ||
            relPath.length < deepestParent.relativePath.length
          ) {
            deepestParent = { workspace: ws, relativePath: relPath };
          }
        }
      }
    } catch {
      // ignore
    }
  }
  if (deepestParent) {
    return {
      kind: 'child-of-existing',
      workspace: deepestParent.workspace,
      relativePath: deepestParent.relativePath,
    };
  }

  // 3. Newly picked folder is a parent folder containing one or more existing workspaces
  const containedChildren: {
    workspace: WorkspaceRecord;
    relativePath: string;
  }[] = [];
  if (typeof handle.resolve === 'function') {
    for (const ws of existing) {
      try {
        const rel = await handle.resolve(ws.handle);
        if (Array.isArray(rel) && rel.length > 0) {
          containedChildren.push({
            workspace: ws,
            relativePath: rel.join('/'),
          });
        }
      } catch {
        // ignore
      }
    }
  }
  if (containedChildren.length > 0) {
    return { kind: 'parent-of-existing', children: containedChildren };
  }

  return { kind: 'distinct' };
}

/**
 * Removes duplicate WorkspaceRecords in IndexedDB that point to the exact same
 * physical directory on disk (`isSameEntry === true`).
 */
export async function deduplicateSavedWorkspaces(): Promise<WorkspaceRecord[]> {
  const existing = await loadWorkspaces();
  if (existing.length <= 1) return existing;

  const kept: WorkspaceRecord[] = [];
  const duplicateIds: string[] = [];

  for (const candidate of existing) {
    let isDup = false;
    for (const unique of kept) {
      try {
        if (await unique.handle.isSameEntry(candidate.handle)) {
          isDup = true;
          break;
        }
      } catch {
        // ignore stale comparison error
      }
    }
    if (isDup) {
      duplicateIds.push(candidate.id);
    } else {
      kept.push(candidate);
    }
  }

  if (duplicateIds.length > 0) {
    for (const dupId of duplicateIds) {
      await removeWorkspace(dupId);
    }
  }
  return kept;
}

export async function upsertWorkspace(
  handle: ExtendedFileSystemDirectoryHandle
): Promise<WorkspaceRecord> {
  const existing = await loadWorkspaces();
  let matched: WorkspaceRecord | null = null;
  const extraDuplicateIds: string[] = [];

  for (const ws of existing) {
    try {
      if (await ws.handle.isSameEntry(handle)) {
        if (!matched) {
          matched = ws;
        } else {
          extraDuplicateIds.push(ws.id);
        }
      }
    } catch {
      // Ignore comparison error on stale handle
    }
  }

  if (matched) {
    const updated: WorkspaceRecord = {
      ...matched,
      name: handle.name,
      handle,
      lastUsed: Date.now(),
    };
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_WORKSPACES, 'readwrite');
        const store = tx.objectStore(STORE_WORKSPACES);
        store.put(updated);
        for (const dupId of extraDuplicateIds) {
          store.delete(dupId);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore IDB write error
    }
    return updated;
  }

  const created: WorkspaceRecord = {
    id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: handle.name,
    handle,
    lastUsed: Date.now(),
  };

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WORKSPACES, 'readwrite');
      tx.objectStore(STORE_WORKSPACES).put(created);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB write error
  }
  return created;
}

export async function removeWorkspace(workspaceId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_WORKSPACES, 'readwrite');
      tx.objectStore(STORE_WORKSPACES).delete(workspaceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore errors
  }
}

export async function loadActiveWorkspaceId(): Promise<string | null> {
  return idbGet<string>(STORE_META, 'activeWorkspaceId');
}

export async function saveActiveWorkspaceId(id: string | null): Promise<void> {
  if (!id) {
    await idbDelete(STORE_META, 'activeWorkspaceId');
    return;
  }
  await idbSet(STORE_META, 'activeWorkspaceId', id);
}

// --- Local Version Snapshots ---

export async function loadFileSnapshots(
  workspaceKey: string,
  filePath: string
): Promise<FileSnapshot[]> {
  try {
    const db = await openDatabase();
    const list = await new Promise<FileSnapshot[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const index = tx.objectStore(STORE_SNAPSHOTS).index('by_file');
      const req = index.getAll([workspaceKey, filePath]);
      req.onsuccess = () => resolve((req.result as FileSnapshot[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return list.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function saveFileSnapshot(
  workspaceKey: string,
  filePath: string,
  fileName: string,
  mimeType: string,
  data: ArrayBuffer
): Promise<FileSnapshot | null> {
  if (data.byteLength > MAX_SNAPSHOT_BYTES) {
    return null;
  }
  const snapshot: FileSnapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    workspaceKey,
    filePath,
    fileName,
    mimeType,
    size: data.byteLength,
    savedAt: Date.now(),
    data: data.slice(0),
  };

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
      tx.objectStore(STORE_SNAPSHOTS).put(snapshot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Enforce retention cap per file
    const all = await loadFileSnapshots(workspaceKey, filePath);
    if (all.length > MAX_SNAPSHOTS_PER_FILE) {
      const toDelete = all.slice(MAX_SNAPSHOTS_PER_FILE);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
        const store = tx.objectStore(STORE_SNAPSHOTS);
        for (const old of toDelete) {
          store.delete(old.id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    return snapshot;
  } catch {
    return null;
  }
}

export async function deleteFileSnapshot(snapshotId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
      tx.objectStore(STORE_SNAPSHOTS).delete(snapshotId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore errors
  }
}

// --- Local Tags & Notes per File ---

export const DEFAULT_TAGS: FileTag[] = [
  { id: 'tag-urgente', name: 'Urgente', color: '#dc2626' },
  { id: 'tag-revisar', name: 'Revisar', color: '#d97706' },
  { id: 'tag-fiscal', name: 'Fiscal', color: '#2563eb' },
  { id: 'tag-final', name: 'Final', color: '#059669' },
];

export async function loadCustomTags(): Promise<FileTag[]> {
  const stored = await idbGet<FileTag[]>(STORE_META, 'customTags');
  return Array.isArray(stored) && stored.length > 0 ? stored : DEFAULT_TAGS;
}

export async function saveCustomTags(tags: FileTag[]): Promise<void> {
  await idbSet(STORE_META, 'customTags', tags);
}

export async function loadWorkspaceAnnotations(
  workspaceKey: string
): Promise<Record<string, FileAnnotationMeta>> {
  const stored = await idbGet<Record<string, FileAnnotationMeta>>(
    STORE_META,
    `annotations:${workspaceKey}`
  );
  return stored && typeof stored === 'object' ? stored : {};
}

export async function saveWorkspaceAnnotations(
  workspaceKey: string,
  map: Record<string, FileAnnotationMeta>
): Promise<void> {
  await idbSet(STORE_META, `annotations:${workspaceKey}`, map);
}

// --- Per-File Activity History ---

export async function loadWorkspaceActivity(
  workspaceKey: string
): Promise<Record<string, FileActivityEvent[]>> {
  const stored = await idbGet<Record<string, FileActivityEvent[]>>(
    STORE_META,
    `activity:${workspaceKey}`
  );
  return stored && typeof stored === 'object' ? stored : {};
}

export async function saveWorkspaceActivity(
  workspaceKey: string,
  map: Record<string, FileActivityEvent[]>
): Promise<void> {
  const pruned: Record<string, FileActivityEvent[]> = {};
  for (const [filePath, events] of Object.entries(map)) {
    if (Array.isArray(events) && events.length > 0) {
      pruned[filePath] = events.slice(0, 60);
    }
  }
  await idbSet(STORE_META, `activity:${workspaceKey}`, pruned);
}

// --- SHA-256 Duplicate Hash Cache ---

export async function loadCachedHashes(
  workspaceKey: string
): Promise<Map<string, CachedFileHashRecord>> {
  const result = new Map<string, CachedFileHashRecord>();
  if (!workspaceKey) return result;
  try {
    const db = await openDatabase();
    const list = await new Promise<CachedFileHashRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_HASHES, 'readonly');
      const index = tx.objectStore(STORE_HASHES).index('by_workspace');
      const req = index.getAll(workspaceKey);
      req.onsuccess = () => resolve((req.result as CachedFileHashRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    for (const rec of list) {
      result.set(rec.path, rec);
    }
  } catch {
    // Ignore IDB read failures
  }
  return result;
}

export async function saveCachedHashes(
  workspaceKey: string,
  records: CachedFileHashRecord[]
): Promise<void> {
  if (!workspaceKey || records.length === 0) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_HASHES, 'readwrite');
      const store = tx.objectStore(STORE_HASHES);
      for (const rec of records) {
        store.put({
          ...rec,
          key: `${workspaceKey}::${rec.path}`,
          workspaceKey,
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB write quota errors gracefully
  }
}

// --- Smart Folders (Saved Combinable Filters) ---

export async function loadSmartFolders(): Promise<SmartFolder[]> {
  const stored = await idbGet<SmartFolder[]>(STORE_META, 'smartFolders');
  return Array.isArray(stored) ? stored : [];
}

export async function saveSmartFolders(folders: SmartFolder[]): Promise<void> {
  await idbSet(STORE_META, 'smartFolders', folders.slice(0, 30));
}

// --- IndexedDB Thumbnail Cache ---

export async function loadCachedThumbnail(
  workspaceKey: string,
  path: string,
  size: number,
  lastModified: number
): Promise<string | null> {
  if (!workspaceKey || !path) return null;
  try {
    const rec = await idbGet<CachedThumbnailRecord>(
      STORE_THUMBS,
      `${workspaceKey}::${path}`
    );
    if (!rec) return null;
    if (rec.size !== size || rec.lastModified !== lastModified) return null;
    return rec.dataUrl || null;
  } catch {
    return null;
  }
}

export async function saveCachedThumbnail(
  workspaceKey: string,
  path: string,
  size: number,
  lastModified: number,
  dataUrl: string
): Promise<void> {
  if (!workspaceKey || !path || !dataUrl) return;
  try {
    const db = await openDatabase();
    const record: CachedThumbnailRecord = {
      key: `${workspaceKey}::${path}`,
      workspaceKey,
      path,
      size,
      lastModified,
      dataUrl,
      updatedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_THUMBS, 'readwrite');
      tx.objectStore(STORE_THUMBS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Eviction check is throttled and count-based: the old code loaded every
    // cached thumbnail (getAll) on EVERY save, making a folder of N photos
    // cost O(N^2) IndexedDB reads while thumbnails were being generated.
    const now = Date.now();
    if (now - lastThumbEvictionCheckAt < 30_000) return;
    lastThumbEvictionCheckAt = now;
    const totalForWs = await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE_THUMBS, 'readonly');
      const req = tx.objectStore(STORE_THUMBS).index('by_workspace').count(workspaceKey);
      req.onsuccess = () => resolve(req.result ?? 0);
      req.onerror = () => reject(req.error);
    });
    if (totalForWs <= MAX_THUMBS_PER_WORKSPACE) return;
    const allForWs = await new Promise<CachedThumbnailRecord[]>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_THUMBS, 'readonly');
        const idx = tx.objectStore(STORE_THUMBS).index('by_workspace');
        const req = idx.getAll(workspaceKey);
        req.onsuccess = () =>
          resolve((req.result as CachedThumbnailRecord[]) ?? []);
        req.onerror = () => reject(req.error);
      }
    );
    if (allForWs.length > MAX_THUMBS_PER_WORKSPACE) {
      const sorted = allForWs.sort((a, b) => a.updatedAt - b.updatedAt);
      const excess = sorted.slice(0, allForWs.length - MAX_THUMBS_PER_WORKSPACE);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_THUMBS, 'readwrite');
        const store = tx.objectStore(STORE_THUMBS);
        for (const item of excess) {
          store.delete(item.key);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  } catch {
    // Ignore IDB quota failures gracefully
  }
}

// --- Music Equalizer, Saved Playlists & Auto-Resume ---

export const DEFAULT_EQ_SETTINGS: AudioEqSettings = {
  enabled: false,
  preset: 'flat',
  bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  preamp: 0,
  limiter: true,
};

function clampDb(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-12, Math.min(12, Math.round(n * 2) / 2));
}

export async function loadMusicEqSettings(): Promise<AudioEqSettings> {
  const stored = await idbGet<Partial<AudioEqSettings>>(STORE_META, 'musicEq');
  if (!stored || !Array.isArray(stored.bands)) {
    return DEFAULT_EQ_SETTINGS;
  }

  let bands: number[];
  if (stored.bands.length === 10) {
    bands = stored.bands.map(clampDb);
  } else if (stored.bands.length === 5) {
    // Migrate legacy 5-band [60, 230, 910, 3.6k, 14k] cleanly into 10-band curve
    const [b0, b1, b2, b3, b4] = stored.bands.map(clampDb);
    bands = [
      b0,
      b0,
      Math.round((b0 + b1) / 2),
      b1,
      Math.round((b1 + b2) / 2),
      b2,
      Math.round((b2 + b3) / 2),
      b3,
      Math.round((b3 + b4) / 2),
      b4,
    ];
  } else {
    return DEFAULT_EQ_SETTINGS;
  }

  return {
    enabled: Boolean(stored.enabled),
    preset: stored.preset ?? 'flat',
    bands,
    preamp: clampDb(stored.preamp ?? 0),
    limiter: stored.limiter !== false,
  };
}

export async function saveMusicEqSettings(
  settings: AudioEqSettings
): Promise<void> {
  await idbSet(STORE_META, 'musicEq', settings);
}

export async function loadMusicPlaylists(
  workspaceKey: string
): Promise<MusicPlaylist[]> {
  if (!workspaceKey) return [];
  const stored = await idbGet<MusicPlaylist[]>(
    STORE_META,
    `playlists:${workspaceKey}`
  );
  return Array.isArray(stored) ? stored : [];
}

export async function saveMusicPlaylists(
  workspaceKey: string,
  playlists: MusicPlaylist[]
): Promise<void> {
  if (!workspaceKey) return;
  await idbSet(STORE_META, `playlists:${workspaceKey}`, playlists.slice(0, 50));
}

export async function loadMediaResumeMap(
  workspaceKey: string
): Promise<Record<string, MediaResumeRecord>> {
  if (!workspaceKey) return {};
  const stored = await idbGet<Record<string, MediaResumeRecord>>(
    STORE_META,
    `mediaResume:${workspaceKey}`
  );
  return stored && typeof stored === 'object' ? stored : {};
}

export async function saveMediaResumePosition(
  workspaceKey: string,
  input: MediaResumeRecord | { path: string; remove: true }
): Promise<Record<string, MediaResumeRecord>> {
  if (!workspaceKey) return {};
  const current = await loadMediaResumeMap(workspaceKey);
  const next: Record<string, MediaResumeRecord> = { ...current };
  if ('remove' in input && input.remove) {
    delete next[input.path];
  } else {
    const rec = input as MediaResumeRecord;
    next[rec.path] = rec;
    const entries = Object.values(next).sort((a, b) => b.updatedAt - a.updatedAt);
    if (entries.length > 150) {
      const kept: Record<string, MediaResumeRecord> = {};
      for (const item of entries.slice(0, 150)) {
        kept[item.path] = item;
      }
      await idbSet(STORE_META, `mediaResume:${workspaceKey}`, kept);
      return kept;
    }
  }
  await idbSet(STORE_META, `mediaResume:${workspaceKey}`, next);
  return next;
}

// --- Saved Folder Organization Routines ---

export async function loadFolderRoutines(
  workspaceKey: string
): Promise<FolderOrganizeRoutine[]> {
  if (!workspaceKey) return [];
  const stored = await idbGet<FolderOrganizeRoutine[]>(
    STORE_META,
    `folderRoutines:${workspaceKey}`
  );
  return Array.isArray(stored) ? stored : [];
}

export async function saveFolderRoutines(
  workspaceKey: string,
  routines: FolderOrganizeRoutine[]
): Promise<void> {
  if (!workspaceKey) return;
  await idbSet(
    STORE_META,
    `folderRoutines:${workspaceKey}`,
    routines.slice(0, 30)
  );
}

// --- Saved Handwritten Signatures (PDF) ---

export async function loadSavedSignatures(): Promise<SavedSignature[]> {
  const stored = await idbGet<SavedSignature[]>(STORE_META, 'pdfSignatures');
  return Array.isArray(stored) ? stored : [];
}

export async function saveSavedSignatures(
  signatures: SavedSignature[]
): Promise<void> {
  await idbSet(STORE_META, 'pdfSignatures', signatures.slice(0, 20));
}

// --- Pinned Folder Shortcuts (Alt+1..9) ---

export async function loadPinnedFolders(
  workspaceKey: string
): Promise<PinnedFolderShortcut[]> {
  if (!workspaceKey) return [];
  const stored = await idbGet<PinnedFolderShortcut[]>(
    STORE_META,
    `pinnedFolders:${workspaceKey}`
  );
  return Array.isArray(stored) ? stored.slice(0, 9) : [];
}

export async function savePinnedFolders(
  workspaceKey: string,
  shortcuts: PinnedFolderShortcut[]
): Promise<void> {
  if (!workspaceKey) return;
  await idbSet(
    STORE_META,
    `pinnedFolders:${workspaceKey}`,
    shortcuts.slice(0, 9)
  );
}

// --- Global Quick Access Pinned HD Folders ---

export async function loadQuickAccessFolders(): Promise<QuickAccessFolder[]> {
  const stored = await idbGet<QuickAccessFolder[]>(
    STORE_META,
    'quickAccessFolders_v1'
  );
  if (!Array.isArray(stored)) return [];
  return stored.filter((item) => Boolean(item && item.id && item.handle));
}

export async function saveQuickAccessFolders(
  folders: QuickAccessFolder[]
): Promise<void> {
  await idbSet(STORE_META, 'quickAccessFolders_v1', folders.slice(0, 30));
}

// --- EPUB Reader Progress ---

export async function loadEpubResumeMap(
  workspaceKey: string
): Promise<Record<string, EpubResumeRecord>> {
  if (!workspaceKey) return {};
  const stored = await idbGet<Record<string, EpubResumeRecord>>(
    STORE_META,
    `epubResume:${workspaceKey}`
  );
  return stored && typeof stored === 'object' ? stored : {};
}

export async function saveEpubResume(
  workspaceKey: string,
  record: EpubResumeRecord
): Promise<void> {
  if (!workspaceKey || !record.path) return;
  const current = await loadEpubResumeMap(workspaceKey);
  const next: Record<string, EpubResumeRecord> = {
    ...current,
    [record.path]: record,
  };
  await idbSet(STORE_META, `epubResume:${workspaceKey}`, next);
}

// --- Spatial Infinite Visual Board ---

export async function loadSpatialBoard(
  workspaceKey: string
): Promise<SpatialBoardState | null> {
  if (!workspaceKey) return null;
  const stored = await idbGet<SpatialBoardState>(
    STORE_META,
    `spatialBoard:${workspaceKey}`
  );
  if (!stored || !Array.isArray(stored.cards)) return null;
  return {
    cards: stored.cards,
    notes: Array.isArray(stored.notes) ? stored.notes : [],
    edges: Array.isArray(stored.edges) ? stored.edges : [],
    viewport: stored.viewport ?? { x: 80, y: 60, zoom: 1 },
    updatedAt: stored.updatedAt ?? Date.now(),
  };
}

export async function saveSpatialBoard(
  workspaceKey: string,
  board: SpatialBoardState
): Promise<void> {
  if (!workspaceKey) return;
  await idbSet(STORE_META, `spatialBoard:${workspaceKey}`, {
    ...board,
    updatedAt: Date.now(),
  });
}

// --- Persistent Tabs & Saved Workspace Session Profiles ---

export async function loadActiveSessionState(): Promise<WorkspaceSessionState | null> {
  const stored = await idbGet<WorkspaceSessionState>(
    STORE_META,
    'active_session_v1'
  );
  if (!stored || !Array.isArray(stored.tabs) || stored.tabs.length === 0) {
    return null;
  }
  return stored;
}

export async function saveActiveSessionState(
  session: WorkspaceSessionState
): Promise<void> {
  await idbSet(STORE_META, 'active_session_v1', {
    ...session,
    tabs: session.tabs.slice(0, 24),
    updatedAt: Date.now(),
  });
}

export async function loadSavedSessionProfiles(): Promise<
  SavedSessionProfile[]
> {
  const stored = await idbGet<SavedSessionProfile[]>(
    STORE_META,
    'session_profiles_v1'
  );
  return Array.isArray(stored) ? stored : [];
}

export async function saveSavedSessionProfiles(
  profiles: SavedSessionProfile[]
): Promise<void> {
  await idbSet(STORE_META, 'session_profiles_v1', profiles.slice(0, 25));
}

// --- Incremental Persistent Content Search Index Cache ---

export interface CachedSearchTextRecord {
  path: string;
  size: number;
  lastModified: number;
  text: string;
}

const MAX_CACHED_SEARCH_FILES = 400;
const MAX_CACHED_CHARS_PER_FILE = 48_000;

export async function loadCachedSearchIndexMap(
  workspaceKey: string
): Promise<Record<string, CachedSearchTextRecord>> {
  if (!workspaceKey) return {};
  const stored = await idbGet<Record<string, CachedSearchTextRecord>>(
    STORE_META,
    `searchIndex:${workspaceKey}`
  );
  if (!stored || typeof stored !== 'object') return {};
  return stored;
}

export async function saveCachedSearchIndexMap(
  workspaceKey: string,
  map: Record<string, CachedSearchTextRecord>
): Promise<void> {
  if (!workspaceKey) return;
  const entries = Object.entries(map).slice(0, MAX_CACHED_SEARCH_FILES);
  const trimmed: Record<string, CachedSearchTextRecord> = {};
  for (const [k, rec] of entries) {
    trimmed[k] = {
      ...rec,
      text: rec.text.slice(0, MAX_CACHED_CHARS_PER_FILE),
    };
  }
  await idbSet(STORE_META, `searchIndex:${workspaceKey}`, trimmed);
}

// --- Study Keep Notes (Fallback / Offline Draft Cache when HD handle unavailable) ---

export async function loadFallbackStudyNotes(
  scopeKey = 'default'
): Promise<import('../types/files').StudyNote[]> {
  const stored = await idbGet<import('../types/files').StudyNote[]>(
    STORE_META,
    `studyNotesFallback:${scopeKey}`
  );
  return Array.isArray(stored) ? stored : [];
}

export async function saveFallbackStudyNotes(
  scopeKey: string,
  notes: import('../types/files').StudyNote[]
): Promise<void> {
  await idbSet(STORE_META, `studyNotesFallback:${scopeKey}`, notes);
}

// --- Folder Password Locks (PBKDF2 hashes per workspace) ---

export async function loadFolderLocks(
  workspaceKey: string
): Promise<import('./folderLock').FolderLockMap> {
  if (!workspaceKey) return {};
  const stored = await idbGet<import('./folderLock').FolderLockMap>(
    STORE_META,
    `folderLocks:${workspaceKey}`
  );
  if (!stored || typeof stored !== 'object') return {};
  return stored;
}

export async function saveFolderLocks(
  workspaceKey: string,
  locks: import('./folderLock').FolderLockMap
): Promise<void> {
  if (!workspaceKey) return;
  await idbSet(STORE_META, `folderLocks:${workspaceKey}`, locks);
}

// --- Operation History (Auto-archived completed background tasks) ---

export async function loadOperationHistory(): Promise<OperationHistoryItem[]> {
  const stored = await idbGet<OperationHistoryItem[]>(
    STORE_META,
    'operationHistory'
  );
  return Array.isArray(stored) ? stored.slice(0, 100) : [];
}

export async function saveOperationHistory(
  items: OperationHistoryItem[]
): Promise<void> {
  await idbSet(STORE_META, 'operationHistory', items.slice(0, 100));
}

// --- Incremental Workspace Directory Tree Cache (Instant Cold Start Hydration) ---

const MAX_CACHED_INDEX_ENTRIES = 5000;

export async function loadWorkspaceIndexCache(
  workspaceKey: string
): Promise<LocalEntry[]> {
  if (!workspaceKey) return [];
  const stored = await idbGet<CachedWorkspaceIndexRecord>(
    STORE_META,
    `workspaceIndex:${workspaceKey}`
  );
  if (!stored || !Array.isArray(stored.entries)) return [];
  return stored.entries.map((meta) => ({ ...meta }));
}

export async function saveWorkspaceIndexCache(
  workspaceKey: string,
  entries: LocalEntry[]
): Promise<void> {
  if (!workspaceKey) return;
  const serializable: CachedWorkspaceEntryMeta[] = entries
    .slice(0, MAX_CACHED_INDEX_ENTRIES)
    .map((e) => ({
      path: e.path,
      parentPath: e.parentPath,
      name: e.name,
      kind: e.kind,
      extension: e.extension,
      category: e.category,
      editorKind: e.editorKind,
      size: e.size,
      lastModified: e.lastModified,
      mimeType: e.mimeType,
    }));
  const record: CachedWorkspaceIndexRecord = {
    workspaceKey,
    updatedAt: Date.now(),
    entries: serializable,
  };
  await idbSet(STORE_META, `workspaceIndex:${workspaceKey}`, record);
}
