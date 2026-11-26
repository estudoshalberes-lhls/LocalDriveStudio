import type {
  CachedFileHashRecord,
  ExtendedFileSystemDirectoryHandle,
  FileActivityEvent,
  FileAnnotationMeta,
  FileSnapshot,
  FileTag,
  RecentFileMeta,
  SmartFolder,
  WorkspacePreferences,
  WorkspaceRecord,
} from '../types/files';

const DB_NAME = 'localdrive-studio-db';
const DB_VERSION = 3;
const STORE_HANDLES = 'handles';
const STORE_META = 'meta';
const STORE_WORKSPACES = 'workspaces';
const STORE_SNAPSHOTS = 'snapshots';
const STORE_HASHES = 'hashes';

const MAX_SNAPSHOTS_PER_FILE = 12;
const MAX_SNAPSHOT_BYTES = 15 * 1024 * 1024; // 15 MB safety cap per snapshot

const DEFAULT_PREFS: WorkspacePreferences = {
  theme: 'light',
  viewMode: 'list',
  sortField: 'name',
  sortDirection: 'asc',
  density: 'comfortable',
  sidebarCollapsed: false,
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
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
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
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

export async function upsertWorkspace(
  handle: ExtendedFileSystemDirectoryHandle
): Promise<WorkspaceRecord> {
  const existing = await loadWorkspaces();
  for (const ws of existing) {
    try {
      if (await ws.handle.isSameEntry(handle)) {
        const updated: WorkspaceRecord = {
          ...ws,
          name: handle.name,
          handle,
          lastUsed: Date.now(),
        };
        const db = await openDatabase();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_WORKSPACES, 'readwrite');
          tx.objectStore(STORE_WORKSPACES).put(updated);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        return updated;
      }
    } catch {
      // Ignore comparison error on stale handle
    }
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

