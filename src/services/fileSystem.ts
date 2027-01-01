import type { Paragraph } from 'docx';
import type JSZip from 'jszip';
import type * as XLSXTypes from 'xlsx';
import type {
  ExtendedFileSystemDirectoryHandle,
  ExtendedFileSystemFileHandle,
  FallbackTree,
  LocalEntry,
  NewFileType,
  TrashItemMeta,
} from '../types/files';
import {
  decodeBytesWithEncoding,
  findSafeUtf8SliceEnd,
  type SupportedTextEncoding,
} from '../utils/encoding';
import {
  classifyFile,
  getExtension,
  guessMimeType,
  validateEntryName,
} from '../utils/fileHelpers';
import { detectFileSignature } from '../utils/magicBytes';
import {
  createTransferProgressTracker,
  DirectoryNameReservation,
  IncompleteTransferError,
  runAdaptiveTransferPool,
  runConcurrentPool,
  TransferPauseController,
  verifyTransferredFileIntegrity,
  writeBlobFast,
} from './transferEngine';

export const TRASH_DIR_NAME = '.localdrive_trash';
const TRASH_META_FILENAME = '.ld_meta.json';

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos';
  }) => Promise<ExtendedFileSystemDirectoryHandle>;
}

export class FileSystemWriteError extends Error {
  readonly code: 'permission-denied' | 'fallback-mode' | 'locked-or-io';
  constructor(
    message: string,
    code: 'permission-denied' | 'fallback-mode' | 'locked-or-io'
  ) {
    super(message);
    this.name = 'FileSystemWriteError';
    this.code = code;
  }
}

export interface FileTransferProgress {
  bytesTransferred: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds?: number | null;
  completedItems: number;
  totalItems: number;
  currentItemName: string;
}

async function streamBlobToWritable(
  source: Blob,
  writable: FileSystemWritableFileStream,
  onBytesDelta?: (delta: number) => void,
  signal?: AbortSignal
): Promise<void> {
  await writeBlobFast(source, writable, onBytesDelta, signal);
}

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === 'function'
  );
}

export async function pickLocalDirectory(): Promise<{
  handle: ExtendedFileSystemDirectoryHandle;
  permission: PermissionState;
}> {
  const win = window as WindowWithDirectoryPicker;
  if (!win.showDirectoryPicker) {
    throw new Error('FILE_SYSTEM_API_UNSUPPORTED');
  }

  const handle = await win.showDirectoryPicker({
    id: 'localdrive-studio-root',
    mode: 'readwrite',
    startIn: 'documents',
  });

  const permission = await checkHandlePermission(handle, 'readwrite');
  return { handle, permission };
}

export async function checkHandlePermission(
  handle: ExtendedFileSystemDirectoryHandle | ExtendedFileSystemFileHandle,
  mode: 'read' | 'readwrite' = 'readwrite'
): Promise<PermissionState> {
  try {
    if (typeof handle.queryPermission === 'function') {
      return await handle.queryPermission({ mode });
    }
    return 'granted';
  } catch {
    return 'prompt';
  }
}

export async function requestHandlePermission(
  handle: ExtendedFileSystemDirectoryHandle | ExtendedFileSystemFileHandle,
  mode: 'read' | 'readwrite' = 'readwrite'
): Promise<PermissionState> {
  try {
    if (typeof handle.queryPermission === 'function') {
      const current = await handle.queryPermission({ mode });
      if (current === 'granted') return 'granted';
    }
    if (typeof handle.requestPermission === 'function') {
      return await handle.requestPermission({ mode });
    }
    return 'granted';
  } catch {
    return 'denied';
  }
}

// Per-root in-memory cache of resolved subdirectory handles to avoid repeating N segment IPC calls
const dirHandleCacheByRoot = new WeakMap<
  ExtendedFileSystemDirectoryHandle,
  Map<string, ExtendedFileSystemDirectoryHandle>
>();

// Per-root LRU cache of directory entry snapshots for instant Back/Forward/Tab navigation
const DIR_LISTING_CACHE_MAX = 40;
const DIR_LISTING_CACHE_TTL_MS = 15_000;

interface CachedDirListing {
  entries: LocalEntry[];
  cachedAt: number;
}

const dirListingCacheByRoot = new WeakMap<
  ExtendedFileSystemDirectoryHandle,
  Map<string, CachedDirListing>
>();

function normalizeCachePath(relativePath: string): string {
  return relativePath.replace(/^\/+|\/+$/g, '');
}

export function getCachedDirectoryEntries(
  rootHandle: ExtendedFileSystemDirectoryHandle | null | undefined,
  relativePath: string,
  maxAgeMs = DIR_LISTING_CACHE_TTL_MS
): LocalEntry[] | null {
  if (!rootHandle) return null;
  const rootMap = dirListingCacheByRoot.get(rootHandle);
  if (!rootMap) return null;
  const key = normalizeCachePath(relativePath);
  const hit = rootMap.get(key);
  if (!hit) return null;
  if (Date.now() - hit.cachedAt > maxAgeMs) {
    rootMap.delete(key);
    return null;
  }
  // Refresh LRU order
  rootMap.delete(key);
  rootMap.set(key, hit);
  return hit.entries;
}

export function setCachedDirectoryEntries(
  rootHandle: ExtendedFileSystemDirectoryHandle | null | undefined,
  relativePath: string,
  entries: LocalEntry[]
): void {
  if (!rootHandle) return;
  let rootMap = dirListingCacheByRoot.get(rootHandle);
  if (!rootMap) {
    rootMap = new Map<string, CachedDirListing>();
    dirListingCacheByRoot.set(rootHandle, rootMap);
  }
  const key = normalizeCachePath(relativePath);
  rootMap.delete(key);
  rootMap.set(key, { entries, cachedAt: Date.now() });
  while (rootMap.size > DIR_LISTING_CACHE_MAX) {
    const oldestKey = rootMap.keys().next().value;
    if (oldestKey === undefined) break;
    rootMap.delete(oldestKey);
  }
}

export function invalidateDirectoryCache(
  rootHandle: ExtendedFileSystemDirectoryHandle | null | undefined,
  relativePath?: string | null
): void {
  if (!rootHandle) return;
  const listingMap = dirListingCacheByRoot.get(rootHandle);
  const handleMap = dirHandleCacheByRoot.get(rootHandle);
  if (relativePath === undefined || relativePath === null || relativePath === '*') {
    listingMap?.clear();
    handleMap?.clear();
    return;
  }
  const key = normalizeCachePath(relativePath);
  listingMap?.delete(key);
  if (handleMap) {
    for (const cachedPath of Array.from(handleMap.keys())) {
      if (cachedPath === key || cachedPath.startsWith(`${key}/`)) {
        handleMap.delete(cachedPath);
      }
    }
  }
}

/**
 * Incrementally patches a global `indexedEntries` array for a single directory
 * in O(N) memory time without re-scanning the entire drive.
 * - Replaces all direct children of `dirPath` with `freshDirEntries`.
 * - Prunes descendants of any subfolder that was removed from `dirPath`.
 */
export function patchIndexedEntriesForDirectory(
  prevIndexed: readonly LocalEntry[],
  dirPath: string,
  freshDirEntries: readonly LocalEntry[]
): LocalEntry[] {
  const normDir = normalizeCachePath(dirPath);
  // Unchanged folder: same array, so that nothing built over the index runs again.
  const fresh = new Map(freshDirEntries.map((entry) => [entry.path, entry]));
  let matching = 0;
  let changed = false;
  for (const entry of prevIndexed) {
    if (normalizeCachePath(entry.parentPath) !== normDir) continue;
    const now = fresh.get(entry.path);
    // A folder's date changes with its contents and is not read everywhere.
    if (!now || now.kind !== entry.kind || now.size !== entry.size || (now.kind === 'file' && now.lastModified !== entry.lastModified)) {
      changed = true;
      break;
    }
    matching += 1;
  }
  if (!changed && matching === fresh.size) return prevIndexed as LocalEntry[];

  const freshSubdirPaths = new Set<string>();
  for (const entry of freshDirEntries) {
    if (entry.kind === 'directory') {
      freshSubdirPaths.add(entry.path);
    }
  }

  // Detect any subdirectories that used to exist directly inside `normDir` and were removed
  const removedSubdirPrefixes: string[] = [];
  for (const entry of prevIndexed) {
    if (
      entry.kind === 'directory' &&
      normalizeCachePath(entry.parentPath) === normDir &&
      !freshSubdirPaths.has(entry.path)
    ) {
      removedSubdirPrefixes.push(`${entry.path}/`);
    }
  }

  const kept: LocalEntry[] = [];
  for (const entry of prevIndexed) {
    // Drop previous direct children of `normDir` (replaced by `freshDirEntries`)
    if (normalizeCachePath(entry.parentPath) === normDir) continue;
    // Drop descendants of removed subdirectories
    if (
      removedSubdirPrefixes.length > 0 &&
      removedSubdirPrefixes.some((prefix) => entry.path.startsWith(prefix))
    ) {
      continue;
    }
    kept.push(entry);
  }

  return [...kept, ...freshDirEntries];
}

const inFlightPrefetchesByRoot = new WeakMap<
  ExtendedFileSystemDirectoryHandle,
  Set<string>
>();

/**
 * Silently pre-warms the LRU directory cache on folder hover (deduplicated per root+path).
 * Never throws and aborts immediately if the directory is already cached.
 */
export async function prefetchDirectoryEntries(
  rootHandle: ExtendedFileSystemDirectoryHandle | null | undefined,
  relativePath: string,
  dirHandleOverride?: ExtendedFileSystemDirectoryHandle | null
): Promise<boolean> {
  if (!rootHandle) return false;
  const key = normalizeCachePath(relativePath);
  if (getCachedDirectoryEntries(rootHandle, key)) return false;

  let activeSet = inFlightPrefetchesByRoot.get(rootHandle);
  if (!activeSet) {
    activeSet = new Set<string>();
    inFlightPrefetchesByRoot.set(rootHandle, activeSet);
  }
  if (activeSet.has(key)) return false;
  activeSet.add(key);

  try {
    const dirHandle =
      dirHandleOverride ?? (await resolveDirectoryByPath(rootHandle, key));
    const list = await listDirectoryEntries(dirHandle, key, {
      skipMagicSniff: true,
    });
    setCachedDirectoryEntries(rootHandle, key, list);
    return true;
  } catch {
    return false;
  } finally {
    activeSet.delete(key);
  }
}

export async function resolveDirectoryByPath(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  relativePath: string
): Promise<ExtendedFileSystemDirectoryHandle> {
  const normalized = normalizeCachePath(relativePath);
  if (!normalized) return rootHandle;

  let handleMap = dirHandleCacheByRoot.get(rootHandle);
  const cached = handleMap?.get(normalized);
  if (cached) {
    return cached;
  }

  const segments = normalized.split('/').filter(Boolean);
  let current = rootHandle;
  let built = '';
  for (const segment of segments) {
    built = built ? `${built}/${segment}` : segment;
    const hit = handleMap?.get(built);
    if (hit) {
      current = hit;
      continue;
    }
    try {
      current = await current.getDirectoryHandle(segment);
    } catch (err) {
      // Cached ancestor handle may have gone stale after rename/move — clear cache and retry cleanly from root
      if (handleMap && handleMap.size > 0) {
        handleMap.clear();
        let fresh = rootHandle;
        let freshBuilt = '';
        for (const seg of segments) {
          freshBuilt = freshBuilt ? `${freshBuilt}/${seg}` : seg;
          fresh = await fresh.getDirectoryHandle(seg);
          handleMap.set(freshBuilt, fresh);
        }
        return fresh;
      }
      throw err;
    }
    if (!handleMap) {
      handleMap = new Map<string, ExtendedFileSystemDirectoryHandle>();
      dirHandleCacheByRoot.set(rootHandle, handleMap);
    }
    handleMap.set(built, current);
  }
  return current;
}

export async function resolveFileByPath(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  relativePath: string
): Promise<LocalEntry | null> {
  try {
    const segments = relativePath.split('/').filter(Boolean);
    if (segments.length === 0) return null;
    const fileName = segments.pop()!;
    const parentPath = segments.join('/');
    const parentHandle = await resolveDirectoryByPath(rootHandle, parentPath);
    const fileHandle = await parentHandle.getFileHandle(fileName);
    return await buildEntryFromHandle(fileHandle, parentPath);
  } catch {
    return null;
  }
}

/**
 * Files nobody should see in the list: system files, and temporary files that
 * the browser engine (".crswap", written while saving) or office suites ("~$x",
 * ".~lock.x#") create next to the document being edited.
 */
export function isIgnoredSystemEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    IGNORED_SYSTEM_ENTRIES.has(lower) ||
    lower.endsWith('.crswap') ||
    lower.startsWith('~$') ||
    lower.startsWith('.~lock.') ||
    lower.startsWith('.ld-replace-') ||
    lower.startsWith('.ld-xfer-')
  );
}

const IGNORED_SYSTEM_ENTRIES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  '$recycle.bin',
  'system volume information',
  'pagefile.sys',
  'hiberfil.sys',
  'swapfile.sys',
  'dumpstack.log.tmp',
  'config.msi',
  'recovery',
  '$winreagent',
  '$getcurrent',
  '$windows.~bt',
  'msocache',
  'bootmgr',
  'bootnxt',
  TRASH_DIR_NAME,
  '.localdrive-folder-lock.json',
]);

const IGNORED_RECURSIVE_DIRS = new Set([
  '.git',
  'node_modules',
  '.next',
  '.cache',
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'appdata',
  'perflogs',
  '$recycle.bin',
  'system volume information',
  'recovery',
  '$winreagent',
  'config.msi',
  TRASH_DIR_NAME,
]);

