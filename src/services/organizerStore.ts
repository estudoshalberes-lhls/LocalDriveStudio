/**
 * Where the Organizador lives: one folder chosen by the user — either a local
 * folder on disk (File System Access API) OR a folder directly in Google Drive.
 * Inside it:
 *   organizador.json        all columns, cards, labels and dates
 *   calendario.ics          the dated cards, for Google Agenda / Outlook
 *   anexos/<card>/...       card attachments and board/card photos
 *   backups/organizador-AAAA-MM-DD.json   one copy per day (last 14)
 */
import type { ExtendedFileSystemDirectoryHandle } from '../types/files';
import { ORGANIZER_FILE, parseOrganizerData, toIcs, toIsoDate, type OrgData } from '../utils/organizer';
import { decryptEnvelope, encryptText, isEnvelope, OrganizerLockedError, type OrgLock } from '../utils/organizerCrypto';
import { getGoogleDriveAccessToken } from './googleDriveAuth';
import {
  downloadDriveFileBlob,
  DriveApiError,
  DriveAuthError,
  ensureDriveFolderPath,
  findDriveFilesInFolder,
  getDriveFileMetadata,
  listDriveFolders,
  trashDriveFile,
  updateDriveFileContent,
  uploadDriveFile,
  type DriveFile,
} from './googleDriveApi';

export type OrganizerFolder =
  | {
      kind: 'local';
      name: string;
      handle: ExtendedFileSystemDirectoryHandle;
    }
  | {
      kind: 'gdrive';
      name: string;
      folderId: string;
      driveId?: string;
    };

export interface DriveOrganizerFolderInspection {
  hasOrganizerFile: boolean;
  organizerFileLocked: boolean;
  backupJsonFileName: string | null;
  modifiedTime: number | null;
}

export function makeLocalOrganizerFolder(handle: ExtendedFileSystemDirectoryHandle): OrganizerFolder {
  return { kind: 'local', name: handle.name, handle };
}

export function makeDriveOrganizerFolder(
  folderId: string,
  name: string,
  driveId?: string
): OrganizerFolder {
  return { kind: 'gdrive', name, folderId, driveId };
}

export function organizerFolderStorageKey(folder: OrganizerFolder): string {
  return folder.kind === 'gdrive' ? `gdrive:${folder.folderId}` : folder.name;
}

const DB_NAME = 'ld-organizer';
const DB_VERSION = 2;
const STORE = 'handles';
const SNAPSHOT_STORE = 'snapshots';
const KEY = 'folder';
const BACKUP_DIR = 'backups';
const KEEP_BACKUPS = 14;

const localDirQueues = new WeakMap<ExtendedFileSystemDirectoryHandle, Promise<unknown>>();
const driveDirQueues = new Map<string, Promise<unknown>>();
const driveFileIdCache = new Map<string, string>();
const driveFolderIdCache = new Map<string, string>();
const driveLastBackupMeta = new Map<string, { day: string; locked: boolean; at: number }>();
const driveLastIcsWrite = new Map<string, { at: number; locked: boolean }>();

