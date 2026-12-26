import type { ExtendedFileSystemDirectoryHandle } from '../types/files';
import {
  requestHandlePermission,
  resolveDirectoryByPath,
} from './fileSystem';

export const FOLDER_LOCK_FILE_NAME = '.localdrive-folder-lock.json';
const PBKDF2_ITERATIONS = 120_000;

export interface FolderLockRecord {
  folderPath: string;
  saltB64: string;
  hashB64: string;
  iterations: number;
  hint?: string;
  lockedAt: number;
}

export type FolderLockMap = Record<string, FolderLockRecord>;

export function normalizeFolderPath(p: string): string {
  return p.replace(/^\/+|\/+$/g, '').trim();
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function deriveKeyBytes(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBuffer = new Uint8Array(salt).buffer;
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return new Uint8Array(bits);
}

export async function createFolderLockRecord(
  folderPath: string,
  password: string,
  hint?: string
): Promise<FolderLockRecord> {
  const normalized = normalizeFolderPath(folderPath);
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await deriveKeyBytes(password, salt, PBKDF2_ITERATIONS);
  return {
    folderPath: normalized,
    saltB64: bytesToBase64(salt),
    hashB64: bytesToBase64(hash),
    iterations: PBKDF2_ITERATIONS,
    hint: hint?.trim() ? hint.trim().slice(0, 80) : undefined,
    lockedAt: Date.now(),
  };
}

export async function verifyFolderPassword(
  password: string,
  record: FolderLockRecord
): Promise<boolean> {
  try {
    const salt = base64ToBytes(record.saltB64);
    const expected = base64ToBytes(record.hashB64);
    const iterations =
      typeof record.iterations === 'number' && record.iterations >= 10_000
        ? record.iterations
        : PBKDF2_ITERATIONS;
    const derived = await deriveKeyBytes(password, salt, iterations);
    return constantTimeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * Checks whether `targetPath` itself or any ancestor folder is password-protected
 * and NOT yet unlocked in the current session.
 * Returns the outermost blocking FolderLockRecord, or null if accessible.
 */
export function findBlockingLockedAncestor(
  targetPath: string,
  locks: FolderLockMap,
  unlockedPaths: Set<string>
): FolderLockRecord | null {
  const normalized = normalizeFolderPath(targetPath);
  if (!normalized) return null;

  const segments = normalized.split('/').filter(Boolean);
  let cursor = '';
  for (let i = 0; i < segments.length; i++) {
    cursor = cursor ? `${cursor}/${segments[i]}` : segments[i];
    const rec = locks[cursor];
    if (rec && !unlockedPaths.has(cursor)) {
      return rec;
    }
  }
  return null;
}

/**
 * Returns the nearest protected folder ancestor (even if currently unlocked in session)
 * so the UI can offer a quick "Bloquear novamente" button while browsing inside it.
 */
export function findActiveProtectedAncestor(
  currentPath: string,
  locks: FolderLockMap
): FolderLockRecord | null {
  const normalized = normalizeFolderPath(currentPath);
  if (!normalized) return null;

  const segments = normalized.split('/').filter(Boolean);
  for (let i = segments.length; i >= 1; i--) {
    const candidate = segments.slice(0, i).join('/');
    if (locks[candidate]) {
      return locks[candidate];
    }
  }
  return null;
}

export function remapFolderLocksOnRename(
  locks: FolderLockMap,
  oldPath: string,
  newPath: string
): FolderLockMap {
  const normOld = normalizeFolderPath(oldPath);
  const normNew = normalizeFolderPath(newPath);
  if (!normOld || normOld === normNew) return locks;

  let changed = false;
  const next: FolderLockMap = {};
  for (const [key, rec] of Object.entries(locks)) {
    if (key === normOld) {
      next[normNew] = { ...rec, folderPath: normNew };
      changed = true;
    } else if (key.startsWith(`${normOld}/`)) {
      const remapped = `${normNew}${key.slice(normOld.length)}`;
      next[remapped] = { ...rec, folderPath: remapped };
      changed = true;
    } else {
      next[key] = rec;
    }
  }
  return changed ? next : locks;
}

export function removeFolderLocksUnderPath(
  locks: FolderLockMap,
  deletedPath: string
): FolderLockMap {
  const normDel = normalizeFolderPath(deletedPath);
  if (!normDel) return locks;

  let changed = false;
  const next: FolderLockMap = {};
  for (const [key, rec] of Object.entries(locks)) {
    if (key === normDel || key.startsWith(`${normDel}/`)) {
      changed = true;
    } else {
      next[key] = rec;
    }
  }
  return changed ? next : locks;
}

/**
 * Writes the cryptographic lock hash file (.localdrive-folder-lock.json) directly inside the local HD folder
 * so protection persists on disk alongside IndexedDB. Fails silently if read-only/fallback mode.
 */
export async function writeDiskFolderLockMarker(
  rootHandle: ExtendedFileSystemDirectoryHandle | null,
  record: FolderLockRecord
): Promise<boolean> {
  if (!rootHandle) return false;
  try {
    const perm = await requestHandlePermission(rootHandle, 'readwrite');
    if (perm !== 'granted') return false;
    const dirHandle = await resolveDirectoryByPath(rootHandle, record.folderPath);
    const fileHandle = await dirHandle.getFileHandle(FOLDER_LOCK_FILE_NAME, {
      create: true,
    });
    const writable = await fileHandle.createWritable();
    await writable.write(
      JSON.stringify(
        {
          version: 1,
          saltB64: record.saltB64,
          hashB64: record.hashB64,
          iterations: record.iterations,
          hint: record.hint,
          lockedAt: record.lockedAt,
        },
        null,
        2
      )
    );
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function removeDiskFolderLockMarker(
  rootHandle: ExtendedFileSystemDirectoryHandle | null,
  folderPath: string
): Promise<boolean> {
  if (!rootHandle) return false;
  try {
    const perm = await requestHandlePermission(rootHandle, 'readwrite');
    if (perm !== 'granted') return false;
    const dirHandle = await resolveDirectoryByPath(rootHandle, folderPath);
    await dirHandle.removeEntry(FOLDER_LOCK_FILE_NAME);
    return true;
  } catch {
    return false;
  }
}

export async function readDiskFolderLockMarkerFromHandle(
  dirHandle: ExtendedFileSystemDirectoryHandle | null,
  folderPath: string
): Promise<FolderLockRecord | null> {
  if (!dirHandle || !folderPath) return null;
  try {
    const fileHandle = await dirHandle.getFileHandle(FOLDER_LOCK_FILE_NAME);
    const file = await fileHandle.getFile();
    const raw = JSON.parse(await file.text()) as Partial<FolderLockRecord>;
    if (
      typeof raw.saltB64 === 'string' &&
      typeof raw.hashB64 === 'string' &&
      raw.saltB64.length > 0 &&
      raw.hashB64.length > 0
    ) {
      return {
        folderPath: normalizeFolderPath(folderPath),
        saltB64: raw.saltB64,
        hashB64: raw.hashB64,
        iterations:
          typeof raw.iterations === 'number' ? raw.iterations : PBKDF2_ITERATIONS,
        hint: typeof raw.hint === 'string' ? raw.hint : undefined,
        lockedAt: typeof raw.lockedAt === 'number' ? raw.lockedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function readDiskFolderLockMarker(
  rootHandle: ExtendedFileSystemDirectoryHandle | null,
  folderPath: string
): Promise<FolderLockRecord | null> {
  if (!rootHandle || !folderPath) return null;
  try {
    const dirHandle = await resolveDirectoryByPath(rootHandle, folderPath);
    return await readDiskFolderLockMarkerFromHandle(dirHandle, folderPath);
  } catch {
    return null;
  }
}