function readFileWithTimeout(
  handle: ExtendedFileSystemFileHandle,
  timeoutMs = 2000
): Promise<File> {
  return new Promise<File>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timeout reading file metadata'));
      }
    }, timeoutMs);

    handle
      .getFile()
      .then((file) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(file);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
  });
}

function buildPreliminaryEntryFromHandle(
  handle: ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle,
  parentPath: string
): LocalEntry {
  const path = parentPath ? `${parentPath}/${handle.name}` : handle.name;
  const { category, editorKind } = classifyFile(handle.name, handle.kind);

  if (handle.kind === 'directory') {
    return {
      path,
      parentPath,
      name: handle.name,
      kind: 'directory',
      extension: '',
      category: 'folder',
      editorKind: 'unsupported',
      size: 0,
      lastModified: 0,
      mimeType: '',
      handle,
    };
  }

  return {
    path,
    parentPath,
    name: handle.name,
    kind: 'file',
    extension: getExtension(handle.name),
    category,
    editorKind,
    size: 0,
    lastModified: 0,
    mimeType: guessMimeType(handle.name),
    handle,
  };
}

async function buildEntryFromHandle(
  handle: ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  options?: {
    skipMagicSniff?: boolean;
    timeoutMs?: number;
    /** Size and date already read by the system: the file is not opened. */
    known?: { size: number; lastModified: number };
  }
): Promise<LocalEntry> {
  const path = parentPath ? `${parentPath}/${handle.name}` : handle.name;
  const { category, editorKind } = classifyFile(handle.name, handle.kind);

  if (handle.kind === 'directory') {
    return {
      path,
      parentPath,
      name: handle.name,
      kind: 'directory',
      extension: '',
      category: 'folder',
      editorKind: 'unsupported',
      size: 0,
      lastModified: 0,
      mimeType: '',
      handle,
    };
  }

  let size = 0;
  let lastModified = 0;
  let extension = getExtension(handle.name);
  let resolvedCategory = category;
  let resolvedEditorKind = editorKind;
  let mimeType = guessMimeType(handle.name);
  if (options?.known) {
    ({ size, lastModified } = options.known);
  } else try {
    const file = await readFileWithTimeout(handle, options?.timeoutMs ?? 800);
    size = file.size;
    lastModified = file.lastModified;
    if (file.type) {
      mimeType = file.type;
    }
    // Only sniff magic bytes (first 512B) when a file has NO extension at all.
    // Opening files with arbitrary/unknown extensions (e.g. .pak, .sav, .r01, .rom, .bin)
    // during folder listing triggers OS disk opens & Windows Defender scans that freeze UI.
    if (!options?.skipMagicSniff && size > 0 && !extension) {
      try {
        const headSlice = await file.slice(0, Math.min(size, 512)).arrayBuffer();
        const sig = detectFileSignature(new Uint8Array(headSlice));
        if (sig) {
          extension = sig.extension;
          resolvedCategory = sig.category;
          resolvedEditorKind = sig.editorKind;
          if (!file.type) mimeType = sig.mimeType;
        }
      } catch {
        // Best-effort signature sniff
      }
    }
  } catch {
    // Keep defaults if file metadata is locked by OS or times out
  }

  return {
    path,
    parentPath,
    name: handle.name,
    kind: 'file',
    extension,
    category: resolvedCategory,
    editorKind: resolvedEditorKind,
    size,
    lastModified,
    mimeType,
    handle,
  };
}

export interface ListDirectoryOptions {
  /** Abort listing early when the user navigates to another folder. */
  signal?: AbortSignal;
  /** Skip magic-byte sniffing even for extensionless files (used by background watchers). */
  skipMagicSniff?: boolean;
  /**
   * Optional progressive callback for large folders (> 60 files): immediately fires with
   * folders + instant file stubs (name/icon/category/handle) before `getFile()` metadata completes,
   * and optionally emits intermediate hydrated snapshots so the UI stays instant & responsive.
   */
  onPreliminaryEntries?: (entries: LocalEntry[]) => void;
  /**
   * Size and date of the folder's files read in a single call (installed app).
   * Files not found there are read one by one as usual.
   */
  nativeMetadata?: Promise<NativeFileMetadata | null>;
}

export type NativeFileMetadata = Map<string, { size: number; lastModified: number; createdAt?: number }>;

const PROGRESSIVE_LIST_THRESHOLD = 60;
const LIST_METADATA_CONCURRENCY = 24;

export async function listDirectoryEntries(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  currentPath: string,
  options?: ListDirectoryOptions
): Promise<LocalEntry[]> {
  const signal = options?.signal;
  const folders: LocalEntry[] = [];
  const fileHandles: ExtendedFileSystemFileHandle[] = [];

  for await (const rawHandle of dirHandle.values()) {
    if (signal?.aborted) {
      return [];
    }
    const handle = rawHandle as
      | ExtendedFileSystemFileHandle
      | ExtendedFileSystemDirectoryHandle;
    const lowerName = handle.name.toLowerCase();
    if (isIgnoredSystemEntry(lowerName)) {
      continue;
    }
    if (handle.kind === 'directory') {
      folders.push(buildPreliminaryEntryFromHandle(handle, currentPath));
    } else {
      fileHandles.push(handle as ExtendedFileSystemFileHandle);
    }
  }

  if (signal?.aborted) {
    return [];
  }

  // Folders only have a date in the installed app, from the same native call.
  const withFolderDates = (meta: NativeFileMetadata | null | undefined) => {
    folders.forEach((folder, i) => {
      const known = meta?.get(folder.name);
      if (known) folders[i] = { ...folder, lastModified: known.lastModified, createdAt: known.createdAt };
    });
  };

  if (fileHandles.length === 0) {
    withFolderDates(await options?.nativeMetadata?.catch(() => null));
    return folders;
  }

  // Fast path for large folders: immediately expose all folders + file names/icons while metadata loads
  const useProgressive =
    Boolean(options?.onPreliminaryEntries) &&
    fileHandles.length > PROGRESSIVE_LIST_THRESHOLD;

  const hydratedFiles = fileHandles.map((fh) =>
    buildPreliminaryEntryFromHandle(fh, currentPath)
  );
  if (useProgressive) {
    options!.onPreliminaryEntries!([...folders, ...hydratedFiles]);
  }

  // Files already described by the single native call skip `getFile()`.
  const metadata = options?.nativeMetadata
    ? await options.nativeMetadata.catch(() => null)
    : null;
  if (signal?.aborted) {
    return [];
  }
  withFolderDates(metadata);
  const pending: number[] = [];
  hydratedFiles.forEach((entry, index) => {
    const known = metadata?.get(entry.name);
    // Extensionless files still need their first bytes to be identified.
    if (known && entry.extension) {
      hydratedFiles[index] = { ...entry, size: known.size, lastModified: known.lastModified, createdAt: known.createdAt };
    } else {
      pending.push(index);
    }
  });

  let completedSinceEmit = 0;
  const emitBatchSize = Math.max(80, Math.floor(pending.length / 4));
  await runConcurrentPool(
    pending,
    LIST_METADATA_CONCURRENCY,
    async (index, position) => {
      if (signal?.aborted) return;
      hydratedFiles[index] = await buildEntryFromHandle(fileHandles[index], currentPath, {
        skipMagicSniff: options?.skipMagicSniff,
        timeoutMs: 800,
      });
      completedSinceEmit += 1;
      if (
        useProgressive &&
        !signal?.aborted &&
        completedSinceEmit >= emitBatchSize &&
        position < pending.length - 1
      ) {
        completedSinceEmit = 0;
        options!.onPreliminaryEntries!([...folders, ...hydratedFiles]);
      }
    },
    signal
  );

  if (signal?.aborted) {
    return [];
  }
  return [...folders, ...hydratedFiles];
}

/**
 * Names of the loose files of a folder, plus size and date of those not in
 * `skip`. Cheap enough to repeat every few seconds on a watched folder.
 */
export async function listNewFiles(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  dirPath: string,
  skip: ReadonlySet<string>
): Promise<{ names: string[]; fresh: LocalEntry[] }> {
  const names: string[] = [];
  const fresh: LocalEntry[] = [];
  for await (const handle of dirHandle.values()) {
    if (handle.kind !== 'file' || isIgnoredSystemEntry(handle.name.toLowerCase())) continue;
    names.push(handle.name);
    if (!skip.has(handle.name)) {
      fresh.push(await buildEntryFromHandle(handle as ExtendedFileSystemFileHandle, dirPath, { timeoutMs: 5000 }));
    }
  }
  return { names, fresh };
}

export interface IndexOptions {
  maxDepth?: number;
  maxEntries?: number;
  /** Installed app: size and date of every file of a folder in one call. */
  metadataFor?: (dirPath: string) => Promise<NativeFileMetadata | null>;
  /** Lets a newer index make this one give up. */
  shouldStop?: () => boolean;
}

/**
 * Index of the connected folder, used by the search. Goes level by level, so
 * that a disk larger than the limit keeps what is closest to the root.
 */
export async function indexDirectoryRecursive(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  { maxDepth = 12, maxEntries = 50_000, metadataFor, shouldStop }: IndexOptions = {}
): Promise<LocalEntry[]> {
  const collected: LocalEntry[] = [];
  type Folder = { handle: ExtendedFileSystemDirectoryHandle; path: string };
  let level: Folder[] = [{ handle: rootHandle, path: '' }];

  for (let depth = 0; depth <= maxDepth && level.length > 0; depth += 1) {
    const next: Folder[] = [];
    const files: Array<{ handle: ExtendedFileSystemFileHandle; parentPath: string }> = [];

    await runConcurrentPool(level, 8, async (folder) => {
      if (collected.length >= maxEntries || shouldStop?.()) return;
      try {
        for await (const rawHandle of folder.handle.values()) {
          const handle = rawHandle as ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle;
          const lowerName = handle.name.toLowerCase();
          if (isIgnoredSystemEntry(lowerName)) continue;
          if (handle.kind !== 'directory') {
            files.push({ handle: handle as ExtendedFileSystemFileHandle, parentPath: folder.path });
            if (files.length >= maxEntries) break;
            continue;
          }
          if (IGNORED_RECURSIVE_DIRS.has(lowerName) || collected.length >= maxEntries) continue;
          const dirPath = folder.path ? `${folder.path}/${handle.name}` : handle.name;
          collected.push(await buildEntryFromHandle(handle, folder.path));
          next.push({ handle: handle as ExtendedFileSystemDirectoryHandle, path: dirPath });
        }
      } catch {
        // Skip unreadable subdirectories gracefully
      }
    });

    const wanted = files.slice(0, Math.max(0, maxEntries - collected.length));
    const metadata = new Map<string, Promise<NativeFileMetadata | null>>();
    const results = await runConcurrentPool(wanted, 20, async ({ handle, parentPath }) => {
      if (shouldStop?.()) throw new DOMException('Índice substituído.', 'AbortError');
      let folder = metadata.get(parentPath);
      if (!folder) {
        folder = metadataFor ? metadataFor(parentPath).catch(() => null) : Promise.resolve(null);
        metadata.set(parentPath, folder);
      }
      return buildEntryFromHandle(handle, parentPath, {
        skipMagicSniff: true,
        timeoutMs: 600,
        known: (await folder)?.get(handle.name),
      });
    });
    for (const res of results) {
      if (res.status === 'fulfilled') collected.push(res.value);
    }
    level = collected.length >= maxEntries || shouldStop?.() ? [] : next;
  }

  return collected;
}

export function buildFallbackTreeFromFiles(fileList: FileList): FallbackTree {
  const files = Array.from(fileList);
  const directories = new Map<string, LocalEntry[]>();
  const dirSet = new Set<string>(['']);
  const allEntries: LocalEntry[] = [];

  let rootName = 'Pasta Local';
  if (files.length > 0) {
    const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (firstRel && firstRel.includes('/')) {
      rootName = firstRel.split('/')[0];
    } else if (files.length === 1) {
      rootName = 'Arquivos Selecionados';
    }
  }

  const ensureDir = (dirPath: string) => {
    if (!directories.has(dirPath)) {
      directories.set(dirPath, []);
    }
  };
  ensureDir('');

  const registerFolderPath = (folderPath: string) => {
    if (!folderPath || dirSet.has(folderPath)) return;
    const segments = folderPath.split('/');
    let running = '';
    for (const segment of segments) {
      const parentPath = running;
      running = running ? `${running}/${segment}` : segment;
      if (!dirSet.has(running)) {
        dirSet.add(running);
        ensureDir(parentPath);
        ensureDir(running);
        const dirEntry: LocalEntry = {
          path: running,
          parentPath,
          name: segment,
          kind: 'directory',
          extension: '',
          category: 'folder',
          editorKind: 'unsupported',
          size: 0,
          lastModified: 0,
          mimeType: '',
        };
        directories.get(parentPath)!.push(dirEntry);
        allEntries.push(dirEntry);
      }
    }
  };

  for (const file of files) {
    if (file.name === '.DS_Store' || file.name === 'Thumbs.db') continue;
    const relRaw = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    let normalizedPath = file.name;
    if (relRaw && relRaw.includes('/')) {
      // Strip the selected root directory segment
      const parts = relRaw.split('/').filter(Boolean);
      parts.shift();
      normalizedPath = parts.join('/');
    }
    if (!normalizedPath) continue;

    const parts = normalizedPath.split('/');
    const fileName = parts.pop()!;
    const parentPath = parts.join('/');

    if (parentPath) {
      registerFolderPath(parentPath);
    }

    const { category, editorKind } = classifyFile(fileName, 'file');
    const entry: LocalEntry = {
      path: normalizedPath,
      parentPath,
      name: fileName,
      kind: 'file',
      extension: getExtension(fileName),
      category,
      editorKind,
      size: file.size,
      lastModified: file.lastModified,
      mimeType: file.type || guessMimeType(fileName),
      fallbackFile: file,
    };

    ensureDir(parentPath);
    directories.get(parentPath)!.push(entry);
    allEntries.push(entry);
  }

  return { rootName, directories, allEntries };
}