function enqueueFolderOp<T>(folder: OrganizerFolder, fn: () => Promise<T>): Promise<T> {
  if (folder.kind === 'local') {
    const prev = localDirQueues.get(folder.handle) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    localDirQueues.set(folder.handle, next);
    return next;
  }
  const prev = driveDirQueues.get(folder.folderId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  driveDirQueues.set(folder.folderId, next);
  return next;
}

function requireDriveToken(tokenOverride?: string | null): string {
  const token = tokenOverride ?? getGoogleDriveAccessToken();
  if (!token) {
    throw new DriveAuthError('Conecte sua conta do Google Drive para acessar a pasta do organizador.');
  }
  return token;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) db.createObjectStore(SNAPSHOT_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function normalizeStoredFolder(raw: unknown): OrganizerFolder | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.kind === 'gdrive' && typeof obj.folderId === 'string' && obj.folderId) {
    return {
      kind: 'gdrive',
      folderId: obj.folderId,
      name: typeof obj.name === 'string' && obj.name ? obj.name : 'Google Drive',
      driveId: typeof obj.driveId === 'string' ? obj.driveId : undefined,
    };
  }
  if (obj.kind === 'local' && obj.handle && typeof obj.handle === 'object') {
    const handle = obj.handle as ExtendedFileSystemDirectoryHandle;
    return {
      kind: 'local',
      name: typeof obj.name === 'string' && obj.name ? obj.name : handle.name,
      handle,
    };
  }
  // Backward compatibility with legacy raw FileSystemDirectoryHandle stored in IndexedDB
  if (typeof obj.getFileHandle === 'function' && typeof obj.name === 'string') {
    const handle = raw as ExtendedFileSystemDirectoryHandle;
    return { kind: 'local', name: handle.name, handle };
  }
  return null;
}

export async function loadOrganizerFolder(): Promise<OrganizerFolder | null> {
  const db = await openDb();
  if (!db) return null;
  return await new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(normalizeStoredFolder(req.result));
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveOrganizerFolder(folder: OrganizerFolder | null): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      if (folder) tx.objectStore(STORE).put(folder, KEY);
      else tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

interface StoredSnapshot {
  folderName: string;
  updatedAt: number;
  savedAt: number;
  locked: boolean;
  payload: string;
}

/** Saves an immediate local crash/navigation recovery snapshot in IndexedDB. */
export async function saveOrganizerSnapshot(
  folderKey: string,
  data: OrgData,
  lock: OrgLock | null = null
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const plain = JSON.stringify(data);
    const payload = lock ? await encryptText(lock, plain) : plain;
    const record: StoredSnapshot = {
      folderName: folderKey,
      updatedAt: data.updatedAt,
      savedAt: Date.now(),
      locked: Boolean(lock),
      payload,
    };
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).put(record, folderKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // best-effort recovery snapshot
  }
}

