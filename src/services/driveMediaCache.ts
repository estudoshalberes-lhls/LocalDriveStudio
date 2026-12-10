/**
 * Smart IndexedDB LRU cache for Google Drive media files (songs, covers, clips).
 * Avoids re-downloading tracks/files already played while bounding disk usage.
 */

const DB_NAME = 'localdrive-gdrive-media-cache-v1';
const STORE_NAME = 'blobs';
const MAX_CACHE_BYTES = 260 * 1024 * 1024; // 260 MB total LRU cap
const MAX_SINGLE_FILE_BYTES = 95 * 1024 * 1024; // Skip caching individual files > 95 MB

interface CachedDriveMediaRecord {
  key: string;
  driveFileId: string;
  name: string;
  mimeType: string;
  size: number;
  lastModified: number;
  lastAccessedAt: number;
  blob: Blob;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export function buildDriveMediaCacheKey(
  driveFileId: string,
  size: number,
  lastModified: number
): string {
  return `${driveFileId}|${size}|${lastModified}`;
}

export async function getCachedDriveMediaFile(
  driveFileId: string,
  size: number,
  lastModified: number
): Promise<File | null> {
  const db = await openCacheDb();
  if (!db) return null;
  const key = buildDriveMediaCacheKey(driveFileId, size, lastModified);

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as CachedDriveMediaRecord | undefined;
        if (!rec || !(rec.blob instanceof Blob)) {
          resolve(null);
          return;
        }
        rec.lastAccessedAt = Date.now();
        try {
          store.put(rec);
        } catch {
          // ignore LRU timestamp update failure
        }
        resolve(
          new File([rec.blob], rec.name, {
            type: rec.mimeType || rec.blob.type,
            lastModified: rec.lastModified,
          })
        );
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function evictIfNeeded(db: IDBDatabase, incomingBytes: number): Promise<void> {
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result as CachedDriveMediaRecord[]) ?? [];
        let total = records.reduce((sum, r) => sum + (r.size || 0), 0);
        if (total + incomingBytes <= MAX_CACHE_BYTES) {
          resolve();
          return;
        }
        records.sort((a, b) => (a.lastAccessedAt || 0) - (b.lastAccessedAt || 0));
        for (const rec of records) {
          if (total + incomingBytes <= MAX_CACHE_BYTES) break;
          store.delete(rec.key);
          total -= rec.size || 0;
        }
        resolve();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function putCachedDriveMediaFile(
  driveFileId: string,
  file: File,
  size: number,
  lastModified: number
): Promise<void> {
  if (file.size <= 0 || file.size > MAX_SINGLE_FILE_BYTES) return;
  const db = await openCacheDb();
  if (!db) return;

  await evictIfNeeded(db, file.size);

  const key = buildDriveMediaCacheKey(driveFileId, size, lastModified);
  const record: CachedDriveMediaRecord = {
    key,
    driveFileId,
    name: file.name,
    mimeType: file.type,
    size: file.size,
    lastModified,
    lastAccessedAt: Date.now(),
    blob: file,
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getDriveMediaCacheStats(): Promise<{
  count: number;
  totalBytes: number;
}> {
  const db = await openCacheDb();
  if (!db) return { count: 0, totalBytes: 0 };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const records = (req.result as CachedDriveMediaRecord[]) ?? [];
        const totalBytes = records.reduce((sum, r) => sum + (r.size || 0), 0);
        resolve({ count: records.length, totalBytes });
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0 });
    } catch {
      resolve({ count: 0, totalBytes: 0 });
    }
  });
}

export async function clearDriveMediaCache(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