const externalLoadInFlight = new WeakMap<LocalEntry, Promise<File>>();

export async function readEntryFile(entry: LocalEntry): Promise<File> {
  if (entry.handle && entry.handle.kind === 'file') {
    const fileHandle = entry.handle as ExtendedFileSystemFileHandle;
    return await fileHandle.getFile();
  }
  if (entry.fallbackFile) {
    return entry.fallbackFile;
  }
  if (entry.externalFileLoader) {
    const existing = externalLoadInFlight.get(entry);
    if (existing) return existing;
    const loader = entry.externalFileLoader;
    const promise = loader()
      .then((file) => {
        entry.fallbackFile = file;
        return file;
      })
      .finally(() => {
        externalLoadInFlight.delete(entry);
      });
    externalLoadInFlight.set(entry, promise);
    return await promise;
  }
  throw new Error('Handle do arquivo indisponível.');
}

export async function readEntryAsArrayBuffer(entry: LocalEntry): Promise<ArrayBuffer> {
  const file = await readEntryFile(entry);
  return await file.arrayBuffer();
}

export interface EntryDecodedTextResult {
  text: string;
  encoding: SupportedTextEncoding;
  detectedEncoding: SupportedTextEncoding;
  hasBom: boolean;
  totalSize: number;
  loadedBytes: number;
  truncated: boolean;
}

export async function readEntryAsDecodedText(
  entry: LocalEntry,
  encodingOverride?: SupportedTextEncoding
): Promise<EntryDecodedTextResult> {
  const file = await readEntryFile(entry);
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const decoded = decodeBytesWithEncoding(bytes, encodingOverride);
  return {
    text: decoded.text,
    encoding: decoded.encoding,
    detectedEncoding: decoded.detectedEncoding,
    hasBom: decoded.hasBom,
    totalSize: file.size,
    loadedBytes: bytes.byteLength,
    truncated: false,
  };
}

export async function readEntryTextSlice(
  entry: LocalEntry,
  maxBytes: number,
  encodingOverride?: SupportedTextEncoding
): Promise<EntryDecodedTextResult> {
  const file = await readEntryFile(entry);
  const limit = Math.min(file.size, Math.max(1024, maxBytes));
  const sliceBuf = await file.slice(0, limit).arrayBuffer();
  const rawBytes = new Uint8Array(sliceBuf);
  const truncated = limit < file.size;

  const detected = decodeBytesWithEncoding(rawBytes, encodingOverride);
  // Avoid broken trailing multi-byte glyph if truncated in UTF-8 mode
  if (truncated && detected.encoding === 'utf-8') {
    const safeEnd = findSafeUtf8SliceEnd(rawBytes);
    const safeText = decodeBytesWithEncoding(
      rawBytes.subarray(0, safeEnd),
      encodingOverride
    );
    return {
      text: safeText.text,
      encoding: safeText.encoding,
      detectedEncoding: safeText.detectedEncoding,
      hasBom: safeText.hasBom,
      totalSize: file.size,
      loadedBytes: safeEnd,
      truncated: true,
    };
  }

  return {
    text: detected.text,
    encoding: detected.encoding,
    detectedEncoding: detected.detectedEncoding,
    hasBom: detected.hasBom,
    totalSize: file.size,
    loadedBytes: rawBytes.byteLength,
    truncated,
  };
}

export async function readEntryAsText(entry: LocalEntry): Promise<string> {
  const decoded = await readEntryAsDecodedText(entry);
  return decoded.text;
}

export async function writeEntryToDisk(
  entry: LocalEntry,
  data: Blob | ArrayBuffer | Uint8Array | string,
  options?: {
    onProgress?: (bytesWritten: number, totalBytes: number) => void;
    signal?: AbortSignal;
  }
): Promise<{ size: number; lastModified: number }> {
  if (entry.externalFileWriter) {
    try {
      const blob =
        data instanceof Blob
          ? data
          : new Blob([data as BlobPart], {
              type: entry.mimeType || 'application/octet-stream',
            });
      const updated = await entry.externalFileWriter(blob, options);
      entry.fallbackFile = new File([blob], entry.name, {
        type: blob.type || entry.mimeType || 'application/octet-stream',
        lastModified: updated.lastModified || Date.now(),
      });
      return updated;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erro ao salvar o arquivo no HD da rede.';
      throw new FileSystemWriteError(message, 'locked-or-io');
    }
  }

  if (!entry.handle || entry.handle.kind !== 'file') {
    throw new FileSystemWriteError(
      'Modo fallback ativo: o navegador não permite gravar diretamente no HD. Use o download para salvar a cópia atualizada.',
      'fallback-mode'
    );
  }

  const fileHandle = entry.handle as ExtendedFileSystemFileHandle;
  const perm = await requestHandlePermission(fileHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita negada pelo navegador. Baixe uma cópia de segurança para não perder suas alterações.',
      'permission-denied'
    );
  }

  try {
    const writable = await fileHandle.createWritable();
    try {
      const blob =
        data instanceof Blob
          ? data
          : new Blob([data as BlobPart]);
      const total = blob.size;
      let written = 0;
      await streamBlobToWritable(
        blob,
        writable,
        (delta) => {
          written += delta;
          options?.onProgress?.(written, total);
        },
        options?.signal
      );
      await writable.close();
    } catch (innerError) {
      try {
        await writable.abort();
      } catch {
        // ignore abort error
      }
      throw innerError;
    }
    const updatedFile = await fileHandle.getFile();
    return {
      size: updatedFile.size,
      lastModified: updatedFile.lastModified,
    };
  } catch (err) {
    const message =
      err instanceof DOMException && err.name === 'NoModificationAllowedError'
        ? 'O arquivo está bloqueado por outro programa no sistema operacional ou marcado como somente leitura.'
        : err instanceof Error
          ? err.message
          : 'Erro de E/S ao gravar o arquivo no disco local.';
    throw new FileSystemWriteError(message, 'locked-or-io');
  }
}

export type FileTemplateKind = 'blank' | 'report' | 'meeting' | 'budget';

export async function generateInitialFileContent(
  type: NewFileType,
  title: string,
  template: FileTemplateKind = 'blank'
): Promise<Blob | Uint8Array | string> {
  const today = new Intl.DateTimeFormat('pt-BR').format(new Date());

  switch (type) {
    case 'txt':
      return `${title}\n${'='.repeat(Math.min(48, Math.max(8, title.length)))}\nCriado em: ${today}\n\n`;
    case 'md':
      return `# ${title}\n\n_Criado em ${today}_\n\n## Notas\n\n- Escreva suas anotações aqui.\n`;
    case 'csv':
      return 'Item;Categoria;Quantidade;Valor;Observações\n;;;;\n';
    case 'xlsx': {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      if (template === 'budget') {
        const ws: XLSXTypes.WorkSheet = XLSX.utils.aoa_to_sheet([
          ['Descrição', 'Categoria', 'Data', 'Valor (R$)', 'Status'],
          ['Receita / Entrada', 'Receitas', today, 5000, 'Confirmado'],
          ['Despesa Fixa', 'Operacional', today, -1200, 'Pago'],
          ['Serviços / Ferramentas', 'Operacional', today, -350, 'Pendente'],
          ['Total Geral', '', '', '', ''],
        ]);
        ws['D5'] = { t: 'n', f: 'SOMA(D2:D4)', v: 3450 };
        XLSX.utils.book_append_sheet(wb, ws, 'Financeiro');
      } else {
        const ws = XLSX.utils.aoa_to_sheet([
          ['Item', 'Categoria', 'Valor', 'Observações'],
          ['', '', '', ''],
        ]);
        XLSX.utils.book_append_sheet(wb, ws, 'Planilha1');
      }
      const arrayBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      return new Uint8Array(arrayBuf);
    }
    case 'docx': {
      const { Document, HeadingLevel, Packer, Paragraph, TextRun } = await import('docx');
      let children: Paragraph[];
      if (template === 'report') {
        children = [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [new TextRun({ text: title, bold: true })],
          }),
          new Paragraph({
            children: [
              new TextRun({ text: `Data: ${today}`, italics: true, color: '475569' }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: '1. Resumo Executivo', bold: true })],
          }),
          new Paragraph({
            text: 'Descreva aqui os principais objetivos, contexto e resultados do relatório.',
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: '2. Principais Pontos', bold: true })],
          }),
          new Paragraph({ bullet: { level: 0 }, text: 'Ponto chave 1' }),
          new Paragraph({ bullet: { level: 0 }, text: 'Ponto chave 2' }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: '3. Próximos Passos', bold: true })],
          }),
          new Paragraph({ text: '' }),
        ];
      } else if (template === 'meeting') {
        children = [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            children: [new TextRun({ text: `Ata de Reunião — ${title}`, bold: true })],
          }),
          new Paragraph({ text: `Data: ${today} · Participantes: ` }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: 'Pauta', bold: true })],
          }),
          new Paragraph({ bullet: { level: 0 }, text: 'Tópico 1' }),
          new Paragraph({ bullet: { level: 0 }, text: 'Tópico 2' }),
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: 'Decisões e Encaminhamentos', bold: true })],
          }),
          new Paragraph({ bullet: { level: 0 }, text: 'Ação — Responsável — Prazo' }),
        ];
      } else {
        children = [
          new Paragraph({
            text: title,
          }),
          new Paragraph({
            text: '',
          }),
        ];
      }
      const doc = new Document({
        sections: [{ children }],
      });
      return await Packer.toBlob(doc);
    }
  }
}

export async function createFileInDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  rawName: string,
  fileType: NewFileType,
  template: FileTemplateKind = 'blank'
): Promise<LocalEntry> {
  const perm = await requestHandlePermission(dirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para criar novos arquivos na pasta local.',
      'permission-denied'
    );
  }

  let fileName = rawName.trim();
  const expectedExt = `.${fileType}`;
  if (!fileName.toLowerCase().endsWith(expectedExt)) {
    fileName = `${fileName}${expectedExt}`;
  }

  const validationError = validateEntryName(fileName);
  if (validationError) {
    throw new Error(validationError);
  }

  const title = fileName.slice(0, fileName.length - expectedExt.length);
  const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
  const content = await generateInitialFileContent(fileType, title, template);

  const writable = await fileHandle.createWritable();
  await writable.write(content as FileSystemWriteChunkType);
  await writable.close();

  return await buildEntryFromHandle(fileHandle, parentPath);
}

export async function createFolderInDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  rawName: string
): Promise<LocalEntry> {
  const perm = await requestHandlePermission(dirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para criar pastas no HD local.',
      'permission-denied'
    );
  }

  const folderName = rawName.trim();
  const validationError = validateEntryName(folderName);
  if (validationError) {
    throw new Error(validationError);
  }

  const newDirHandle = await dirHandle.getDirectoryHandle(folderName, {
    create: true,
  });
  return await buildEntryFromHandle(newDirHandle, parentPath);
}

export async function createProjectInDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  rawProjectName: string
): Promise<LocalEntry> {
  const perm = await requestHandlePermission(dirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para criar um novo projeto no HD local.',
      'permission-denied'
    );
  }

  const projectName = rawProjectName.trim();
  const validationError = validateEntryName(projectName);
  if (validationError) {
    throw new Error(validationError);
  }

  const projectDir = await dirHandle.getDirectoryHandle(projectName, {
    create: true,
  });
  const projectPath = parentPath ? `${parentPath}/${projectName}` : projectName;
  const today = new Intl.DateTimeFormat('pt-BR').format(new Date());

  // Create README.md
  const readmeHandle = await projectDir.getFileHandle('README.md', {
    create: true,
  });
  const readmeWritable = await readmeHandle.createWritable();
  await readmeWritable.write(
    `# ${projectName}\n\nCriado em ${today}.\n\n## Estrutura\n\n- \`Documentos/\` — relatórios, atas e especificações\n- \`Planilhas/\` — orçamento e cronograma\n- \`Midia/\` — imagens, vídeos e anexos\n\n## Checklist Inicial\n\n- [ ] Definir escopo principal\n- [ ] Organizar entregáveis\n- [ ] Revisar cronograma\n`
  );
  await readmeWritable.close();

  // Create structured subfolders and starter files
  const docsDir = await projectDir.getDirectoryHandle('Documentos', {
    create: true,
  });
  await createFileInDirectory(
    docsDir,
    `${projectPath}/Documentos`,
    `Escopo_${projectName}`,
    'docx',
    'report'
  );

  const sheetsDir = await projectDir.getDirectoryHandle('Planilhas', {
    create: true,
  });
  await createFileInDirectory(
    sheetsDir,
    `${projectPath}/Planilhas`,
    `Controle_${projectName}`,
    'xlsx',
    'budget'
  );

  await projectDir.getDirectoryHandle('Midia', { create: true });

  return await buildEntryFromHandle(projectDir, parentPath);
}

async function resolveLiveEntryHandle(
  parentDirHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry
): Promise<ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle> {
  return entry.kind === 'directory'
    ? await parentDirHandle.getDirectoryHandle(entry.name)
    : await parentDirHandle.getFileHandle(entry.name);
}