export async function loadOrganizerSnapshot(
  folderKey: string,
  secret?: OrgLock | string | null
): Promise<{ data: OrgData; updatedAt: number; savedAt: number } | null> {
  const db = await openDb();
  if (!db) return null;
  const record = await new Promise<StoredSnapshot | null>((resolve) => {
    try {
      const req = db.transaction(SNAPSHOT_STORE, 'readonly').objectStore(SNAPSHOT_STORE).get(folderKey);
      req.onsuccess = () => resolve((req.result as StoredSnapshot) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!record || typeof record.payload !== 'string') return null;
  try {
    const { data } = await decode(record.payload, secret);
    return { data, updatedAt: record.updatedAt || data.updatedAt, savedAt: record.savedAt || 0 };
  } catch {
    return null;
  }
}

export async function clearOrganizerSnapshot(folderKey: string, maxUpdatedAt?: number): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE);
      if (maxUpdatedAt === undefined) {
        store.delete(folderKey);
      } else {
        const req = store.get(folderKey);
        req.onsuccess = () => {
          const existing = req.result as StoredSnapshot | undefined;
          if (!existing || existing.updatedAt <= maxUpdatedAt) {
            store.delete(folderKey);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function organizerFolderSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

/** Opens the local folder picker (its own remembered location, separate from the main HD). */
export async function pickOrganizerFolder(): Promise<ExtendedFileSystemDirectoryHandle> {
  const picker = (window as unknown as { showDirectoryPicker: (o: object) => Promise<ExtendedFileSystemDirectoryHandle> }).showDirectoryPicker;
  return await picker({ id: 'localdrive-organizer', mode: 'readwrite', startIn: 'documents' });
}

export async function folderPermission(folder: OrganizerFolder, request = false): Promise<PermissionState> {
  if (folder.kind === 'gdrive') {
    return getGoogleDriveAccessToken() ? 'granted' : 'prompt';
  }
  const h = folder.handle as unknown as {
    queryPermission?: (o: object) => Promise<PermissionState>;
    requestPermission?: (o: object) => Promise<PermissionState>;
  };
  try {
    const state = (await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
    if (state === 'granted' || !request) return state;
    return (await h.requestPermission?.({ mode: 'readwrite' })) ?? 'denied';
  } catch {
    return 'denied';
  }
}

export interface OrganizerReadResult {
  data: OrgData;
  lastModified: number;
  created: boolean;
  restoredFromBackup: string | null;
  /** Set when adopting an existing LocalDrive_Organizador*.json backup inside a newly chosen Drive folder. */
  importedFromBackup?: string | null;
  /** Set when the file is password-protected (keep it to save again). */
  lock: OrgLock | null;
}

/** Turns the file text into data; asks for the password when it is protected. */
async function decode(text: string, secret?: OrgLock | string | null): Promise<{ data: OrgData; lock: OrgLock | null }> {
  const raw = JSON.parse(text);
  if (!isEnvelope(raw)) return { data: parseOrganizerData(raw), lock: null };
  if (!secret) throw new OrganizerLockedError();
  const { text: plain, lock } = await decryptEnvelope(raw, secret);
  return { data: parseOrganizerData(JSON.parse(plain)), lock };
}

// ============================================================================
// Google Drive low-level helpers
// ============================================================================

function fileCacheKey(parentId: string, name: string): string {
  return `${parentId}::${name}`;
}

async function findDriveFileExact(
  token: string,
  parentId: string,
  name: string
): Promise<DriveFile | null> {
  const files = await findDriveFilesInFolder(token, parentId, { exactName: name });
  const hit = files[0] ?? null;
  if (hit) {
    driveFileIdCache.set(fileCacheKey(parentId, name), hit.id);
  } else {
    driveFileIdCache.delete(fileCacheKey(parentId, name));
  }
  return hit;
}

async function readDriveTextFile(
  token: string,
  parentId: string,
  name: string
): Promise<{ text: string; lastModified: number; file: DriveFile } | null> {
  const file = await findDriveFileExact(token, parentId, name);
  if (!file) return null;
  const { blob } = await downloadDriveFileBlob(token, file);
  const text = await blob.text();
  const lastModified = file.modifiedTime ? Date.parse(file.modifiedTime) || Date.now() : Date.now();
  return { text, lastModified, file };
}

async function writeDriveTextFile(
  token: string,
  parentId: string,
  name: string,
  text: string,
  mimeType: string
): Promise<number> {
  const key = fileCacheKey(parentId, name);
  let fileId = driveFileIdCache.get(key);

  if (!fileId) {
    const existing = await findDriveFileExact(token, parentId, name);
    fileId = existing?.id;
  }

  if (fileId) {
    try {
      const updated = await updateDriveFileContent(token, fileId, text, mimeType);
      driveFileIdCache.set(key, updated.id);
      return updated.modifiedTime ? Date.parse(updated.modifiedTime) || Date.now() : Date.now();
    } catch (err) {
      // File may have been deleted externally; fall through to re-create on 404
      if (!(err instanceof DriveApiError && err.status === 404)) {
        throw err;
      }
      driveFileIdCache.delete(key);
    }
  }

  const created = await uploadDriveFile(
    token,
    new File([text], name, { type: mimeType }),
    parentId
  );
  driveFileIdCache.set(key, created.id);
  return created.modifiedTime ? Date.parse(created.modifiedTime) || Date.now() : Date.now();
}

async function trashDriveFileByName(token: string, parentId: string, name: string): Promise<void> {
  const key = fileCacheKey(parentId, name);
  const file = await findDriveFileExact(token, parentId, name);
  driveFileIdCache.delete(key);
  if (!file) return;
  await trashDriveFile(token, file.id, true);
}

async function findSubfolderInDrive(
  token: string,
  parentId: string,
  segment: string
): Promise<string | null> {
  const cacheKey = `${parentId}::${segment.toLowerCase()}`;
  const cached = driveFolderIdCache.get(cacheKey);
  if (cached) return cached;
  const children = await listDriveFolders(token, parentId);
  for (const child of children) {
    driveFolderIdCache.set(`${parentId}::${child.name.toLowerCase()}`, child.id);
  }
  return driveFolderIdCache.get(cacheKey) ?? null;
}

async function listDriveBackups(token: string, rootFolderId: string): Promise<{ backupFolderId: string | null; files: DriveFile[] }> {
  const backupFolderId = await findSubfolderInDrive(token, rootFolderId, BACKUP_DIR);
  if (!backupFolderId) return { backupFolderId: null, files: [] };
  const all = await findDriveFilesInFolder(token, backupFolderId, { namePrefix: 'organizador-' });
  const valid = all
    .filter((f) => /^organizador-\d{4}-\d{2}-\d{2}\.json$/.test(f.name))
    .sort((a, b) => b.name.localeCompare(a.name));
  return { backupFolderId, files: valid };
}

/**
 * Inspects a Google Drive folder before binding it as the Organizer folder so
 * the user sees clearly whether existing organizer data will be loaded or a
 * new organizador.json file will be created.
 */
export async function inspectDriveOrganizerFolder(
  folderId: string,
  tokenOverride?: string | null
): Promise<DriveOrganizerFolderInspection> {
  const token = requireDriveToken(tokenOverride);
  const main = await readDriveTextFile(token, folderId, ORGANIZER_FILE);
  if (main) {
    let locked = false;
    try {
      locked = isEnvelope(JSON.parse(main.text));
    } catch {
      locked = false;
    }
    return {
      hasOrganizerFile: true,
      organizerFileLocked: locked,
      backupJsonFileName: null,
      modifiedTime: main.lastModified,
    };
  }

  const backups = await findDriveFilesInFolder(token, folderId, {
    namePrefix: 'LocalDrive_Organizador',
  });
  const latestBackup = backups.find((f) => f.name.toLowerCase().endsWith('.json')) ?? null;
  return {
    hasOrganizerFile: false,
    organizerFileLocked: false,
    backupJsonFileName: latestBackup?.name ?? null,
    modifiedTime: latestBackup?.modifiedTime ? Date.parse(latestBackup.modifiedTime) || null : null,
  };
}

// ============================================================================
// Local filesystem low-level helpers
// ============================================================================

async function readTextLocal(dir: ExtendedFileSystemDirectoryHandle, name: string): Promise<{ text: string; lastModified: number } | null> {
  try {
    const file = await (await dir.getFileHandle(name)).getFile();
    return { text: await file.text(), lastModified: file.lastModified };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') return null;
    throw err;
  }
}

async function writeTextLocal(dir: ExtendedFileSystemDirectoryHandle, name: string, text: string): Promise<number> {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
  return (await fh.getFile()).lastModified;
}

async function listBackupsLocal(dir: ExtendedFileSystemDirectoryHandle): Promise<string[]> {
  try {
    const bdir = await dir.getDirectoryHandle(BACKUP_DIR);
    const names: string[] = [];
    for await (const h of bdir.values()) {
      if (h.kind === 'file' && /^organizador-\d{4}-\d{2}-\d{2}\.json$/.test(h.name)) names.push(h.name);
    }
    return names.sort().reverse();
  } catch {
    return [];
  }
}

/** Re-saves old local backups in the current form (protected or not) when it changed. */
async function reencodeBackupsLocal(bdir: FileSystemDirectoryHandle, names: string[], lock: OrgLock | null) {
  for (const name of names) {
    try {
      const fh = await bdir.getFileHandle(name);
      const text = await (await fh.getFile()).text();
      const protectedNow = isEnvelope(JSON.parse(text));
      if (protectedNow === Boolean(lock)) continue;
      if (lock) await writeTextLocal(bdir as unknown as ExtendedFileSystemDirectoryHandle, name, await encryptText(lock, text));
      else await bdir.removeEntry(name);
    } catch {
      // skip
    }
  }
}

// ============================================================================
// Unified Organizer Read / Write / Status
// ============================================================================

/** True when organizador.json is password-protected. */
export async function organizerIsLocked(folder: OrganizerFolder): Promise<boolean> {
  try {
    if (folder.kind === 'local') {
      const main = await readTextLocal(folder.handle, ORGANIZER_FILE);
      return Boolean(main) && isEnvelope(JSON.parse(main!.text));
    }
    const token = getGoogleDriveAccessToken();
    if (!token) return false;
    const main = await readDriveTextFile(token, folder.folderId, ORGANIZER_FILE);
    return Boolean(main) && isEnvelope(JSON.parse(main!.text));
  } catch {
    return false;
  }
}

async function readOrganizerLocalRaw(
  dir: ExtendedFileSystemDirectoryHandle,
  secret?: OrgLock | string | null
): Promise<OrganizerReadResult> {
  const main = await readTextLocal(dir, ORGANIZER_FILE);
  if (!main) {
    const data = parseOrganizerData(null);
    const lastModified = await writeOrganizerLocalRaw(dir, data);
    return { data, lastModified, created: true, restoredFromBackup: null, lock: null };
  }
  try {
    const { data, lock } = await decode(main.text, secret);
    return { data, lastModified: main.lastModified, created: false, restoredFromBackup: null, lock };
  } catch (err) {
    if (err instanceof Error && (err.name === 'OrganizerLockedError' || err.name === 'WrongPasswordError')) throw err;
    const backups = await listBackupsLocal(dir);
    for (const name of backups) {
      try {
        const bdir = await dir.getDirectoryHandle(BACKUP_DIR);
        const b = await readTextLocal(bdir, name);
        if (!b) continue;
        const { data, lock } = await decode(b.text, secret);
        await writeTextLocal(dir, `organizador.danificado-${Date.now()}.json`, main.text);
        const lastModified = await writeOrganizerLocalRaw(dir, data, lock);
        return { data, lastModified, created: false, restoredFromBackup: name, lock };
      } catch {
        // try an older one
      }
    }
    throw new Error('O arquivo organizador.json está danificado e não há cópia de segurança válida.');
  }
}

async function readOrganizerDriveRaw(
  folder: Extract<OrganizerFolder, { kind: 'gdrive' }>,
  secret?: OrgLock | string | null
): Promise<OrganizerReadResult> {
  const token = requireDriveToken();
  const main = await readDriveTextFile(token, folder.folderId, ORGANIZER_FILE);
  if (!main) {
    // Check if the chosen Drive folder already contains a LocalDrive_Organizador*.json export
    const existingExports = await findDriveFilesInFolder(token, folder.folderId, {
      namePrefix: 'LocalDrive_Organizador',
    });
    const latestExport = existingExports.find((f) => f.name.toLowerCase().endsWith('.json'));
    if (latestExport) {
      try {
        const { blob } = await downloadDriveFileBlob(token, latestExport);
        const { data, lock } = await decode(await blob.text(), secret);
        const lastModified = await writeOrganizerDriveRaw(folder, data, lock, true);
        return {
          data,
          lastModified,
          created: false,
          restoredFromBackup: null,
          importedFromBackup: latestExport.name,
          lock,
        };
      } catch (err) {
        if (err instanceof Error && (err.name === 'OrganizerLockedError' || err.name === 'WrongPasswordError')) {
          throw err;
        }
        // fall through and create fresh organizer
      }
    }

    const data = parseOrganizerData(null);
    const lastModified = await writeOrganizerDriveRaw(folder, data, null, true);
    return { data, lastModified, created: true, restoredFromBackup: null, lock: null };
  }

  try {
    const { data, lock } = await decode(main.text, secret);
    return { data, lastModified: main.lastModified, created: false, restoredFromBackup: null, lock };
  } catch (err) {
    if (err instanceof Error && (err.name === 'OrganizerLockedError' || err.name === 'WrongPasswordError')) throw err;
    const { files: backups } = await listDriveBackups(token, folder.folderId);
    for (const bFile of backups) {
      try {
        const { blob } = await downloadDriveFileBlob(token, bFile);
        const { data, lock } = await decode(await blob.text(), secret);
        await writeDriveTextFile(
          token,
          folder.folderId,
          `organizador.danificado-${Date.now()}.json`,
          main.text,
          'application/json'
        );
        const lastModified = await writeOrganizerDriveRaw(folder, data, lock, true);
        return { data, lastModified, created: false, restoredFromBackup: bFile.name, lock };
      } catch {
        // try older backup
      }
    }
    throw new Error('O arquivo organizador.json no Google Drive está danificado e não há cópia de segurança válida.');
  }
}

export function readOrganizer(
  folder: OrganizerFolder,
  secret?: OrgLock | string | null
): Promise<OrganizerReadResult> {
  return enqueueFolderOp(folder, () =>
    folder.kind === 'local'
      ? readOrganizerLocalRaw(folder.handle, secret)
      : readOrganizerDriveRaw(folder, secret)
  );
}

/** Saves everything locally; once a day also keeps a dated backup. Returns the new modification time. */
async function writeOrganizerLocalRaw(
  dir: ExtendedFileSystemDirectoryHandle,
  data: OrgData,
  lock: OrgLock | null = null
): Promise<number> {
  const plain = JSON.stringify(data, null, 2);
  const json = lock ? await encryptText(lock, plain) : plain;
  const lastModified = await writeTextLocal(dir, ORGANIZER_FILE, json);
  if (lock) await dir.removeEntry('calendario.ics').catch(() => {});
  else await writeTextLocal(dir, 'calendario.ics', toIcs(data)).catch(() => 0);
  try {
    const bdir = await dir.getDirectoryHandle(BACKUP_DIR, { create: true });
    const today = `organizador-${toIsoDate(new Date())}.json`;
    await writeTextLocal(bdir, today, json);
    const all = await listBackupsLocal(dir);
    for (const old of all.slice(KEEP_BACKUPS)) await bdir.removeEntry(old).catch(() => {});
    await reencodeBackupsLocal(bdir, all.filter((n) => n !== today).slice(0, KEEP_BACKUPS), lock);
  } catch {
    // backups are best effort
  }
  return lastModified;
}

/** Saves everything into the selected Google Drive folder. */
async function writeOrganizerDriveRaw(
  folder: Extract<OrganizerFolder, { kind: 'gdrive' }>,
  data: OrgData,
  lock: OrgLock | null = null,
  forceAuxiliary = false
): Promise<number> {
  const token = requireDriveToken();
  const plain = JSON.stringify(data, null, 2);
  const json = lock ? await encryptText(lock, plain) : plain;
  const lastModified = await writeDriveTextFile(
    token,
    folder.folderId,
    ORGANIZER_FILE,
    json,
    'application/json'
  );

  const now = Date.now();
  const lockedNow = Boolean(lock);

  // Keep calendario.ics up to date without spamming Drive API on rapid edits
  const prevIcs = driveLastIcsWrite.get(folder.folderId);
  const shouldSyncIcs =
    forceAuxiliary ||
    !prevIcs ||
    prevIcs.locked !== lockedNow ||
    now - prevIcs.at > 15_000;
  if (shouldSyncIcs) {
    try {
      if (lock) {
        await trashDriveFileByName(token, folder.folderId, 'calendario.ics');
      } else {
        await writeDriveTextFile(token, folder.folderId, 'calendario.ics', toIcs(data), 'text/calendar');
      }
      driveLastIcsWrite.set(folder.folderId, { at: now, locked: lockedNow });
    } catch {
      // best effort
    }
  }

  // Daily backup in backups/ subfolder (throttled to avoid unnecessary Drive calls)
  const todayStr = toIsoDate(new Date());
  const prevBackup = driveLastBackupMeta.get(folder.folderId);
  const lockChanged = Boolean(prevBackup && prevBackup.locked !== lockedNow);
  const shouldWriteBackup =
    forceAuxiliary ||
    !prevBackup ||
    prevBackup.day !== todayStr ||
    lockChanged ||
    now - prevBackup.at > 10 * 60_000;

  if (shouldWriteBackup) {
    try {
      const backupFolderId = await ensureDriveFolderPath(
        token,
        folder.folderId,
        BACKUP_DIR,
        driveFolderIdCache
      );
      const todayFile = `organizador-${todayStr}.json`;
      await writeDriveTextFile(token, backupFolderId, todayFile, json, 'application/json');

      const { files: allBackups } = await listDriveBackups(token, folder.folderId);
      for (const old of allBackups.slice(KEEP_BACKUPS)) {
        await trashDriveFile(token, old.id, true).catch(() => {});
      }

      if (lockChanged) {
        for (const old of allBackups.filter((f) => f.name !== todayFile).slice(0, KEEP_BACKUPS)) {
          try {
            const { blob } = await downloadDriveFileBlob(token, old);
            const text = await blob.text();
            const protectedNow = isEnvelope(JSON.parse(text));
            if (protectedNow === lockedNow) continue;
            if (lock) {
              await updateDriveFileContent(
                token,
                old.id,
                await encryptText(lock, text),
                'application/json'
              );
            } else {
              await trashDriveFile(token, old.id, true);
            }
          } catch {
            // skip individual backup errors
          }
        }
      }

      driveLastBackupMeta.set(folder.folderId, { day: todayStr, locked: lockedNow, at: now });
    } catch {
      // backups are best effort
    }
  }

  return lastModified;
}

export function writeOrganizer(
  folder: OrganizerFolder,
  data: OrgData,
  lock: OrgLock | null = null
): Promise<number> {
  return enqueueFolderOp(folder, () =>
    folder.kind === 'local'
      ? writeOrganizerLocalRaw(folder.handle, data, lock)
      : writeOrganizerDriveRaw(folder, data, lock)
  );
}

/** Modification time of organizador.json (to notice edits made elsewhere, e.g. another PC). */
export function organizerLastModified(folder: OrganizerFolder): Promise<number> {
  return enqueueFolderOp(folder, async () => {
    if (folder.kind === 'local') {
      try {
        return (await (await folder.handle.getFileHandle(ORGANIZER_FILE)).getFile()).lastModified;
      } catch {
        return 0;
      }
    }
    try {
      const token = getGoogleDriveAccessToken();
      if (!token) return 0;
      const key = fileCacheKey(folder.folderId, ORGANIZER_FILE);
      const cachedId = driveFileIdCache.get(key);
      if (cachedId) {
        try {
          const meta = await getDriveFileMetadata(token, cachedId);
          if (!meta.trashed && meta.modifiedTime) {
            return Date.parse(meta.modifiedTime) || 0;
          }
          driveFileIdCache.delete(key);
        } catch (err) {
          if (err instanceof DriveAuthError) throw err;
          driveFileIdCache.delete(key);
        }
      }
      const file = await findDriveFileExact(token, folder.folderId, ORGANIZER_FILE);
      return file?.modifiedTime ? Date.parse(file.modifiedTime) || 0 : 0;
    } catch (err) {
      if (err instanceof DriveAuthError) throw err;
      return 0;
    }
  });
}

// ============================================================================
// Attachments (local + Google Drive)
// ============================================================================

const safeName = (n: string) =>
  n.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '').slice(0, 180) || 'arquivo';

/** Copies a file into anexos/<card>/ and returns its path inside the organizer folder. */
export async function saveAttachment(
  folder: OrganizerFolder,
  cardId: string,
  file: File
): Promise<string> {
  const safeCard = safeName(cardId);
  let name = safeName(file.name);
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';

  if (folder.kind === 'local') {
    const anexos = await folder.handle.getDirectoryHandle('anexos', { create: true });
    const cardDir = await anexos.getDirectoryHandle(safeCard, { create: true });
    for (let i = 2; ; i += 1) {
      try {
        await cardDir.getFileHandle(name);
        name = `${base} (${i})${ext}`;
      } catch {
        break;
      }
    }
    const fh = await cardDir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(file);
    await w.close();
    return `anexos/${safeCard}/${name}`;
  }

  const token = requireDriveToken();
  const cardDirId = await ensureDriveFolderPath(
    token,
    folder.folderId,
    `anexos/${safeCard}`,
    driveFolderIdCache
  );
  const existing = await findDriveFilesInFolder(token, cardDirId);
  const existingLower = new Set(existing.map((f) => f.name.toLowerCase()));
  for (let i = 2; existingLower.has(name.toLowerCase()); i += 1) {
    name = `${base} (${i})${ext}`;
  }
  const uploadFileObj =
    name === file.name
      ? file
      : new File([file], name, {
          type: file.type || 'application/octet-stream',
          lastModified: file.lastModified,
        });
  const created = await uploadDriveFile(token, uploadFileObj, cardDirId);
  driveFileIdCache.set(fileCacheKey(cardDirId, name), created.id);
  return `anexos/${safeCard}/${name}`;
}

async function resolveLocalPath(dir: ExtendedFileSystemDirectoryHandle, path: string) {
  const parts = path.split('/').filter(Boolean);
  if (parts.some((p) => p === '..')) throw new Error('Caminho inválido.');
  let cur = dir;
  for (const p of parts.slice(0, -1)) cur = await cur.getDirectoryHandle(p);
  return { parent: cur, name: parts[parts.length - 1] };
}

async function resolveDrivePath(
  token: string,
  rootFolderId: string,
  path: string
): Promise<{ parentId: string; name: string } | null> {
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '..')) {
    throw new Error('Caminho inválido.');
  }
  let curId = rootFolderId;
  for (const segment of parts.slice(0, -1)) {
    const nextId = await findSubfolderInDrive(token, curId, segment);
    if (!nextId) return null;
    curId = nextId;
  }
  return { parentId: curId, name: parts[parts.length - 1] };
}

export async function readAttachment(folder: OrganizerFolder, path: string): Promise<File> {
  if (folder.kind === 'local') {
    const { parent, name } = await resolveLocalPath(folder.handle, path);
    return await (await parent.getFileHandle(name)).getFile();
  }

  const token = requireDriveToken();
  const resolved = await resolveDrivePath(token, folder.folderId, path);
  if (!resolved) throw new Error('Anexo não encontrado no Google Drive.');
  const file = await findDriveFileExact(token, resolved.parentId, resolved.name);
  if (!file) throw new Error('Anexo não encontrado no Google Drive.');
  const { blob, mimeType } = await downloadDriveFileBlob(token, file);
  return new File([blob], file.name, {
    type: mimeType || blob.type || 'application/octet-stream',
    lastModified: file.modifiedTime ? Date.parse(file.modifiedTime) || Date.now() : Date.now(),
  });
}

export async function deleteAttachment(folder: OrganizerFolder, path: string): Promise<void> {
  try {
    if (folder.kind === 'local') {
      const { parent, name } = await resolveLocalPath(folder.handle, path);
      await parent.removeEntry(name);
      return;
    }
    const token = getGoogleDriveAccessToken();
    if (!token) return;
    const resolved = await resolveDrivePath(token, folder.folderId, path);
    if (!resolved) return;
    await trashDriveFileByName(token, resolved.parentId, resolved.name);
  } catch {
    // already gone or unavailable
  }
}
