/**
 * Where the Organizador lives: one folder chosen by the user, used only for
 * this. Inside it:
 *   organizador.json        all columns, cards, labels and dates
 *   calendario.ics          the dated cards, for Google Agenda / Outlook
 *   backups/organizador-AAAA-MM-DD.json   one copy per day (last 14)
 */
import type { ExtendedFileSystemDirectoryHandle } from '../types/files';
import { ORGANIZER_FILE, parseOrganizerData, toIcs, toIsoDate, type OrgData } from '../utils/organizer';
import { decryptEnvelope, encryptText, isEnvelope, OrganizerLockedError, type OrgLock } from '../utils/organizerCrypto';

const DB_NAME = 'ld-organizer';
const DB_VERSION = 2;
const STORE = 'handles';
const SNAPSHOT_STORE = 'snapshots';
const KEY = 'folder';
const BACKUP_DIR = 'backups';
const KEEP_BACKUPS = 14;

const dirQueues = new WeakMap<ExtendedFileSystemDirectoryHandle, Promise<unknown>>();

function enqueueDirOp<T>(dir: ExtendedFileSystemDirectoryHandle, fn: () => Promise<T>): Promise<T> {
  const prev = dirQueues.get(dir) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  dirQueues.set(dir, next);
  return next;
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

export async function loadOrganizerFolder(): Promise<ExtendedFileSystemDirectoryHandle | null> {
  const db = await openDb();
  if (!db) return null;
  return await new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve((req.result as ExtendedFileSystemDirectoryHandle) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveOrganizerFolder(handle: ExtendedFileSystemDirectoryHandle | null): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      if (handle) tx.objectStore(STORE).put(handle, KEY);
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
  folderName: string,
  data: OrgData,
  lock: OrgLock | null = null
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const plain = JSON.stringify(data);
    const payload = lock ? await encryptText(lock, plain) : plain;
    const record: StoredSnapshot = {
      folderName,
      updatedAt: data.updatedAt,
      savedAt: Date.now(),
      locked: Boolean(lock),
      payload,
    };
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).put(record, folderName);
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
  folderName: string,
  secret?: OrgLock | string | null
): Promise<{ data: OrgData; updatedAt: number; savedAt: number } | null> {
  const db = await openDb();
  if (!db) return null;
  const record = await new Promise<StoredSnapshot | null>((resolve) => {
    try {
      const req = db.transaction(SNAPSHOT_STORE, 'readonly').objectStore(SNAPSHOT_STORE).get(folderName);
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

export async function clearOrganizerSnapshot(folderName: string, maxUpdatedAt?: number): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
      const store = tx.objectStore(SNAPSHOT_STORE);
      if (maxUpdatedAt === undefined) {
        store.delete(folderName);
      } else {
        const req = store.get(folderName);
        req.onsuccess = () => {
          const existing = req.result as StoredSnapshot | undefined;
          if (!existing || existing.updatedAt <= maxUpdatedAt) {
            store.delete(folderName);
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

/** Opens the folder picker (its own remembered location, separate from the main HD). */
export async function pickOrganizerFolder(): Promise<ExtendedFileSystemDirectoryHandle> {
  const picker = (window as unknown as { showDirectoryPicker: (o: object) => Promise<ExtendedFileSystemDirectoryHandle> }).showDirectoryPicker;
  return await picker({ id: 'localdrive-organizer', mode: 'readwrite', startIn: 'documents' });
}

export async function folderPermission(handle: ExtendedFileSystemDirectoryHandle, request = false): Promise<PermissionState> {
  const h = handle as unknown as {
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

/** True when organizador.json is password-protected. */
export async function organizerIsLocked(dir: ExtendedFileSystemDirectoryHandle): Promise<boolean> {
  try {
    const main = await readText(dir, ORGANIZER_FILE);
    return Boolean(main) && isEnvelope(JSON.parse(main!.text));
  } catch {
    return false;
  }
}

async function readText(dir: ExtendedFileSystemDirectoryHandle, name: string): Promise<{ text: string; lastModified: number } | null> {
  try {
    const file = await (await dir.getFileHandle(name)).getFile();
    return { text: await file.text(), lastModified: file.lastModified };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') return null;
    throw err;
  }
}

async function writeText(dir: ExtendedFileSystemDirectoryHandle, name: string, text: string): Promise<number> {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
  return (await fh.getFile()).lastModified;
}

/** Reads the organizer; creates it the first time; falls back to the newest backup if the file is damaged. */
async function readOrganizerRaw(dir: ExtendedFileSystemDirectoryHandle, secret?: OrgLock | string | null): Promise<OrganizerReadResult> {
  const main = await readText(dir, ORGANIZER_FILE);
  if (!main) {
    const data = parseOrganizerData(null);
    const lastModified = await writeOrganizerRaw(dir, data);
    return { data, lastModified, created: true, restoredFromBackup: null, lock: null };
  }
  try {
    const { data, lock } = await decode(main.text, secret);
    return { data, lastModified: main.lastModified, created: false, restoredFromBackup: null, lock };
  } catch (err) {
    if (err instanceof Error && (err.name === 'OrganizerLockedError' || err.name === 'WrongPasswordError')) throw err;
    // Damaged file (edited by hand, disk error): use the newest backup, keep the damaged copy.
    const backups = await listBackups(dir);
    for (const name of backups) {
      try {
        const bdir = await dir.getDirectoryHandle(BACKUP_DIR);
        const b = await readText(bdir, name);
        if (!b) continue;
        const { data, lock } = await decode(b.text, secret);
        await writeText(dir, `organizador.danificado-${Date.now()}.json`, main.text);
        const lastModified = await writeOrganizerRaw(dir, data, lock);
        return { data, lastModified, created: false, restoredFromBackup: name, lock };
      } catch {
        // try an older one
      }
    }
    throw new Error('O arquivo organizador.json está danificado e não há cópia de segurança válida.');
  }
}

export function readOrganizer(dir: ExtendedFileSystemDirectoryHandle, secret?: OrgLock | string | null): Promise<OrganizerReadResult> {
  return enqueueDirOp(dir, () => readOrganizerRaw(dir, secret));
}

async function listBackups(dir: ExtendedFileSystemDirectoryHandle): Promise<string[]> {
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

/** Saves everything; once a day also keeps a dated backup. Returns the new modification time. */
async function writeOrganizerRaw(dir: ExtendedFileSystemDirectoryHandle, data: OrgData, lock: OrgLock | null = null): Promise<number> {
  const plain = JSON.stringify(data, null, 2);
  const json = lock ? await encryptText(lock, plain) : plain;
  const lastModified = await writeText(dir, ORGANIZER_FILE, json);
  // A protected organizer keeps no readable calendar next to it.
  if (lock) await dir.removeEntry('calendario.ics').catch(() => {});
  else await writeText(dir, 'calendario.ics', toIcs(data)).catch(() => 0);
  try {
    const bdir = await dir.getDirectoryHandle(BACKUP_DIR, { create: true });
    const today = `organizador-${toIsoDate(new Date())}.json`;
    await writeText(bdir, today, json);
    const all = await listBackups(dir);
    for (const old of all.slice(KEEP_BACKUPS)) await bdir.removeEntry(old).catch(() => {});
    // Turning the password on (or off) rewrites the older copies too, so none stays readable.
    await reencodeBackups(bdir, all.filter((n) => n !== today).slice(0, KEEP_BACKUPS), lock);
  } catch {
    // backups are best effort
  }
  return lastModified;
}

export function writeOrganizer(dir: ExtendedFileSystemDirectoryHandle, data: OrgData, lock: OrgLock | null = null): Promise<number> {
  return enqueueDirOp(dir, () => writeOrganizerRaw(dir, data, lock));
}

/** Modification time of organizador.json (to notice edits made elsewhere, e.g. another PC). */
export function organizerLastModified(dir: ExtendedFileSystemDirectoryHandle): Promise<number> {
  return enqueueDirOp(dir, async () => {
    try {
      return (await (await dir.getFileHandle(ORGANIZER_FILE)).getFile()).lastModified;
    } catch {
      return 0;
    }
  });
}

// ---------------------------------------------------------------- attachments
const safeName = (n: string) => n.replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '').slice(0, 180) || 'arquivo';

/** Copies a file into anexos/<card>/ and returns its path inside the organizer folder. */
export async function saveAttachment(dir: ExtendedFileSystemDirectoryHandle, cardId: string, file: File): Promise<string> {
  const anexos = await dir.getDirectoryHandle('anexos', { create: true });
  const cardDir = await anexos.getDirectoryHandle(safeName(cardId), { create: true });
  let name = safeName(file.name);
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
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
  return `anexos/${safeName(cardId)}/${name}`;
}

async function resolvePath(dir: ExtendedFileSystemDirectoryHandle, path: string) {
  const parts = path.split('/').filter(Boolean);
  if (parts.some((p) => p === '..')) throw new Error('Caminho inválido.');
  let cur = dir;
  for (const p of parts.slice(0, -1)) cur = await cur.getDirectoryHandle(p);
  return { parent: cur, name: parts[parts.length - 1] };
}

export async function readAttachment(dir: ExtendedFileSystemDirectoryHandle, path: string): Promise<File> {
  const { parent, name } = await resolvePath(dir, path);
  return await (await parent.getFileHandle(name)).getFile();
}

export async function deleteAttachment(dir: ExtendedFileSystemDirectoryHandle, path: string): Promise<void> {
  try {
    const { parent, name } = await resolvePath(dir, path);
    await parent.removeEntry(name);
  } catch {
    // already gone
  }
}

/** Re-saves old backups in the current form (protected or not) when it changed. */
async function reencodeBackups(bdir: FileSystemDirectoryHandle, names: string[], lock: OrgLock | null) {
  for (const name of names) {
    try {
      const fh = await bdir.getFileHandle(name);
      const text = await (await fh.getFile()).text();
      const protectedNow = isEnvelope(JSON.parse(text));
      if (protectedNow === Boolean(lock)) continue;
      if (lock) await writeText(bdir as unknown as ExtendedFileSystemDirectoryHandle, name, await encryptText(lock, text));
      else await bdir.removeEntry(name); // can't decrypt without the old key; drop protected leftovers
    } catch {
      // skip
    }
  }
}