export async function renameEntryInDirectory(
  parentDirHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry,
  rawNewName: string
): Promise<LocalEntry> {
  const newName = rawNewName.trim();
  const validationError = validateEntryName(newName);
  if (validationError) {
    throw new Error(validationError);
  }
  if (newName === entry.name) return entry;

  const perm = await requestHandlePermission(parentDirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para renomear itens no HD local.',
      'permission-denied'
    );
  }

  const liveHandle = await resolveLiveEntryHandle(parentDirHandle, entry);

  if (typeof liveHandle.move === 'function') {
    await liveHandle.move(newName);
    return await buildEntryFromHandle(liveHandle, entry.parentPath);
  }

  // Chromium has no move() for folders on a real disk.
  const renamedFolder = await renameFolderWithSystem(liveHandle, parentDirHandle, newName);
  if (renamedFolder) return await buildEntryFromHandle(renamedFolder, entry.parentPath);

  // Fallback rename for files when FileSystemHandle.move() is unavailable
  if (entry.kind === 'file') {
    const oldFile = await (liveHandle as ExtendedFileSystemFileHandle).getFile();
    const newHandle = await parentDirHandle.getFileHandle(newName, { create: true });
    const writable = await newHandle.createWritable();
    await writable.write(await oldFile.arrayBuffer());
    await writable.close();
    await parentDirHandle.removeEntry(entry.name);
    return await buildEntryFromHandle(newHandle, entry.parentPath);
  }

  throw new Error(
    'Seu navegador não suporta renomear pastas diretamente via File System Access API.'
  );
}

export async function deleteEntryFromDirectory(
  parentDirHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry
): Promise<void> {
  const perm = await requestHandlePermission(parentDirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para excluir itens no HD local.',
      'permission-denied'
    );
  }
  await parentDirHandle.removeEntry(entry.name, {
    recursive: entry.kind === 'directory',
  });
}

export async function entryExistsInDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  name: string
): Promise<boolean> {
  try {
    await dirHandle.getFileHandle(name);
    return true;
  } catch {
    // Not a file; check if directory
  }
  try {
    await dirHandle.getDirectoryHandle(name);
    return true;
  } catch {
    return false;
  }
}

async function resolveUniqueCopyName(
  targetDir: ExtendedFileSystemDirectoryHandle,
  originalName: string,
  kind: 'file' | 'directory',
  style: 'copy' | 'numbered' = 'copy'
): Promise<string> {
  if (!(await entryExistsInDirectory(targetDir, originalName))) {
    return originalName;
  }

  let base = originalName;
  let ext = '';
  if (kind === 'file') {
    const dotIdx = originalName.lastIndexOf('.');
    if (dotIdx > 0) {
      base = originalName.slice(0, dotIdx);
      ext = originalName.slice(dotIdx);
    }
  }

  let counter = 1;
  while (counter <= 500) {
    const candidate =
      style === 'numbered'
        ? `${base} (${counter + 1})${ext}`
        : counter === 1
          ? `${base} (cópia)${ext}`
          : `${base} (cópia ${counter})${ext}`;
    if (!(await entryExistsInDirectory(targetDir, candidate))) {
      return candidate;
    }
    counter += 1;
  }

  throw new Error('Não foi possível gerar um nome único para a cópia.');
}

function isStaleHandleStateError(err: unknown): boolean {
  if (err instanceof DOMException) {
    if (err.name === 'InvalidStateError') return true;
    if (err.message?.toLowerCase().includes('state cached in an interface object')) {
      return true;
    }
  }
  if (err instanceof Error) {
    return err.message.toLowerCase().includes('state cached in an interface object');
  }
  return false;
}

function wrapTransferStepError(step: string, itemName: string, err: unknown): Error {
  if (
    (err instanceof DOMException && err.name === 'AbortError') ||
    err instanceof FileSystemWriteError
  ) {
    return err as Error;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('[')) {
    return err instanceof Error ? err : new Error(msg);
  }
  return new Error(`[${step}: ${itemName}] ${msg}`);
}

async function removeEntryWithRetry(
  parentDir: ExtendedFileSystemDirectoryHandle,
  name: string,
  recursive: boolean,
  refreshParent?: () => Promise<ExtendedFileSystemDirectoryHandle>
): Promise<void> {
  let activeParent = parentDir;
  const delays = [150, 350, 700];
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      await activeParent.removeEntry(name, { recursive });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        return;
      }
      const isRetryable =
        isStaleHandleStateError(err) ||
        (err instanceof DOMException &&
          (err.name === 'NoModificationAllowedError' ||
            err.name === 'InvalidModificationError'));
      if (isRetryable && attempt < delays.length) {
        await new Promise((r) => setTimeout(r, delays[attempt]));
        if (refreshParent) {
          try {
            activeParent = await refreshParent();
          } catch {
            // keep current handle if refresh fails
          }
        }
        continue;
      }
      throw wrapTransferStepError('remover origem', name, err);
    }
  }
}

function isUserAbortError(err: unknown, signal?: AbortSignal): boolean {
  return (
    Boolean(signal?.aborted) ||
    (err instanceof DOMException &&
      err.name === 'AbortError' &&
      Boolean(signal?.aborted))
  );
}

function isBrowserWriteSecurityBlock(
  err: unknown,
  signal?: AbortSignal
): boolean {
  if (signal?.aborted) return false;
  return (
    err instanceof DOMException &&
    (err.name === 'AbortError' || err.name === 'SecurityError')
  );
}

function makeBrowserWriteSecurityError(itemName: string): FileSystemWriteError {
  return new FileSystemWriteError(
    `O navegador bloqueou a gravação de "${itemName}" na verificação de segurança (comum em arquivos compactados .rar/.zip ou executáveis). Tente mover dentro da mesma unidade ou usar o Explorador de Arquivos.`,
    'locked-or-io'
  );
}

function makeStagingTempName(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `.ld-xfer-${Date.now().toString(36)}-${rand}.tmp`;
}

/**
 * Safely writes `source` into `dirHandle/targetName` with:
 * 1. Exact byte-count verification inside `writeBlobFast` AND post-`close()` disk size check.
 * 2. Guaranteed cleanup of newly created 0-byte/partial files on ANY error (never leaving 0-byte `.rar` ghosts).
 * 3. Automatic neutral `.tmp` staging + atomic `move()` retry when Chromium Safe Browsing blocks
 *    `.rar`/`.zip`/`.exe` `.crswap` commit or commits 0 bytes on direct write.
 */
async function writeBlobVerifiedToDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  targetName: string,
  source: Blob,
  options?: {
    signal?: AbortSignal;
    pauseController?: TransferPauseController;
    verifyIntegrity?: boolean;
    onBytesDelta?: (delta: number) => void;
    forceSlicedChunks?: boolean;
    allowStagingFallback?: boolean;
  }
): Promise<ExtendedFileSystemFileHandle> {
  if (options?.signal?.aborted) {
    throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
  }
  if (options?.pauseController?.isPaused) {
    await options.pauseController.waitIfPaused(options.signal);
  }

  const writeOnce = async (
    destName: string
  ): Promise<{ handle: ExtendedFileSystemFileHandle; postCloseError?: never }> => {
    let createdFile = false;
    let writable: FileSystemWritableFileStream | null = null;
    let reportedBytes = 0;

    try {
      const handle = await dirHandle.getFileHandle(destName, { create: true });
      createdFile = true;
      writable = await handle.createWritable();
      await writeBlobFast(
        source,
        writable,
        (delta) => {
          reportedBytes += delta;
          options?.onBytesDelta?.(delta);
        },
        options?.signal,
        options?.forceSlicedChunks ?? false,
        options?.pauseController
      );
      await writable.close();
      writable = null;

      if (source.size > 0) {
        const committed = await handle.getFile();
        if (committed.size !== source.size) {
          const err = new IncompleteTransferError(
            source.size,
            committed.size,
            committed.size === 0
              ? `O arquivo "${targetName}" ficou com 0 bytes após a gravação no disco.`
              : `O arquivo "${targetName}" foi gravado incompleto (${committed.size} de ${source.size} bytes).`
          );
          (err as Error & { __postCloseMismatch?: boolean }).__postCloseMismatch = true;
          throw err;
        }
        if (options?.verifyIntegrity) {
          const check = await verifyTransferredFileIntegrity(source, committed);
          if (!check.ok) {
            const err = new IncompleteTransferError(
              source.size,
              committed.size,
              check.reason ||
                `Falha na verificação de integridade SHA-256 de "${targetName}".`
            );
            (err as Error & { __postCloseMismatch?: boolean }).__postCloseMismatch = true;
            throw err;
          }
        }
      }

      return { handle };
    } catch (err) {
      if (writable) {
        try {
          await writable.abort();
        } catch {
          // ignore abort error
        }
      }
      if (createdFile) {
        await dirHandle.removeEntry(destName).catch(() => {});
      }
      if (reportedBytes > 0) {
        options?.onBytesDelta?.(-reportedBytes);
      }
      throw err;
    }
  };

  try {
    const { handle } = await writeOnce(targetName);
    return handle;
  } catch (firstErr) {
    if (isUserAbortError(firstErr, options?.signal)) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }

    const isPostCloseMismatch = Boolean(
      (firstErr as { __postCloseMismatch?: boolean } | null)?.__postCloseMismatch
    );
    const isSecurityOrCommitBlock =
      isBrowserWriteSecurityBlock(firstErr, options?.signal) ||
      isPostCloseMismatch ||
      (firstErr instanceof DOMException &&
        (firstErr.name === 'NotAllowedError' || firstErr.name === 'UnknownError'));

    const canStage =
      options?.allowStagingFallback !== false &&
      source.size > 0 &&
      isSecurityOrCommitBlock &&
      !targetName.startsWith('.ld-xfer-');

    if (canStage) {
      const stagingName = makeStagingTempName();
      let stagingCreated = false;
      try {
        const { handle: stagingHandle } = await writeOnce(stagingName);
        stagingCreated = true;

        if (typeof stagingHandle.move === 'function') {
          await stagingHandle.move(dirHandle, targetName);
          stagingCreated = false;
          const finalHandle = await dirHandle.getFileHandle(targetName);
          const finalFile = await finalHandle.getFile();
          if (finalFile.size === source.size) {
            return finalHandle;
          }
          // Move succeeded but final size still mismatched — remove broken target
          await dirHandle.removeEntry(targetName).catch(() => {});
        }
      } catch {
        // Staging fallback failed — fall through and surface clear error below
      } finally {
        if (stagingCreated) {
          await dirHandle.removeEntry(stagingName).catch(() => {});
        }
      }
    }

    if (isBrowserWriteSecurityBlock(firstErr, options?.signal)) {
      throw makeBrowserWriteSecurityError(targetName);
    }
    throw firstErr;
  }
}

/** Copies one file through the operating system; false when it could not. */
export type NativeFileCopier = (
  source: ExtendedFileSystemFileHandle,
  targetDir: ExtendedFileSystemDirectoryHandle,
  targetName: string,
  options?: { onProgress?: (delta: number) => void; signal?: AbortSignal }
) => Promise<boolean>;

/** Above this the system copy goes in pieces, to report progress and be cancellable. */
const NATIVE_COPY_PROGRESS_BYTES = 16 * 1024 * 1024;
let nativeFileCopier: NativeFileCopier | null = null;

export function setNativeFileCopier(copier: NativeFileCopier | null): void {
  nativeFileCopier = copier;
}

/** Moves or renames a whole folder through the operating system; false when it could not. */
export type NativeDirectoryMover = (
  source: ExtendedFileSystemDirectoryHandle,
  targetParentDir: ExtendedFileSystemDirectoryHandle,
  targetName: string
) => Promise<boolean>;
let nativeDirectoryMover: NativeDirectoryMover | null = null;

export function setNativeDirectoryMover(mover: NativeDirectoryMover | null): void {
  nativeDirectoryMover = mover;
}

/** The folder at its new place, or null when the system could not move it. */
async function moveFolderWithSystem(
  source: ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle,
  targetParentDir: ExtendedFileSystemDirectoryHandle,
  targetName: string
): Promise<ExtendedFileSystemDirectoryHandle | null> {
  if (source.kind !== 'directory' || !nativeDirectoryMover) return null;
  const done = await nativeDirectoryMover(
    source as ExtendedFileSystemDirectoryHandle,
    targetParentDir,
    targetName
  ).catch(() => false);
  return done ? await targetParentDir.getDirectoryHandle(targetName) : null;
}

/** Renames a folder; a change of letter case alone needs a name in between on Windows. */
async function renameFolderWithSystem(
  source: ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle,
  parentDir: ExtendedFileSystemDirectoryHandle,
  newName: string
): Promise<ExtendedFileSystemDirectoryHandle | null> {
  const oldName = source.name;
  if (oldName.toLowerCase() !== newName.toLowerCase()) {
    return moveFolderWithSystem(source, parentDir, newName);
  }
  const between = `${oldName}.ld-renomeando-${Math.random().toString(36).slice(2, 7)}`;
  const parked = await moveFolderWithSystem(source, parentDir, between);
  if (!parked) return null;
  const renamed = await moveFolderWithSystem(parked, parentDir, newName);
  if (!renamed) await moveFolderWithSystem(parked, parentDir, oldName);
  return renamed;
}

async function copyFileHandleToDirectory(
  sourceFileHandle: ExtendedFileSystemFileHandle,
  targetDir: ExtendedFileSystemDirectoryHandle,
  targetName: string,
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
    sourceParentDir?: ExtendedFileSystemDirectoryHandle;
    sourceFileName?: string;
    refreshSourceParent?: () => Promise<ExtendedFileSystemDirectoryHandle>;
    refreshTargetDir?: () => Promise<ExtendedFileSystemDirectoryHandle>;
  }
): Promise<ExtendedFileSystemFileHandle> {
  if (options?.signal?.aborted) {
    throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
  }

  const MAX_RETRIES = 2;
  let activeSourceHandle = sourceFileHandle;
  let activeTargetDir = targetDir;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (options?.signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 150 * attempt));
      if (options?.sourceFileName) {
        const freshParent = options.refreshSourceParent
          ? await options.refreshSourceParent().catch(() => options.sourceParentDir)
          : options.sourceParentDir;
        if (freshParent) {
          activeSourceHandle = await freshParent.getFileHandle(
            options.sourceFileName
          );
        }
      }
      if (options?.refreshTargetDir) {
        activeTargetDir = await options
          .refreshTargetDir()
          .catch(() => activeTargetDir);
      }
    }

    try {
      const file = await activeSourceHandle.getFile();
      if (nativeFileCopier && attempt === 0) {
        const large = file.size > NATIVE_COPY_PROGRESS_BYTES;
        let reported = 0;
        const done = await nativeFileCopier(activeSourceHandle, activeTargetDir, targetName, {
          signal: options?.signal,
          onProgress: large
            ? (delta) => {
                reported += delta;
                options?.onBytesDelta?.(delta, targetName);
              }
            : undefined,
        });
        if (options?.signal?.aborted) {
          throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
        }
        if (done) {
          // Trust only what the browser can see in the destination folder.
          const copied = await activeTargetDir.getFileHandle(targetName).catch(() => null);
          if (copied && (await copied.getFile()).size === file.size) {
            if (file.size > reported) options?.onBytesDelta?.(file.size - reported, targetName);
            return copied;
          }
        }
        // The browser path counts from the start again.
        if (reported) options?.onBytesDelta?.(-reported, targetName);
      }
      return await writeBlobVerifiedToDirectory(
        activeTargetDir,
        targetName,
        file,
        {
          signal: options?.signal,
          onBytesDelta: options?.onBytesDelta
            ? (delta) => options.onBytesDelta?.(delta, targetName)
            : undefined,
          forceSlicedChunks: attempt > 0, // On retry after InvalidStateError, use 4 MB sliced ArrayBuffer writes
        }
      );
    } catch (err) {
      if (isUserAbortError(err, options?.signal)) {
        throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
      }
      if (isStaleHandleStateError(err) && attempt < MAX_RETRIES) {
        continue;
      }
      throw wrapTransferStepError('copiar arquivo', targetName, err);
    }
  }

  throw new Error(`Falha ao copiar "${targetName}" após tentativas de recuperação.`);
}

/** Runs `worker` over `items` with at most `limit` in flight. */
async function forEachLimit<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

/**
 * Copies a folder tree. The whole tree is scanned first (folders are listed in
 * parallel and recreated on the destination), then every file goes through ONE
 * shared adaptive pool. Before, each subfolder was copied one after the other
 * with its own small pool, so trees made of many small folders (photos by
 * date, projects, music albums) ran far below the disk's speed.
 */
async function copyDirectoryHandleRecursive(
  sourceDirHandle: ExtendedFileSystemDirectoryHandle,
  targetParentDir: ExtendedFileSystemDirectoryHandle,
  targetName: string,
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
  }
): Promise<ExtendedFileSystemDirectoryHandle> {
  const throwIfAborted = () => {
    if (options?.signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
  };
  throwIfAborted();
  const rootDest = await targetParentDir.getDirectoryHandle(targetName, { create: true });

  type FileJob = {
    handle: ExtendedFileSystemFileHandle;
    size: number;
    sourceDir: ExtendedFileSystemDirectoryHandle;
    destDir: ExtendedFileSystemDirectoryHandle;
  };
  const jobs: FileJob[] = [];
  let level: Array<{ src: ExtendedFileSystemDirectoryHandle; dest: ExtendedFileSystemDirectoryHandle }> = [
    { src: sourceDirHandle, dest: rootDest },
  ];

  while (level.length > 0) {
    const nextLevel: typeof level = [];
    await forEachLimit(level, 8, async ({ src, dest }) => {
      const files: ExtendedFileSystemFileHandle[] = [];
      const dirs: ExtendedFileSystemDirectoryHandle[] = [];
      try {
        for await (const child of src.values()) {
          throwIfAborted();
          if (child.kind === 'file') files.push(child as ExtendedFileSystemFileHandle);
          else dirs.push(child as ExtendedFileSystemDirectoryHandle);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'NotFoundError') return; // folder vanished
        throw err;
      }
      for (const dir of dirs) {
        nextLevel.push({ src: dir, dest: await dest.getDirectoryHandle(dir.name, { create: true }) });
      }
      // Size hints for the scheduler, read in parallel (one IPC each).
      await forEachLimit(files, 16, async (fh) => {
        let size = 0;
        try {
          size = (await fh.getFile()).size;
        } catch {
          // best-effort size hint
        }
        jobs.push({ handle: fh, size, sourceDir: src, destDir: dest });
      });
    });
    level = nextLevel;
  }

  throwIfAborted();
  await runAdaptiveTransferPool(
    jobs,
    (job) => job.size,
    async (job) => {
      try {
        await copyFileHandleToDirectory(job.handle, job.destDir, job.handle.name, {
          ...options,
          sourceParentDir: job.sourceDir,
          sourceFileName: job.handle.name,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'NotFoundError') return;
        throw err;
      }
    },
    { maxSlots: 8, signal: options?.signal }
  );
  throwIfAborted();
  return rootDest;
}

/**
 * Fast same-drive directory move when Chromium doesn't support `dirHandle.move()`:
 * recreates the folder tree and calls native O(1) `fileHandle.move(destDir, name)` on
 * every child file (zero byte-copy on NTFS/APFS/ext4), falling back to streaming copy
 * only for files where native move fails (e.g. cross-volume).
 */
async function moveDirectoryHandleFast(
  sourceDirHandle: ExtendedFileSystemDirectoryHandle,
  targetParentDir: ExtendedFileSystemDirectoryHandle,
  targetName: string,
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
    refreshSourceDir?: () => Promise<ExtendedFileSystemDirectoryHandle>;
    refreshDestParentDir?: () => Promise<ExtendedFileSystemDirectoryHandle>;
    skipTopLevelNativeMove?: boolean;
  }
): Promise<ExtendedFileSystemDirectoryHandle> {
  if (options?.signal?.aborted) {
    throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
  }

  // Try native O(1) directory move first (unless caller already attempted it)
  if (!options?.skipTopLevelNativeMove && typeof sourceDirHandle.move === 'function') {
    try {
      await sourceDirHandle.move(targetParentDir, targetName);
      return await targetParentDir.getDirectoryHandle(targetName);
    } catch (err) {
      if (
        err instanceof DOMException &&
        err.name === 'NoModificationAllowedError'
      ) {
        throw new FileSystemWriteError(
          'A pasta ou um arquivo interno está bloqueado por outro programa e não pôde ser movido.',
          'locked-or-io'
        );
      }
      // Re-acquire fresh source dir handle if move() invalidated cached handle state
      if (options?.refreshSourceDir) {
        try {
          sourceDirHandle = await options.refreshSourceDir();
        } catch {
          // keep current handle
        }
      }
    }
  }

  const activeTargetParent = options?.refreshDestParentDir
    ? await options.refreshDestParentDir().catch(() => targetParentDir)
    : targetParentDir;

  let destDir: ExtendedFileSystemDirectoryHandle;
  try {
    destDir = await activeTargetParent.getDirectoryHandle(targetName, {
      create: true,
    });
  } catch (err) {
    throw wrapTransferStepError('criar pasta destino', targetName, err);
  }

  const refreshThisSourceDir = async (): Promise<ExtendedFileSystemDirectoryHandle> => {
    if (options?.refreshSourceDir) {
      return await options.refreshSourceDir();
    }
    return sourceDirHandle;
  };
  const refreshThisDestDir = async (): Promise<ExtendedFileSystemDirectoryHandle> => {
    const parent = options?.refreshDestParentDir
      ? await options.refreshDestParentDir().catch(() => activeTargetParent)
      : activeTargetParent;
    return await parent.getDirectoryHandle(targetName, { create: true });
  };

  const childFileNames: string[] = [];
  const childDirNames: string[] = [];

  try {
    for await (const childHandle of sourceDirHandle.values()) {
      if (options?.signal?.aborted) {
        throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
      }
      if (childHandle.kind === 'file') {
        childFileNames.push(childHandle.name);
      } else {
        childDirNames.push(childHandle.name);
      }
    }
  } catch (err) {
    if (isStaleHandleStateError(err) && options?.refreshSourceDir) {
      sourceDirHandle = await options.refreshSourceDir();
      childFileNames.length = 0;
      childDirNames.length = 0;
      for await (const childHandle of sourceDirHandle.values()) {
        if (childHandle.kind === 'file') {
          childFileNames.push(childHandle.name);
        } else {
          childDirNames.push(childHandle.name);
        }
      }
    } else {
      throw wrapTransferStepError('listar subitens', targetName, err);
    }
  }

  // Phase A: Probe native O(1) fileHandle.move() on the first file.
  // If same-volume native move works, run the rest with controlled concurrency (4);
  // if cross-volume / unsupported, immediately fall through to Phase B without firing 8 failing move() calls!
  const copyFallbackNames: string[] = [];

  if (childFileNames.length > 0) {
    let nativeMoveSupported = true;
    const probeName = childFileNames[0];
    try {
      const probeFh = await sourceDirHandle.getFileHandle(probeName);
      if (typeof probeFh.move === 'function') {
        await probeFh.move(destDir, probeName);
        if (options?.onBytesDelta) {
          try {
            const movedFh = await destDir.getFileHandle(probeName);
            const movedSize = (await movedFh.getFile()).size;
            if (movedSize > 0) options.onBytesDelta(movedSize, probeName);
          } catch {
            // ignore stat error
          }
        }
      } else {
        nativeMoveSupported = false;
        copyFallbackNames.push(probeName);
      }
    } catch (probeErr) {
      if (
        probeErr instanceof DOMException &&
        probeErr.name === 'NoModificationAllowedError'
      ) {
        throw new FileSystemWriteError(
          `O arquivo "${probeName}" está bloqueado por outro programa e não pôde ser movido.`,
          'locked-or-io'
        );
      }
      nativeMoveSupported = false;
      copyFallbackNames.push(probeName);
    }

    const remainingNames = childFileNames.slice(1);
    if (!nativeMoveSupported) {
      copyFallbackNames.push(...remainingNames);
    } else if (remainingNames.length > 0) {
      const moveResults = await runConcurrentPool(
        remainingNames,
        4,
        async (fileName) => {
          if (options?.signal?.aborted) {
            throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
          }
          try {
            const fh = await sourceDirHandle.getFileHandle(fileName);
            if (typeof fh.move !== 'function') {
              copyFallbackNames.push(fileName);
              return;
            }
            await fh.move(destDir, fileName);
            if (options?.onBytesDelta) {
              try {
                const movedFh = await destDir.getFileHandle(fileName);
                const movedSize = (await movedFh.getFile()).size;
                if (movedSize > 0) options.onBytesDelta(movedSize, fileName);
              } catch {
                // ignore stat error
              }
            }
            return;
          } catch (moveErr) {
            if (
              moveErr instanceof DOMException &&
              moveErr.name === 'NoModificationAllowedError'
            ) {
              throw new FileSystemWriteError(
                `O arquivo "${fileName}" está bloqueado por outro programa e não pôde ser movido.`,
                'locked-or-io'
              );
            }
            copyFallbackNames.push(fileName);
          }
        },
        options?.signal
      );

      for (const r of moveResults) {
        if (r.status === 'rejected') {
          throw r.reason;
        }
      }
    }
  }

  // Phase B: Re-fetch fresh handles from a fresh source directory handle and copy via adaptive weighted pool
  if (copyFallbackNames.length > 0) {
    sourceDirHandle = await refreshThisSourceDir().catch(() => sourceDirHandle);
    destDir = await refreshThisDestDir().catch(() => destDir);

    const fallbackItems: Array<{
      name: string;
      handle: ExtendedFileSystemFileHandle;
      size: number;
    }> = [];

    for (const name of copyFallbackNames) {
      if (options?.signal?.aborted) {
        throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
      }
      try {
        const freshFh = await sourceDirHandle.getFileHandle(name);
        let size = 0;
        try {
          size = (await freshFh.getFile()).size;
        } catch {
          size = 0;
        }
        fallbackItems.push({ name, handle: freshFh, size });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'NotFoundError') {
          continue;
        }
        throw wrapTransferStepError('abrir arquivo origem', name, err);
      }
    }

    await runAdaptiveTransferPool(
      fallbackItems,
      (item) => item.size,
      async (item) => {
        await copyFileHandleToDirectory(item.handle, destDir, item.name, {
          ...options,
          sourceParentDir: sourceDirHandle,
          sourceFileName: item.name,
          refreshSourceParent: refreshThisSourceDir,
          refreshTargetDir: refreshThisDestDir,
        });
        await removeEntryWithRetry(
          sourceDirHandle,
          item.name,
          false,
          refreshThisSourceDir
        );
      },
      { maxSlots: 6, signal: options?.signal }
    );
  }

  // Phase C: Recurse into subdirectories using fresh handles and retryable cleanup
  for (const subName of childDirNames) {
    if (options?.signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    const freshParentForSub = await refreshThisSourceDir().catch(
      () => sourceDirHandle
    );
    const freshSubDir = await freshParentForSub.getDirectoryHandle(subName);
    await moveDirectoryHandleFast(freshSubDir, destDir, subName, {
      ...options,
      skipTopLevelNativeMove: false,
      refreshSourceDir: async () => {
        const p = await refreshThisSourceDir();
        return await p.getDirectoryHandle(subName);
      },
      refreshDestParentDir: refreshThisDestDir,
    });
    await removeEntryWithRetry(
      freshParentForSub,
      subName,
      true,
      refreshThisSourceDir
    );
  }

  return await refreshThisDestDir().catch(() => destDir);
}

async function sumDirectoryHandleBytes(
  dirHandle: ExtendedFileSystemDirectoryHandle
): Promise<number> {
  const fileHandles: ExtendedFileSystemFileHandle[] = [];
  const subDirs: ExtendedFileSystemDirectoryHandle[] = [];
  for await (const child of dirHandle.values()) {
    if (child.name === TRASH_DIR_NAME) continue;
    if (child.kind === 'file') {
      fileHandles.push(child as ExtendedFileSystemFileHandle);
    } else {
      subDirs.push(child as ExtendedFileSystemDirectoryHandle);
    }
  }

  let total = 0;
  if (fileHandles.length > 0) {
    await forEachLimit(fileHandles, 8, async (fh) => {
      try {
        const f = await fh.getFile();
        total += f.size;
      } catch {
        // ignore unreadable entries
      }
    });
  }
  if (subDirs.length > 0) {
    await forEachLimit(subDirs, 4, async (sub) => {
      total += await sumDirectoryHandleBytes(sub);
    });
  }
  return total;
}

export async function estimateEntryBytes(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry
): Promise<number> {
  if (entry.kind === 'file') return entry.size;
  try {
    const dir =
      entry.handle && entry.handle.kind === 'directory'
        ? (entry.handle as ExtendedFileSystemDirectoryHandle)
        : await resolveDirectoryByPath(rootHandle, entry.path);
    return await sumDirectoryHandleBytes(dir);
  } catch {
    return 0;
  }
}

/** Hidden name used while a replacement is being written next to the original. */
export function makeReplaceTempName(name: string): string {
  return `.ld-replace-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}-${name}`;
}

/**
 * "Substituir" without risking the existing item: the new copy is written under
 * a hidden temporary name first; only when it is complete is the old item
 * removed and the new one renamed into place. If anything fails before that,
 * the original stays untouched and the partial copy is cleaned up.
 */
async function safeReplace(
  destDir: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry,
  normalizedTarget: string,
  writeUnder: (tempName: string) => Promise<LocalEntry>
): Promise<LocalEntry> {
  const tempName = makeReplaceTempName(entry.name);
  try {
    await writeUnder(tempName);
  } catch (err) {
    await destDir.removeEntry(tempName, { recursive: true }).catch(() => {});
    throw err;
  }
  // New content is safely on disk: now swap it in.
  await destDir.removeEntry(entry.name, { recursive: true });
  const tempHandle =
    entry.kind === 'directory'
      ? await destDir.getDirectoryHandle(tempName)
      : await destDir.getFileHandle(tempName);
  let finalHandle: ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle | null = null;
  if (typeof tempHandle.move === 'function') {
    try {
      await tempHandle.move(entry.name);
      finalHandle = entry.kind === 'directory' ? await destDir.getDirectoryHandle(entry.name) : await destDir.getFileHandle(entry.name);
    } catch {
      finalHandle = null;
    }
  }
  if (!finalHandle) {
    // Rename not supported here: copy under the final name, then drop the temp.
    finalHandle =
      entry.kind === 'directory'
        ? await copyDirectoryHandleRecursive(tempHandle as ExtendedFileSystemDirectoryHandle, destDir, entry.name)
        : await copyFileHandleToDirectory(tempHandle as ExtendedFileSystemFileHandle, destDir, entry.name);
    await destDir.removeEntry(tempName, { recursive: true }).catch(() => {});
  }
  return await buildEntryFromHandle(finalHandle, normalizedTarget);
}

export async function moveOrCopyEntryToDirectory(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry,
  targetDirPath: string,
  operation: 'move' | 'copy',
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
    conflictResolution?: 'replace' | 'keep-both' | 'keep-both-numbered';
    sourceParentDirHandle?: ExtendedFileSystemDirectoryHandle;
    targetDirHandle?: ExtendedFileSystemDirectoryHandle;
    skipPermissionCheck?: boolean;
    /** Internal: write under this exact name (used by the safe replace). */
    targetNameOverride?: string;
  }
): Promise<LocalEntry> {
  const normalizedTarget = targetDirPath.replace(/^\/+|\/+$/g, '');

  if (operation === 'move' && entry.parentPath === normalizedTarget) {
    return entry;
  }

  if (options?.conflictResolution === 'replace' && !options.targetNameOverride && entry.parentPath !== normalizedTarget) {
    const destDir = options.targetDirHandle ?? (await resolveDirectoryByPath(rootHandle, normalizedTarget));
    if (await entryExistsInDirectory(destDir, entry.name)) {
      return await safeReplace(destDir, entry, normalizedTarget, (tempName) =>
        moveOrCopyEntryToDirectory(rootHandle, entry, targetDirPath, operation, {
          ...options,
          conflictResolution: undefined,
          targetNameOverride: tempName,
        })
      );
    }
  }

  if (
    entry.kind === 'directory' &&
    (normalizedTarget === entry.path ||
      normalizedTarget.startsWith(`${entry.path}/`))
  ) {
    throw new Error(
      'Não é possível mover ou copiar uma pasta para dentro dela mesma.'
    );
  }

  if (!options?.skipPermissionCheck) {
    const perm = await requestHandlePermission(rootHandle, 'readwrite');
    if (perm !== 'granted') {
      throw new FileSystemWriteError(
        'Permissão de leitura e escrita necessária para mover ou copiar itens no HD local.',
        'permission-denied'
      );
    }
  }

  const [sourceParentDir, targetDir] = await Promise.all([
    options?.sourceParentDirHandle
      ? Promise.resolve(options.sourceParentDirHandle)
      : resolveDirectoryByPath(rootHandle, entry.parentPath),
    options?.targetDirHandle
      ? Promise.resolve(options.targetDirHandle)
      : resolveDirectoryByPath(rootHandle, normalizedTarget),
  ]);

  // Always resolve fresh handle from disk to avoid stale cached handles
  const sourceHandle = await resolveLiveEntryHandle(sourceParentDir, entry);

  if (operation === 'copy') {
    let finalName = options?.targetNameOverride ?? entry.name;
    const exists = !options?.targetNameOverride && (await entryExistsInDirectory(targetDir, entry.name));
    if (exists) {
      // "replace" is handled by safeReplace (writes under a temporary name first).
      finalName = await resolveUniqueCopyName(targetDir, entry.name, entry.kind, options?.conflictResolution === 'keep-both-numbered' ? 'numbered' : 'copy');
    }
    const copiedHandle =
      entry.kind === 'file'
        ? await copyFileHandleToDirectory(
            sourceHandle as ExtendedFileSystemFileHandle,
            targetDir,
            finalName,
            options
          )
        : await copyDirectoryHandleRecursive(
            sourceHandle as ExtendedFileSystemDirectoryHandle,
            targetDir,
            finalName,
            options
          );
    return await buildEntryFromHandle(copiedHandle, normalizedTarget);
  }

  // Operation === 'move'
  let targetName = options?.targetNameOverride ?? entry.name;
  if (!options?.targetNameOverride && (await entryExistsInDirectory(targetDir, entry.name))) {
    if (options?.conflictResolution === 'keep-both' || options?.conflictResolution === 'keep-both-numbered') {
      targetName = await resolveUniqueCopyName(targetDir, entry.name, entry.kind, options.conflictResolution === 'keep-both-numbered' ? 'numbered' : 'copy');
    } else {
      throw new Error(
        `Já existe um item chamado "${entry.name}" na pasta de destino.`
      );
    }
  }

  const movedFolder = await moveFolderWithSystem(sourceHandle, targetDir, targetName);
  if (movedFolder) return await buildEntryFromHandle(movedFolder, normalizedTarget);

  // Try native FileSystemHandle.move(destinationDir, newName) first (with retry on transient WinRAR/Defender locks)
  if (typeof sourceHandle.move === 'function') {
    const moveRetryDelays = [160, 360];
    let currentMoveHandle = sourceHandle;
    let currentMoveTargetDir = targetDir;
    for (let attempt = 0; attempt <= moveRetryDelays.length; attempt += 1) {
      if (typeof currentMoveHandle.move !== 'function') break;
      try {
        await currentMoveHandle.move(currentMoveTargetDir, targetName);
        if (entry.kind === 'file') {
          options?.onBytesDelta?.(entry.size, targetName);
        }
        const freshMovedHandle =
          entry.kind === 'directory'
            ? await currentMoveTargetDir.getDirectoryHandle(targetName)
            : await currentMoveTargetDir.getFileHandle(targetName);
        if (entry.kind === 'file' && entry.size > 0) {
          const movedSize = (
            await (freshMovedHandle as ExtendedFileSystemFileHandle).getFile()
          ).size;
          if (movedSize === 0) {
            throw new IncompleteTransferError(
              entry.size,
              0,
              `O arquivo "${entry.name}" ficou com 0 bytes após ser movido.`
            );
          }
        }
        return await buildEntryFromHandle(freshMovedHandle, normalizedTarget);
      } catch (nativeErr) {
        const isTransientLock =
          nativeErr instanceof DOMException &&
          (nativeErr.name === 'NoModificationAllowedError' ||
            nativeErr.name === 'InvalidStateError');
        if (isTransientLock && attempt < moveRetryDelays.length) {
          await new Promise((r) => setTimeout(r, moveRetryDelays[attempt]));
          try {
            const refreshedParent = await resolveDirectoryByPath(
              rootHandle,
              entry.parentPath
            );
            currentMoveTargetDir = await resolveDirectoryByPath(
              rootHandle,
              normalizedTarget
            );
            currentMoveHandle = await resolveLiveEntryHandle(
              refreshedParent,
              entry
            );
            continue;
          } catch {
            // Fall through to standard error handling / fallback
          }
        }
        if (
          nativeErr instanceof DOMException &&
          nativeErr.name === 'NoModificationAllowedError'
        ) {
          throw new FileSystemWriteError(
            `O arquivo "${entry.name}" está em uso ou bloqueado por outro programa (como WinRAR ou antivírus) e não pôde ser movido.`,
            'locked-or-io'
          );
        }
        break;
      }
    }
  }

  const refreshSourceParent = () =>
    resolveDirectoryByPath(rootHandle, entry.parentPath);
  const refreshTargetDir = () =>
    resolveDirectoryByPath(rootHandle, normalizedTarget);

  // Re-resolve a fresh handle from disk before falling back (avoids Chromium InvalidStateError after a failed move())
  const freshSourceParent = await refreshSourceParent();
  const freshTargetDir = await refreshTargetDir();
  const freshSourceHandle = await resolveLiveEntryHandle(
    freshSourceParent,
    entry
  );

  // For directories, use fast recursive native fileHandle.move() before byte-copying!
  if (entry.kind === 'directory') {
    const movedDirHandle = await moveDirectoryHandleFast(
      freshSourceHandle as ExtendedFileSystemDirectoryHandle,
      freshTargetDir,
      targetName,
      {
        ...options,
        skipTopLevelNativeMove: true,
        refreshSourceDir: async () => {
          const p = await refreshSourceParent();
          return await p.getDirectoryHandle(entry.name);
        },
        refreshDestParentDir: refreshTargetDir,
      }
    );
    await removeEntryWithRetry(
      freshSourceParent,
      entry.name,
      true,
      refreshSourceParent
    );
    return await buildEntryFromHandle(movedDirHandle, normalizedTarget);
  }

  // Safe copy-then-remove fallback for files
  const copiedHandle = await copyFileHandleToDirectory(
    freshSourceHandle as ExtendedFileSystemFileHandle,
    freshTargetDir,
    targetName,
    {
      ...options,
      sourceParentDir: freshSourceParent,
      sourceFileName: entry.name,
      refreshSourceParent,
      refreshTargetDir,
    }
  );

  await removeEntryWithRetry(
    freshSourceParent,
    entry.name,
    false,
    refreshSourceParent
  );

  return await buildEntryFromHandle(copiedHandle, normalizedTarget);
}

/**
 * Real cross-workspace move/copy between two independent FileSystemDirectoryHandles
 * (e.g., dragging from Downloads to an external USB folder or dropping onto a different tab).
 */
export async function moveOrCopyEntryBetweenRoots(
  sourceRootHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry,
  destRootHandle: ExtendedFileSystemDirectoryHandle,
  targetDirPath: string,
  operation: 'move' | 'copy',
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
    conflictResolution?: 'replace' | 'keep-both' | 'keep-both-numbered';
    sourceParentDirHandle?: ExtendedFileSystemDirectoryHandle;
    targetDirHandle?: ExtendedFileSystemDirectoryHandle;
    skipPermissionCheck?: boolean;
    /** Internal: write under this exact name (used by the safe replace). */
    targetNameOverride?: string;
  }
): Promise<LocalEntry> {
  let isSameRoot = false;
  try {
    isSameRoot = await sourceRootHandle.isSameEntry(destRootHandle);
  } catch {
    isSameRoot = sourceRootHandle === destRootHandle;
  }

  if (!isSameRoot && options?.conflictResolution === 'replace' && !options.targetNameOverride) {
    const normalized = targetDirPath.replace(/^\/+|\/+$/g, '');
    const destDir = options.targetDirHandle ?? (await resolveDirectoryByPath(destRootHandle, normalized));
    if (await entryExistsInDirectory(destDir, entry.name)) {
      return await safeReplace(destDir, entry, normalized, (tempName) =>
        moveOrCopyEntryBetweenRoots(sourceRootHandle, entry, destRootHandle, targetDirPath, operation, {
          ...options,
          conflictResolution: undefined,
          targetNameOverride: tempName,
        })
      );
    }
  }

  if (isSameRoot) {
    return await moveOrCopyEntryToDirectory(
      sourceRootHandle,
      entry,
      targetDirPath,
      operation,
      options
    );
  }

  const normalizedTarget = targetDirPath.replace(/^\/+|\/+$/g, '');

  if (!options?.skipPermissionCheck) {
    const destPerm = await requestHandlePermission(destRootHandle, 'readwrite');
    if (destPerm !== 'granted') {
      throw new FileSystemWriteError(
        `Permissão de escrita necessária na pasta de destino "${destRootHandle.name}".`,
        'permission-denied'
      );
    }

    const srcPerm = await requestHandlePermission(
      sourceRootHandle,
      operation === 'move' ? 'readwrite' : 'read'
    );
    if (srcPerm !== 'granted') {
      throw new FileSystemWriteError(
        `Permissão necessária na pasta de origem "${sourceRootHandle.name}".`,
        'permission-denied'
      );
    }
  }

  const [sourceParentDir, targetDir] = await Promise.all([
    options?.sourceParentDirHandle
      ? Promise.resolve(options.sourceParentDirHandle)
      : resolveDirectoryByPath(sourceRootHandle, entry.parentPath),
    options?.targetDirHandle
      ? Promise.resolve(options.targetDirHandle)
      : resolveDirectoryByPath(destRootHandle, normalizedTarget),
  ]);
  const sourceHandle = await resolveLiveEntryHandle(sourceParentDir, entry);

  // Guard against copying/moving a directory into itself if one workspace is nested inside the other
  if (entry.kind === 'directory') {
    try {
      if (await sourceHandle.isSameEntry(targetDir)) {
        throw new Error(
          'Não é possível mover ou copiar uma pasta para dentro dela mesma.'
        );
      }
      const resolvedInside = await (
        sourceHandle as ExtendedFileSystemDirectoryHandle
      ).resolve(targetDir);
      if (resolvedInside !== null) {
        throw new Error(
          'Não é possível mover ou copiar uma pasta para dentro de uma subpasta dela mesma.'
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('Não é possível')) {
        throw err;
      }
    }
  }

  if (operation === 'copy') {
    let finalName = options?.targetNameOverride ?? entry.name;
    const exists = !options?.targetNameOverride && (await entryExistsInDirectory(targetDir, entry.name));
    if (exists) {
      finalName = await resolveUniqueCopyName(targetDir, entry.name, entry.kind);
    }
    const copiedHandle =
      entry.kind === 'file'
        ? await copyFileHandleToDirectory(
            sourceHandle as ExtendedFileSystemFileHandle,
            targetDir,
            finalName,
            options
          )
        : await copyDirectoryHandleRecursive(
            sourceHandle as ExtendedFileSystemDirectoryHandle,
            targetDir,
            finalName,
            options
          );
    return await buildEntryFromHandle(copiedHandle, normalizedTarget);
  }

  // Operation === 'move' across two different root handles
  try {
    if (await sourceParentDir.isSameEntry(targetDir)) {
      return entry;
    }
  } catch {
    // proceed
  }

  let targetName = options?.targetNameOverride ?? entry.name;
  if (!options?.targetNameOverride && (await entryExistsInDirectory(targetDir, entry.name))) {
    if (options?.conflictResolution === 'keep-both' || options?.conflictResolution === 'keep-both-numbered') {
      targetName = await resolveUniqueCopyName(targetDir, entry.name, entry.kind, options.conflictResolution === 'keep-both-numbered' ? 'numbered' : 'copy');
    } else {
      throw new Error(
        `Já existe um item chamado "${entry.name}" na pasta de destino "${destRootHandle.name}".`
      );
    }
  }

  const movedFolder = await moveFolderWithSystem(sourceHandle, targetDir, targetName);
  if (movedFolder) return await buildEntryFromHandle(movedFolder, normalizedTarget);

  // Try instant native O(1) move first (succeeds when both workspaces live on the same volume!)
  if (typeof sourceHandle.move === 'function') {
    try {
      await sourceHandle.move(targetDir, targetName);
      if (entry.kind === 'file') {
        options?.onBytesDelta?.(entry.size, targetName);
      }
      const freshMovedHandle =
        entry.kind === 'directory'
          ? await targetDir.getDirectoryHandle(targetName)
          : await targetDir.getFileHandle(targetName);
      if (entry.kind === 'file' && entry.size > 0) {
        const movedSize = (
          await (freshMovedHandle as ExtendedFileSystemFileHandle).getFile()
        ).size;
        if (movedSize === 0) {
          throw new IncompleteTransferError(
            entry.size,
            0,
            `O arquivo "${entry.name}" ficou com 0 bytes após ser movido.`
          );
        }
      }
      return await buildEntryFromHandle(freshMovedHandle, normalizedTarget);
    } catch (nativeErr) {
      if (
        nativeErr instanceof DOMException &&
        nativeErr.name === 'NoModificationAllowedError'
      ) {
        throw new FileSystemWriteError(
          'O arquivo está bloqueado por outro programa no sistema operacional e não pôde ser movido.',
          'locked-or-io'
        );
      }
      // Different volumes or dir move unsupported — fall through cleanly
    }
  }

  const refreshSourceParent = () =>
    resolveDirectoryByPath(sourceRootHandle, entry.parentPath);
  const refreshTargetDir = () =>
    resolveDirectoryByPath(destRootHandle, normalizedTarget);

  // Re-resolve fresh handles from root after a failed move() to prevent Chromium InvalidStateError
  const freshSourceParent = await refreshSourceParent();
  const freshTargetDir = await refreshTargetDir();
  const freshSourceHandle = await resolveLiveEntryHandle(
    freshSourceParent,
    entry
  );

  if (entry.kind === 'directory') {
    const movedDirHandle = await moveDirectoryHandleFast(
      freshSourceHandle as ExtendedFileSystemDirectoryHandle,
      freshTargetDir,
      targetName,
      {
        ...options,
        skipTopLevelNativeMove: true,
        refreshSourceDir: async () => {
          const p = await refreshSourceParent();
          return await p.getDirectoryHandle(entry.name);
        },
        refreshDestParentDir: refreshTargetDir,
      }
    );
    await removeEntryWithRetry(
      freshSourceParent,
      entry.name,
      true,
      refreshSourceParent
    );
    return await buildEntryFromHandle(movedDirHandle, normalizedTarget);
  }

  const copiedHandle = await copyFileHandleToDirectory(
    freshSourceHandle as ExtendedFileSystemFileHandle,
    freshTargetDir,
    targetName,
    {
      ...options,
      sourceParentDir: freshSourceParent,
      sourceFileName: entry.name,
      refreshSourceParent,
      refreshTargetDir,
    }
  );

  await removeEntryWithRetry(
    freshSourceParent,
    entry.name,
    false,
    refreshSourceParent
  );

  return await buildEntryFromHandle(copiedHandle, normalizedTarget);
}

export function downloadBlobAsFile(
  data: Blob | Uint8Array | ArrayBuffer | string,
  fileName: string,
  mimeType?: string
): void {
  const blob =
    data instanceof Blob
      ? data
      : new Blob([data as BlobPart], { type: mimeType || guessMimeType(fileName) });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importExternalFilesToDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  files: File[],
  options?: {
    signal?: AbortSignal;
    pauseController?: TransferPauseController;
    verifyIntegrity?: boolean;
    onProgress?: (info: FileTransferProgress) => void;
  }
): Promise<{
  imported: LocalEntry[];
  failed: { name: string; error: string }[];
  aborted: boolean;
}> {
  const perm = await requestHandlePermission(dirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para importar arquivos para a pasta local.',
      'permission-denied'
    );
  }

  const imported: LocalEntry[] = [];
  const failed: { name: string; error: string }[] = [];
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const totalItems = files.length;

  // Single directory scan upfront eliminates per-file NotFoundError IPC storms & prevents parallel name races
  const nameReservation = await DirectoryNameReservation.fromDirectory(dirHandle);
  const tracker = createTransferProgressTracker(
    totalItems,
    totalBytes,
    options?.onProgress,
    80
  );
  const unsubPause = options?.pauseController?.subscribe((paused) => {
    if (paused) tracker.pause();
    else tracker.resume();
  });
  if (files.length > 0) {
    tracker.emitNow(files[0].name);
  }

  try {
    const { aborted } = await runAdaptiveTransferPool(
      files,
      (f) => f.size,
      async (file) => {
        if (options?.pauseController?.isPaused) {
          await options.pauseController.waitIfPaused(options.signal);
        }
        if (options?.signal?.aborted) {
          throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
        }
        try {
          const sanitized = file.name.replace(/[<>:"/\\|?*]/g, '_').trim();
          if (!sanitized || sanitized === '.' || sanitized === '..') {
            throw new Error('Nome de arquivo inválido.');
          }
          const uniqueName = nameReservation.reserveUnique(sanitized, 'file');
          const fileHandle = await writeBlobVerifiedToDirectory(
            dirHandle,
            uniqueName,
            file,
            {
              signal: options?.signal,
              pauseController: options?.pauseController,
              verifyIntegrity: options?.verifyIntegrity,
              onBytesDelta: (delta) => tracker.addBytes(delta, file.name),
            }
          );
          const entry = await buildEntryFromHandle(fileHandle, parentPath);
          imported.push(entry);
          tracker.completeItem(file.name);
        } catch (err) {
          if (isUserAbortError(err, options?.signal)) {
            throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
          }
          failed.push({
            name: file.name,
            error: err instanceof Error ? err.message : 'Erro ao gravar arquivo.',
          });
          tracker.completeItem(file.name);
        }
      },
      {
        maxSlots: 6,
        signal: options?.signal,
        pauseController: options?.pauseController,
      }
    );

    return { imported, failed, aborted };
  } finally {
    unsubPause?.();
  }
}

export async function importExternalFolderToDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  files: File[],
  options?: {
    signal?: AbortSignal;
    pauseController?: TransferPauseController;
    verifyIntegrity?: boolean;
    onProgress?: (info: FileTransferProgress) => void;
  }
): Promise<{
  importedCount: number;
  folderName: string;
  failed: { name: string; error: string }[];
  aborted: boolean;
}> {
  const perm = await requestHandlePermission(dirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para carregar pastas para o HD local.',
      'permission-denied'
    );
  }

  const validFiles = files.filter(
    (f) => f.name !== '.DS_Store' && f.name !== 'Thumbs.db'
  );
  let importedCount = 0;
  let rootFolderName = 'Pasta importada';
  const failed: { name: string; error: string }[] = [];

  // Deduplicated promise caches so concurrent workers never race creating the same subfolder or scanning names
  const dirPromiseCache = new Map<
    string,
    Promise<ExtendedFileSystemDirectoryHandle>
  >();
  dirPromiseCache.set('', Promise.resolve(dirHandle));

  const reservationPromiseCache = new Map<
    string,
    Promise<DirectoryNameReservation>
  >();

  const getReservationForDir = (
    dirKey: string,
    targetDir: ExtendedFileSystemDirectoryHandle
  ): Promise<DirectoryNameReservation> => {
    let p = reservationPromiseCache.get(dirKey);
    if (!p) {
      p = DirectoryNameReservation.fromDirectory(targetDir);
      reservationPromiseCache.set(dirKey, p);
    }
    return p;
  };

  const ensureSubDir = async (
    segments: string[]
  ): Promise<{ handle: ExtendedFileSystemDirectoryHandle; key: string }> => {
    let runningKey = '';
    let currentPromise = dirPromiseCache.get('')!;
    for (const rawSeg of segments) {
      const seg = rawSeg.replace(/[<>:"/\\|?*]/g, '_').trim();
      if (!seg || seg === '.' || seg === '..') continue;
      const nextKey = runningKey ? `${runningKey}/${seg}` : seg;
      let nextPromise = dirPromiseCache.get(nextKey);
      if (!nextPromise) {
        const parentPromise = currentPromise;
        nextPromise = parentPromise.then((parentDir) =>
          parentDir.getDirectoryHandle(seg, { create: true })
        );
        dirPromiseCache.set(nextKey, nextPromise);
      }
      currentPromise = nextPromise;
      runningKey = nextKey;
    }
    return { handle: await currentPromise, key: runningKey };
  };

  const totalBytes = validFiles.reduce((sum, f) => sum + f.size, 0);
  const totalItems = validFiles.length;
  const tracker = createTransferProgressTracker(
    totalItems,
    totalBytes,
    options?.onProgress,
    80
  );
  if (validFiles.length > 0) {
    const firstRel =
      (validFiles[0] as File & { webkitRelativePath?: string })
        .webkitRelativePath || validFiles[0].name;
    const firstParts = firstRel.split('/').filter(Boolean);
    if (firstParts.length > 1) {
      rootFolderName = firstParts[0];
    }
    tracker.emitNow(validFiles[0].name);
  }

  const unsubPause = options?.pauseController?.subscribe((paused) => {
    if (paused) tracker.pause();
    else tracker.resume();
  });

  try {
    const { aborted } = await runAdaptiveTransferPool(
      validFiles,
      (f) => f.size,
      async (file) => {
        if (options?.pauseController?.isPaused) {
          await options.pauseController.waitIfPaused(options.signal);
        }
        if (options?.signal?.aborted) {
          throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
        }
        const rel =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          file.name;
        try {
          const parts = rel.split('/').filter(Boolean);
          if (parts.length > 1 && rootFolderName === 'Pasta importada') {
            rootFolderName = parts[0];
          }
          const rawFileName = parts.pop() || file.name;
          const sanitizedName = rawFileName.replace(/[<>:"/\\|?*]/g, '_').trim();
          if (!sanitizedName || sanitizedName === '.' || sanitizedName === '..') {
            throw new Error('Nome de arquivo inválido.');
          }

          const { handle: targetDir, key: dirKey } = await ensureSubDir(parts);
          const reservation = await getReservationForDir(dirKey, targetDir);
          const uniqueName = reservation.reserveUnique(sanitizedName, 'file');
          await writeBlobVerifiedToDirectory(targetDir, uniqueName, file, {
            signal: options?.signal,
            pauseController: options?.pauseController,
            verifyIntegrity: options?.verifyIntegrity,
            onBytesDelta: (delta) => tracker.addBytes(delta, rel),
          });
          importedCount += 1;
          tracker.completeItem(rel);
        } catch (err) {
          if (isUserAbortError(err, options?.signal)) {
            throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
          }
          failed.push({
            name: file.name,
            error: err instanceof Error ? err.message : 'Erro ao gravar arquivo.',
          });
          tracker.completeItem(file.name);
        }
      },
      {
        maxSlots: 6,
        signal: options?.signal,
        pauseController: options?.pauseController,
      }
    );

    void parentPath;
    return { importedCount, folderName: rootFolderName, failed, aborted };
  } finally {
    unsubPause?.();
  }
}

async function addDirectoryHandleToZip(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  zipFolder: JSZip
): Promise<void> {
  for await (const child of dirHandle.values()) {
    const lower = child.name.toLowerCase();
    if (lower === '.ds_store' || lower === 'thumbs.db' || lower === TRASH_DIR_NAME) {
      continue;
    }
    if (child.kind === 'file') {
      const file = await (child as ExtendedFileSystemFileHandle).getFile();
      zipFolder.file(child.name, await file.arrayBuffer());
    } else {
      const sub = zipFolder.folder(child.name);
      if (sub) {
        await addDirectoryHandleToZip(
          child as ExtendedFileSystemDirectoryHandle,
          sub
        );
      }
    }
  }
}

async function collectDirectoryFilesForZip(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  prefix: string,
  out: { relativePath: string; buffer: ArrayBuffer }[]
): Promise<void> {
  for await (const child of dirHandle.values()) {
    const lower = child.name.toLowerCase();
    if (lower === '.ds_store' || lower === 'thumbs.db' || lower === TRASH_DIR_NAME) {
      continue;
    }
    const rel = prefix ? `${prefix}/${child.name}` : child.name;
    if (child.kind === 'file') {
      const file = await (child as ExtendedFileSystemFileHandle).getFile();
      out.push({ relativePath: rel, buffer: await file.arrayBuffer() });
    } else {
      await collectDirectoryFilesForZip(
        child as ExtendedFileSystemDirectoryHandle,
        rel,
        out
      );
    }
  }
}

async function generateZipInWorker(
  files: { relativePath: string; buffer: ArrayBuffer }[]
): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) => {
    const worker = new Worker(
      new URL('../workers/zip.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const id = Date.now();
    const cleanup = () => worker.terminate();

    worker.addEventListener(
      'message',
      (e: MessageEvent<{ id: number; buffer?: ArrayBuffer; error?: string }>) => {
        if (e.data.id !== id) return;
        cleanup();
        if (e.data.error || !e.data.buffer) {
          reject(new Error(e.data.error || 'Falha ao gerar arquivo ZIP.'));
          return;
        }
        resolve(new Blob([e.data.buffer], { type: 'application/zip' }));
      }
    );
    worker.addEventListener('error', (err) => {
      cleanup();
      reject(new Error(err.message || 'Erro no worker de compactação ZIP.'));
    });

    const transferables = files.map((f) => f.buffer);
    worker.postMessage({ id, files }, transferables);
  });
}

export async function createZipFromEntries(
  rootHandle: ExtendedFileSystemDirectoryHandle | null,
  entries: LocalEntry[],
  fallbackTree: FallbackTree | null,
  options?: {
    signal?: AbortSignal;
    onProgress?: (p: {
      progress: number;
      detail: string;
      bytesTransferred?: number;
      totalBytes?: number;
    }) => void;
  }
): Promise<Blob> {
  const flatFiles: { relativePath: string; buffer: ArrayBuffer }[] = [];
  let bytesRead = 0;

  for (let i = 0; i < entries.length; i++) {
    if (options?.signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    const entry = entries[i];
    options?.onProgress?.({
      progress: Math.round((i / Math.max(1, entries.length)) * 55),
      detail: `Lendo ${entry.name}...`,
    });

    if (entry.kind === 'file') {
      const file = await readEntryFile(entry);
      const buffer = await file.arrayBuffer();
      bytesRead += buffer.byteLength;
      flatFiles.push({
        relativePath: entry.name,
        buffer,
      });
      continue;
    }

    if (entry.handle && entry.handle.kind === 'directory') {
      await collectDirectoryFilesForZip(
        entry.handle as ExtendedFileSystemDirectoryHandle,
        entry.name,
        flatFiles
      );
    } else if (rootHandle) {
      const dirHandle = await resolveDirectoryByPath(rootHandle, entry.path);
      await collectDirectoryFilesForZip(dirHandle, entry.name, flatFiles);
    } else if (fallbackTree) {
      const prefix = `${entry.path}/`;
      const children = fallbackTree.allEntries.filter(
        (e) => e.kind === 'file' && e.path.startsWith(prefix)
      );
      for (const child of children) {
        if (!child.fallbackFile) continue;
        const rel = child.path.slice(prefix.length);
        const buffer = await child.fallbackFile.arrayBuffer();
        bytesRead += buffer.byteLength;
        flatFiles.push({
          relativePath: `${entry.name}/${rel}`,
          buffer,
        });
      }
    }
  }

  options?.onProgress?.({
    progress: 60,
    detail: `Compactando ${flatFiles.length || entries.length} item(ns)...`,
    bytesTransferred: bytesRead,
    totalBytes: bytesRead > 0 ? bytesRead : undefined,
  });

  if (flatFiles.length > 0 && typeof Worker !== 'undefined') {
    try {
      return await generateZipInWorker(flatFiles);
    } catch {
      // Fallback to main-thread JSZip if worker is blocked
    }
  }

  const { default: JSZipCtor } = await import('jszip');
  const zip = new JSZipCtor();
  if (flatFiles.length > 0) {
    for (const item of flatFiles) {
      zip.file(item.relativePath, item.buffer);
    }
  } else {
    for (const entry of entries) {
      if (entry.kind === 'directory') {
        const folderZip = zip.folder(entry.name);
        if (folderZip && entry.handle && entry.handle.kind === 'directory') {
          await addDirectoryHandleToZip(
            entry.handle as ExtendedFileSystemDirectoryHandle,
            folderZip
          );
        }
      }
    }
  }
  return await zip.generateAsync({ type: 'blob' }, (meta) => {
    options?.onProgress?.({
      progress: 60 + Math.round((meta.percent / 100) * 38),
      detail: meta.currentFile
        ? `Compactando ${meta.currentFile}`
        : 'Gerando arquivo .ZIP...',
    });
  });
}

export async function writeNewBinaryFileInDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  rawFileName: string,
  data: Blob | Uint8Array | ArrayBuffer | string,
  options?: {
    signal?: AbortSignal;
    onProgress?: (bytesWritten: number, totalBytes: number) => void;
  }
): Promise<LocalEntry> {
  const perm = await requestHandlePermission(dirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para gravar o novo arquivo no HD local.',
      'permission-denied'
    );
  }
  const sanitized = rawFileName.replace(/[<>:"/\\|?*]/g, '_').trim();
  const validationError = validateEntryName(sanitized);
  if (validationError) {
    throw new Error(validationError);
  }
  const uniqueName = await resolveUniqueCopyName(dirHandle, sanitized, 'file');
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
  const total = blob.size;
  let written = 0;
  const fileHandle = await writeBlobVerifiedToDirectory(
    dirHandle,
    uniqueName,
    blob,
    {
      signal: options?.signal,
      onBytesDelta: (delta) => {
        written = Math.max(0, written + delta);
        options?.onProgress?.(written, total);
      },
    }
  );
  return await buildEntryFromHandle(fileHandle, parentPath);
}

export async function getLiveFileLastModified(
  entry: LocalEntry
): Promise<number | null> {
  if (!entry.handle || entry.handle.kind !== 'file') return null;
  try {
    const file = await (entry.handle as ExtendedFileSystemFileHandle).getFile();
    return file.lastModified;
  } catch {
    return null;
  }
}

// --- Safe Local Trash (.localdrive_trash) ---

async function ensureDirectoryPath(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  relativePath: string
): Promise<ExtendedFileSystemDirectoryHandle> {
  if (!relativePath) return rootHandle;
  const segments = relativePath.split('/').filter(Boolean);
  let current = rootHandle;
  for (const segment of segments) {
    current = await current.getDirectoryHandle(segment, { create: true });
  }
  return current;
}

export async function moveEntryToTrash(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry,
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
  }
): Promise<TrashItemMeta> {
  const perm = await requestHandlePermission(rootHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para mover itens para a Lixeira.',
      'permission-denied'
    );
  }

  // Verify parent directory & live source handle exist BEFORE creating trash container
  const sourceParentDir = await resolveDirectoryByPath(
    rootHandle,
    entry.parentPath
  );
  const sourceHandle = await resolveLiveEntryHandle(sourceParentDir, entry);

  const trashRoot = await rootHandle.getDirectoryHandle(TRASH_DIR_NAME, {
    create: true,
  });
  const trashId = `tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const containerDir = await trashRoot.getDirectoryHandle(trashId, {
    create: true,
  });

  try {
    let moved = Boolean(await moveFolderWithSystem(sourceHandle, containerDir, entry.name));
    if (!moved && typeof sourceHandle.move === 'function') {
      try {
        await sourceHandle.move(containerDir, entry.name);
        if (entry.kind === 'file') {
          options?.onBytesDelta?.(entry.size, entry.name);
        }
        moved = true;
      } catch {
        moved = false;
      }
    }

    if (!moved) {
      if (entry.kind === 'file') {
        await copyFileHandleToDirectory(
          sourceHandle as ExtendedFileSystemFileHandle,
          containerDir,
          entry.name,
          options
        );
      } else {
        await copyDirectoryHandleRecursive(
          sourceHandle as ExtendedFileSystemDirectoryHandle,
          containerDir,
          entry.name,
          options
        );
      }
      try {
        await sourceParentDir.removeEntry(entry.name, {
          recursive: entry.kind === 'directory',
        });
      } catch (remErr) {
        if (!(remErr instanceof DOMException && remErr.name === 'NotFoundError')) {
          throw remErr;
        }
      }
    }

    const meta: TrashItemMeta = {
      id: trashId,
      originalName: entry.name,
      originalParentPath: entry.parentPath,
      originalPath: entry.path,
      kind: entry.kind,
      size: entry.size,
      deletedAt: Date.now(),
      extension: entry.extension,
      category: entry.category,
    };

    const metaHandle = await containerDir.getFileHandle(TRASH_META_FILENAME, {
      create: true,
    });
    const writable = await metaHandle.createWritable();
    await writable.write(JSON.stringify(meta));
    await writable.close();

    return meta;
  } catch (err) {
    try {
      await trashRoot.removeEntry(trashId, { recursive: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export async function listTrashEntries(
  rootHandle: ExtendedFileSystemDirectoryHandle
): Promise<TrashItemMeta[]> {
  let trashRoot: ExtendedFileSystemDirectoryHandle;
  try {
    trashRoot = await rootHandle.getDirectoryHandle(TRASH_DIR_NAME);
  } catch {
    return [];
  }

  const items: TrashItemMeta[] = [];
  for await (const rawContainer of trashRoot.values()) {
    if (rawContainer.kind !== 'directory') continue;
    const containerDir = rawContainer as ExtendedFileSystemDirectoryHandle;
    try {
      const metaHandle = await containerDir.getFileHandle(TRASH_META_FILENAME);
      const file = await metaHandle.getFile();
      const parsed = JSON.parse(await file.text()) as TrashItemMeta;
      if (parsed && parsed.id && parsed.originalName) {
        items.push(parsed);
      }
    } catch {
      // Skip malformed/incomplete trash folders
    }
  }
  return items.sort((a, b) => b.deletedAt - a.deletedAt);
}

export async function restoreTrashEntry(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  item: TrashItemMeta,
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
  }
): Promise<LocalEntry> {
  const perm = await requestHandlePermission(rootHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para restaurar itens da Lixeira.',
      'permission-denied'
    );
  }

  const trashRoot = await rootHandle.getDirectoryHandle(TRASH_DIR_NAME);
  const containerDir = await trashRoot.getDirectoryHandle(item.id);
  const targetParentDir = await ensureDirectoryPath(
    rootHandle,
    item.originalParentPath
  );
  const finalName = await resolveUniqueCopyName(
    targetParentDir,
    item.originalName,
    item.kind
  );

  const storedHandle =
    item.kind === 'directory'
      ? await containerDir.getDirectoryHandle(item.originalName)
      : await containerDir.getFileHandle(item.originalName);

  let restoredHandle:
    | ExtendedFileSystemFileHandle
    | ExtendedFileSystemDirectoryHandle;

  const restoredFolder = await moveFolderWithSystem(storedHandle, targetParentDir, finalName);
  let moved = Boolean(restoredFolder);
  if (restoredFolder) restoredHandle = restoredFolder;
  if (!moved && typeof storedHandle.move === 'function') {
    try {
      await storedHandle.move(targetParentDir, finalName);
      if (item.kind === 'file') {
        options?.onBytesDelta?.(item.size, item.originalName);
      }
      restoredHandle = storedHandle;
      moved = true;
    } catch {
      moved = false;
    }
  }

  if (!moved) {
    restoredHandle =
      item.kind === 'file'
        ? await copyFileHandleToDirectory(
            storedHandle as ExtendedFileSystemFileHandle,
            targetParentDir,
            finalName,
            options
          )
        : await copyDirectoryHandleRecursive(
            storedHandle as ExtendedFileSystemDirectoryHandle,
            targetParentDir,
            finalName,
            options
          );
  }

  await trashRoot.removeEntry(item.id, { recursive: true });
  return await buildEntryFromHandle(restoredHandle!, item.originalParentPath);
}

export async function permanentlyDeleteTrashEntry(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  trashId: string
): Promise<void> {
  const perm = await requestHandlePermission(rootHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para excluir itens permanentemente.',
      'permission-denied'
    );
  }
  const trashRoot = await rootHandle.getDirectoryHandle(TRASH_DIR_NAME);
  await trashRoot.removeEntry(trashId, { recursive: true });
}

export async function emptyTrashDirectory(
  rootHandle: ExtendedFileSystemDirectoryHandle
): Promise<void> {
  const perm = await requestHandlePermission(rootHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para esvaziar a Lixeira.',
      'permission-denied'
    );
  }
  try {
    await rootHandle.removeEntry(TRASH_DIR_NAME, { recursive: true });
  } catch {
    // Trash folder may not exist yet
  }
}

