import { getExtension, guessMimeType } from './fileHelpers';
import { runConcurrentPool } from '../services/transferEngine';

/** Maximum single-file size (16 MB) to eagerly snapshot in memory during drop so OS temp cleanup cannot break writes without double-copying huge Explorer files. */
const EAGER_BUFFER_MAX_BYTES = 16 * 1024 * 1024;

/** Maximum combined bytes eagerly snapshotted across all items in a single drop event to bound memory usage. */
const EAGER_DROP_TOTAL_BUDGET_BYTES = 64 * 1024 * 1024;

/** Retry delays (ms) when a dropped file/folder starts at 0 bytes (e.g. WinRAR / 7-Zip delayed extraction). */
const DEFAULT_HYDRATION_DELAYS_MS = [150, 300, 500, 800, 1200];

/** Stabilization pause (ms) after size becomes > 0 to avoid reading a half-extracted archive file. */
const DEFAULT_STABILIZE_DELAY_MS = 140;

/**
 * File extensions that cannot validly be 0 bytes in real-world usage.
 * If Chromium hands over a 0-byte File with one of these extensions from an external drag-and-drop
 * (classic WinRAR / 7-Zip / Windows ZIP virtual shell drop failure), we refuse to write a corrupt
 * 0-byte ghost file and warn the user instead.
 */
const NON_EMPTY_BINARY_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  'rtf',
  'epub',
  'zip',
  'rar',
  '7z',
  'tar',
  'gz',
  'bz2',
  'xz',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'heic',
  'heif',
  'avif',
  'tif',
  'tiff',
  'mp3',
  'wav',
  'flac',
  'ogg',
  'opus',
  'm4a',
  'aac',
  'wma',
  'mp4',
  'm4v',
  'mkv',
  'avi',
  'mov',
  'webm',
  'wmv',
  'flv',
  'ts',
  'mts',
  'm2ts',
  'sqlite',
  'sqlite3',
  'db',
  'ttf',
  'otf',
  'woff',
  'woff2',
  'exe',
  'dll',
  'msi',
  'apk',
  'iso',
  'psd',
  'ai',
]);

export interface WebkitFileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (
    successCallback: (file: File) => void,
    errorCallback?: (err: unknown) => void
  ) => void;
  createReader?: () => {
    readEntries: (
      successCallback: (entries: WebkitFileSystemEntryLike[]) => void,
      errorCallback?: (err: unknown) => void
    ) => void;
  };
}

export interface DataTransferItemWithHandles {
  kind: string;
  type?: string;
  getAsFile: () => File | null;
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
  webkitGetAsEntry?: () => WebkitFileSystemEntryLike | null;
}

export interface DataTransferLike {
  items?: ArrayLike<DataTransferItemWithHandles> | null;
  files?: ArrayLike<File> | null;
}

export interface CapturedExternalDropItem {
  handlePromise: Promise<FileSystemHandle | null> | null;
  webkitEntry: WebkitFileSystemEntryLike | null;
  fallbackFile: File | null;
  eagerBufferPromise: Promise<ArrayBuffer | null> | null;
}

export interface CapturedExternalDrop {
  items: CapturedExternalDropItem[];
  capturedAt: number;
}

export interface ResolvedExternalDrop {
  /** Top-level dropped files (to import directly into the target directory). */
  files: File[];
  /** Files originating from dropped folders (each with `webkitRelativePath` set). */
  folderFiles: File[];
  /** Dropped file names that arrived with 0 bytes and could not be hydrated/recovered (e.g. WinRAR virtual drops). */
  emptyArchiveDrops: string[];
  /** Arrivals still at 0 bytes, kept out of the disk until they have content. */
  held: HeldEmptyDrop[];
  /** Number of files recovered via live handle retry or local temp recovery. */
  recoveredCount: number;
}

export interface ResolveExternalDropOptions {
  /** Optional localhost recovery hook for WinRAR/7-Zip `%TEMP%` extracted files. */
  recoverTempFile?: (fileName: string) => Promise<File | null>;
  /** Override retry intervals for testing. */
  retryDelaysMs?: number[];
  /** Override stabilization delay for testing. */
  stabilizeDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function attachRelativePath(file: File, relativePath: string): File {
  const normalized = relativePath.replace(/^\/+/, '').replace(/\\/g, '/');
  try {
    Object.defineProperty(file, 'webkitRelativePath', {
      value: normalized,
      configurable: true,
      enumerable: true,
    });
  } catch {
    // Fallback if non-configurable on some runtime
  }
  return file;
}

function makeInMemoryFile(
  buffer: ArrayBuffer,
  name: string,
  mimeType?: string,
  lastModified?: number,
  relativePath?: string
): File {
  const file = new File([buffer], name, {
    type: mimeType || guessMimeType(name),
    lastModified: lastModified && lastModified > 0 ? lastModified : Date.now(),
  });
  return relativePath ? attachRelativePath(file, relativePath) : file;
}

async function safeReadArrayBuffer(blob: Blob): Promise<ArrayBuffer | null> {
  try {
    if (typeof blob.arrayBuffer === 'function') {
      return await blob.arrayBuffer();
    }
    if (typeof blob.stream === 'function') {
      const reader = blob.stream().getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            chunks.push(value);
            total += value.byteLength;
          }
        }
      } finally {
        reader.releaseLock();
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      return merged.buffer;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Fast 1-byte readability probe for large (>16 MB) dropped files.
 * Detects stale Chromium DataTransfer Files or virtual archive stubs that report size > 0
 * yet return 0 bytes or throw NotReadableError/InvalidStateError when read.
 */
async function isBlobReadable(blob: Blob): Promise<boolean> {
  if (blob.size <= 0) return false;
  try {
    const head = await blob.slice(0, 1).arrayBuffer();
    return head.byteLength === 1;
  } catch {
    return false;
  }
}

function readWebkitFileEntry(entry: WebkitFileSystemEntryLike): Promise<File | null> {
  if (!entry.file) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      entry.file!(
        (file) => resolve(file),
        () => resolve(null)
      );
    } catch {
      resolve(null);
    }
  });
}

async function readAllWebkitDirectoryEntries(
  dirEntry: WebkitFileSystemEntryLike
): Promise<WebkitFileSystemEntryLike[]> {
  if (!dirEntry.createReader) return [];
  const reader = dirEntry.createReader();
  const all: WebkitFileSystemEntryLike[] = [];
  while (true) {
    const batch = await new Promise<WebkitFileSystemEntryLike[]>((resolve) => {
      try {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([])
        );
      } catch {
        resolve([]);
      }
    });
    if (batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

/**
 * Returns true when a 0-byte dropped File looks like a broken virtual/archive drag
 * (e.g. WinRAR / 7-Zip / Windows ZIP shell drop that failed to hydrate in Chromium)
 * rather than a genuinely empty plain-text/code file.
 */
export function isLikelyCorruptEmptyDrop(file: {
  name: string;
  size: number;
  type?: string;
  lastModified?: number;
}): boolean {
  if (file.size > 0) return false;
  const ext = getExtension(file.name);
  if (ext && NON_EMPTY_BINARY_EXTENSIONS.has(ext)) {
    return true;
  }
  // Missing MIME type AND missing/epoch lastModified strongly indicate an unhydrated shell stub
  if (!file.type && (!file.lastModified || file.lastModified <= 0)) {
    return true;
  }
  return false;
}

/**
 * Captures all drop references synchronously inside the `drop` event handler.
 * Must be called before any `await` because Chromium clears `DataTransfer.items`
 * immediately after the synchronous drop handler returns.
 */
export function captureExternalDropPayload(
  dataTransfer: DataTransferLike
): CapturedExternalDrop {
  const capturedItems: CapturedExternalDropItem[] = [];
  const rawItems = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  let eagerBudgetRemaining = EAGER_DROP_TOTAL_BUDGET_BYTES;

  for (const item of rawItems) {
    if (item.kind !== 'file') continue;

    let handlePromise: Promise<FileSystemHandle | null> | null = null;
    if (typeof item.getAsFileSystemHandle === 'function') {
      try {
        handlePromise = item.getAsFileSystemHandle().catch(() => null);
      } catch {
        handlePromise = null;
      }
    }

    let webkitEntry: WebkitFileSystemEntryLike | null = null;
    if (typeof item.webkitGetAsEntry === 'function') {
      try {
        webkitEntry = item.webkitGetAsEntry() ?? null;
      } catch {
        webkitEntry = null;
      }
    }

    let fallbackFile: File | null = null;
    try {
      fallbackFile = item.getAsFile();
    } catch {
      fallbackFile = null;
    }

    let eagerBufferPromise: Promise<ArrayBuffer | null> | null = null;
    if (
      fallbackFile &&
      !webkitEntry?.isDirectory &&
      fallbackFile.size > 0 &&
      fallbackFile.size <= EAGER_BUFFER_MAX_BYTES &&
      fallbackFile.size <= eagerBudgetRemaining
    ) {
      eagerBudgetRemaining -= fallbackFile.size;
      // Snapshot bytes immediately while the OS temp file (e.g. %TEMP%\Rar$DR*) still exists
      eagerBufferPromise = safeReadArrayBuffer(fallbackFile);
    }

    if (handlePromise || webkitEntry || fallbackFile) {
      capturedItems.push({
        handlePromise,
        webkitEntry,
        fallbackFile,
        eagerBufferPromise,
      });
    }
  }

  // Fallback for environments where `dataTransfer.items` is empty but `dataTransfer.files` is populated
  if (capturedItems.length === 0 && dataTransfer.files) {
    for (const file of Array.from(dataTransfer.files)) {
      let eagerBufferPromise: Promise<ArrayBuffer | null> | null = null;
      if (
        file.size > 0 &&
        file.size <= EAGER_BUFFER_MAX_BYTES &&
        file.size <= eagerBudgetRemaining
      ) {
        eagerBudgetRemaining -= file.size;
        eagerBufferPromise = safeReadArrayBuffer(file);
      }
      capturedItems.push({
        handlePromise: null,
        webkitEntry: null,
        fallbackFile: file,
        eagerBufferPromise,
      });
    }
  }

  return {
    items: capturedItems,
    capturedAt: Date.now(),
  };
}

async function readFreshFileFromSources(sources: {
  fileHandle?: FileSystemFileHandle | null;
  webkitEntry?: WebkitFileSystemEntryLike | null;
  fallbackFile?: File | null;
}): Promise<File | null> {
  let emptyFallback: File | null = null;
  if (sources.fileHandle) {
    try {
      const f = await sources.fileHandle.getFile();
      if (f.size > 0) return f;
      emptyFallback = emptyFallback ?? f;
    } catch {
      // fall through
    }
  }
  if (sources.webkitEntry?.isFile) {
    const f = await readWebkitFileEntry(sources.webkitEntry);
    if (f) {
      if (f.size > 0) return f;
      emptyFallback = emptyFallback ?? f;
    }
  }
  if (sources.fallbackFile) {
    if (sources.fallbackFile.size > 0) return sources.fallbackFile;
    emptyFallback = emptyFallback ?? sources.fallbackFile;
  }
  return emptyFallback;
}

async function readAllNonEmptyCandidates(sources: {
  fileHandle?: FileSystemFileHandle | null;
  webkitEntry?: WebkitFileSystemEntryLike | null;
  fallbackFile?: File | null;
}): Promise<File[]> {
  const candidates: File[] = [];
  if (sources.fileHandle) {
    try {
      const f = await sources.fileHandle.getFile();
      if (f.size > 0) candidates.push(f);
    } catch {
      // ignore
    }
  }
  if (sources.webkitEntry?.isFile) {
    const f = await readWebkitFileEntry(sources.webkitEntry);
    if (f && f.size > 0) candidates.push(f);
  }
  if (sources.fallbackFile && sources.fallbackFile.size > 0) {
    candidates.push(sources.fallbackFile);
  }
  return candidates;
}

async function resolveSingleFileSource(
  sources: {
    fileHandle?: FileSystemFileHandle | null;
    webkitEntry?: WebkitFileSystemEntryLike | null;
    fallbackFile?: File | null;
    eagerBufferPromise?: Promise<ArrayBuffer | null> | null;
    relativePath?: string;
  },
  options: ResolveExternalDropOptions
): Promise<{
  file: File | null;
  emptyName: string | null;
  recovered: boolean;
}> {
  const retryDelays = options.retryDelaysMs ?? DEFAULT_HYDRATION_DELAYS_MS;
  const stabilizeDelay = options.stabilizeDelayMs ?? DEFAULT_STABILIZE_DELAY_MS;

  // 1. Check eager buffer captured synchronously during drop (protects against rapid temp cleanup)
  if (sources.eagerBufferPromise && sources.fallbackFile) {
    const eagerBuf = await sources.eagerBufferPromise;
    if (
      eagerBuf &&
      eagerBuf.byteLength > 0 &&
      (sources.fallbackFile.size === 0 ||
        eagerBuf.byteLength === sources.fallbackFile.size)
    ) {
      return {
        file: makeInMemoryFile(
          eagerBuf,
          sources.fallbackFile.name,
          sources.fallbackFile.type,
          sources.fallbackFile.lastModified,
          sources.relativePath
        ),
        emptyName: null,
        recovered: false,
      };
    }
  }

  let currentFile = await readFreshFileFromSources(sources);
  if (!currentFile) {
    return { file: null, emptyName: null, recovered: false };
  }

  const fileName = currentFile.name || sources.fallbackFile?.name || 'arquivo';

  // 2. If already non-empty, read/snapshot <=16 MB files or verify readability for >16 MB files
  if (currentFile.size > 0) {
    if (currentFile.size <= EAGER_BUFFER_MAX_BYTES) {
      const buf = await safeReadArrayBuffer(currentFile);
      if (buf && buf.byteLength === currentFile.size) {
        return {
          file: makeInMemoryFile(
            buf,
            fileName,
            currentFile.type,
            currentFile.lastModified,
            sources.relativePath
          ),
          emptyName: null,
          recovered: false,
        };
      }
      // File may have been modified mid-read or stale: try alternate drop sources & fresh handle retry
      const candidates = await readAllNonEmptyCandidates(sources);
      for (const cand of candidates) {
        if (cand === currentFile) continue;
        const altBuf = await safeReadArrayBuffer(cand);
        if (altBuf && altBuf.byteLength === cand.size) {
          return {
            file: makeInMemoryFile(
              altBuf,
              fileName,
              cand.type,
              cand.lastModified,
              sources.relativePath
            ),
            emptyName: null,
            recovered: true,
          };
        }
      }
      if (sources.fileHandle || sources.webkitEntry) {
        await sleep(stabilizeDelay);
        const refreshed = await readFreshFileFromSources(sources);
        if (refreshed && refreshed.size > 0) {
          const retryBuf = await safeReadArrayBuffer(refreshed);
          if (retryBuf && retryBuf.byteLength === refreshed.size) {
            return {
              file: makeInMemoryFile(
                retryBuf,
                fileName,
                refreshed.type,
                refreshed.lastModified,
                sources.relativePath
              ),
              emptyName: null,
              recovered: true,
            };
          }
        }
      }
      if (options.recoverTempFile) {
        try {
          const recovered = await options.recoverTempFile(fileName);
          if (recovered && recovered.size > 0 && (await isBlobReadable(recovered))) {
            return {
              file: sources.relativePath
                ? attachRelativePath(recovered, sources.relativePath)
                : recovered,
              emptyName: null,
              recovered: true,
            };
          }
        } catch {
          // fall through
        }
      }
      // Could not read the declared bytes at all — refuse to hand a broken/0-byte file to disk writer
      return {
        file: null,
        emptyName: fileName,
        recovered: false,
      };
    }

    // Large file (> 16 MB): run a fast 1-byte readability probe before streaming to disk
    if (await isBlobReadable(currentFile)) {
      return {
        file: sources.relativePath
          ? attachRelativePath(currentFile, sources.relativePath)
          : currentFile,
        emptyName: null,
        recovered: false,
      };
    }

    // Primary large-file source failed readability probe: try alternate drop sources
    const altCandidates = await readAllNonEmptyCandidates(sources);
    for (const cand of altCandidates) {
      if (cand === currentFile) continue;
      if (await isBlobReadable(cand)) {
        return {
          file: sources.relativePath
            ? attachRelativePath(cand, sources.relativePath)
            : cand,
          emptyName: null,
          recovered: true,
        };
      }
    }

    // Retry reading fresh handle after a brief stabilization pause (e.g. WinRAR flushing large .rar)
    if (sources.fileHandle || sources.webkitEntry) {
      await sleep(stabilizeDelay);
      const refreshed = await readFreshFileFromSources(sources);
      if (refreshed && refreshed.size > 0 && (await isBlobReadable(refreshed))) {
        return {
          file: sources.relativePath
            ? attachRelativePath(refreshed, sources.relativePath)
            : refreshed,
          emptyName: null,
          recovered: true,
        };
      }
    }

    if (options.recoverTempFile) {
      try {
        const recovered = await options.recoverTempFile(fileName);
        if (recovered && recovered.size > 0 && (await isBlobReadable(recovered))) {
          return {
            file: sources.relativePath
              ? attachRelativePath(recovered, sources.relativePath)
              : recovered,
            emptyName: null,
            recovered: true,
          };
        }
      } catch {
        // fall through
      }
    }

    // Large file declared size > 0 yet could not be read at all: block rather than write a 0-byte ghost
    return {
      file: null,
      emptyName: fileName,
      recovered: false,
    };
  }

  // 3. Size is 0: try reading bytes anyway in case a virtual Blob/File hydrates lazily on read
  const lazyBuf = await safeReadArrayBuffer(currentFile);
  if (lazyBuf && lazyBuf.byteLength > 0) {
    return {
      file: makeInMemoryFile(
        lazyBuf,
        fileName,
        currentFile.type,
        currentFile.lastModified,
        sources.relativePath
      ),
      emptyName: null,
      recovered: true,
    };
  }

  // 4. First try a quick live handle re-read, then immediately invoke local server %TEMP% recovery
  // (before WinRAR cleans up %TEMP%\Rar$D*), and only do remaining handle retries if still empty.
  const tryReadStabilizedFromHandle = async (
    fresh: File
  ): Promise<{ file: File; recovered: boolean } | null> => {
    if (fresh.size <= 0) return null;
    await sleep(stabilizeDelay);
    const stabilized = (await readFreshFileFromSources(sources)) ?? fresh;
    if (stabilized.size <= EAGER_BUFFER_MAX_BYTES) {
      const buf = await safeReadArrayBuffer(stabilized);
      if (buf && buf.byteLength > 0) {
        return {
          file: makeInMemoryFile(
            buf,
            fileName,
            stabilized.type,
            stabilized.lastModified,
            sources.relativePath
          ),
          recovered: true,
        };
      }
    }
    return {
      file: sources.relativePath
        ? attachRelativePath(stabilized, sources.relativePath)
        : stabilized,
      recovered: true,
    };
  };

  if ((sources.fileHandle || sources.webkitEntry) && retryDelays.length > 0) {
    await sleep(retryDelays[0]);
    const quickFresh = await readFreshFileFromSources(sources);
    if (quickFresh) {
      currentFile = quickFresh;
      const hydrated = await tryReadStabilizedFromHandle(quickFresh);
      if (hydrated) {
        return { file: hydrated.file, emptyName: null, recovered: true };
      }
    }
  }

  // 5. Try local server %TEMP% archive-drop recovery immediately while WinRAR temp dir is still alive
  if (options.recoverTempFile) {
    try {
      const recovered = await options.recoverTempFile(fileName);
      if (recovered && recovered.size > 0) {
        const finalFile = sources.relativePath
          ? attachRelativePath(recovered, sources.relativePath)
          : recovered;
        return {
          file: finalFile,
          emptyName: null,
          recovered: true,
        };
      }
    } catch {
      // Ignore recovery failure and continue with remaining handle retries
    }
  }

  // 6. Remaining live handle / webkitEntry / local temp recovery retries
  if (sources.fileHandle || sources.webkitEntry || options.recoverTempFile) {
    for (const delayMs of retryDelays.slice(1)) {
      await sleep(delayMs);
      if (sources.fileHandle || sources.webkitEntry) {
        const fresh = await readFreshFileFromSources(sources);
        if (fresh) {
          currentFile = fresh;
          const hydrated = await tryReadStabilizedFromHandle(fresh);
          if (hydrated) {
            return { file: hydrated.file, emptyName: null, recovered: true };
          }
        }
      }
      if (options.recoverTempFile) {
        try {
          const recovered = await options.recoverTempFile(fileName);
          if (recovered && recovered.size > 0) {
            const finalFile = sources.relativePath
              ? attachRelativePath(recovered, sources.relativePath)
              : recovered;
            return {
              file: finalFile,
              emptyName: null,
              recovered: true,
            };
          }
        } catch {
          // Ignore and continue next attempt
        }
      }
    }
  }

  // 6. Still 0 bytes: decide whether this is a corrupt virtual archive drop or a genuinely empty text file
  if (isLikelyCorruptEmptyDrop(currentFile)) {
    return {
      file: null,
      emptyName: fileName,
      recovered: false,
    };
  }

  return {
    file: sources.relativePath
      ? attachRelativePath(currentFile, sources.relativePath)
      : currentFile,
    emptyName: null,
    recovered: false,
  };
}

async function collectFromDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  prefixPath: string,
  options: ResolveExternalDropOptions,
  outFiles: File[],
  held: HeldEmptyDrop[],
  emptyFiles: Map<File, DropSources>,
  counter: { recovered: number }
): Promise<void> {
  const iterable = dirHandle as FileSystemDirectoryHandle & {
    values: () => AsyncIterableIterator<FileSystemHandle>;
  };

  let children: FileSystemHandle[] = [];
  const readChildren = async (): Promise<FileSystemHandle[]> => {
    const list: FileSystemHandle[] = [];
    for await (const child of iterable.values()) {
      list.push(child);
    }
    return list;
  };

  children = await readChildren();
  // If a dragged folder from WinRAR starts empty while extracting, wait briefly and re-list
  if (children.length === 0) {
    const retryDelays = options.retryDelaysMs ?? DEFAULT_HYDRATION_DELAYS_MS;
    for (const delayMs of retryDelays.slice(0, 3)) {
      await sleep(delayMs);
      children = await readChildren();
      if (children.length > 0) break;
    }
  }

  const validChildren = children.filter(
    (c) => c.name !== '.DS_Store' && c.name !== 'Thumbs.db'
  );
  const childFiles = validChildren.filter((c) => c.kind === 'file');
  const childDirs = validChildren.filter((c) => c.kind === 'directory');

  if (childFiles.length > 0) {
    await runConcurrentPool(childFiles, 8, async (child) => {
      const relPath = prefixPath ? `${prefixPath}/${child.name}` : child.name;
      const sources: DropSources = { fileHandle: child as FileSystemFileHandle, relativePath: relPath };
      const res = await resolveSingleFileSource(sources, options);
      if (res.recovered) counter.recovered += 1;
      if (res.file) {
        outFiles.push(res.file);
        if (res.file.size === 0) emptyFiles.set(res.file, sources);
      } else if (res.emptyName) {
        held.push(holdDrop(sources, res.emptyName, null, options));
      }
    });
  }

  if (childDirs.length > 0) {
    await runConcurrentPool(childDirs, 4, async (child) => {
      const relPath = prefixPath ? `${prefixPath}/${child.name}` : child.name;
      await collectFromDirectoryHandle(
        child as FileSystemDirectoryHandle,
        relPath,
        options,
        outFiles,
        held,
        emptyFiles,
        counter
      );
    });
  }
}

async function collectFromWebkitDirectoryEntry(
  dirEntry: WebkitFileSystemEntryLike,
  prefixPath: string,
  options: ResolveExternalDropOptions,
  outFiles: File[],
  held: HeldEmptyDrop[],
  emptyFiles: Map<File, DropSources>,
  counter: { recovered: number }
): Promise<void> {
  let children = await readAllWebkitDirectoryEntries(dirEntry);
  if (children.length === 0) {
    const retryDelays = options.retryDelaysMs ?? DEFAULT_HYDRATION_DELAYS_MS;
    for (const delayMs of retryDelays.slice(0, 3)) {
      await sleep(delayMs);
      children = await readAllWebkitDirectoryEntries(dirEntry);
      if (children.length > 0) break;
    }
  }

  const validChildren = children.filter(
    (c) => c.name !== '.DS_Store' && c.name !== 'Thumbs.db'
  );
  const childFiles = validChildren.filter((c) => c.isFile);
  const childDirs = validChildren.filter((c) => c.isDirectory);

  if (childFiles.length > 0) {
    await runConcurrentPool(childFiles, 8, async (child) => {
      const relPath = prefixPath ? `${prefixPath}/${child.name}` : child.name;
      const sources: DropSources = { webkitEntry: child, relativePath: relPath };
      const res = await resolveSingleFileSource(sources, options);
      if (res.recovered) counter.recovered += 1;
      if (res.file) {
        outFiles.push(res.file);
        if (res.file.size === 0) emptyFiles.set(res.file, sources);
      } else if (res.emptyName) {
        held.push(holdDrop(sources, res.emptyName, null, options));
      }
    });
  }

  if (childDirs.length > 0) {
    await runConcurrentPool(childDirs, 4, async (child) => {
      const relPath = prefixPath ? `${prefixPath}/${child.name}` : child.name;
      await collectFromWebkitDirectoryEntry(
        child,
        relPath,
        options,
        outFiles,
        held,
        emptyFiles,
        counter
      );
    });
  }
}

type DropSources = Parameters<typeof resolveSingleFileSource>[0];

/**
 * A dropped file that is still empty. With a password-protected archive the
 * tool only asks for the password after the drop, so the content can show up
 * long after the normal retries are over.
 */
export interface HeldEmptyDrop {
  name: string;
  relativePath?: string;
  /** Set when an empty file may be legitimate (text, unknown type); null for formats that cannot be empty. */
  emptyFile: File | null;
  /** Reads the sources again; null while still empty. */
  reread: () => Promise<File | null>;
  canReread: boolean;
}

function holdDrop(
  sources: DropSources,
  name: string,
  emptyFile: File | null,
  options: ResolveExternalDropOptions
): HeldEmptyDrop {
  return {
    name,
    relativePath: sources.relativePath,
    emptyFile,
    canReread: Boolean(sources.fileHandle || sources.webkitEntry || (!emptyFile && options.recoverTempFile)),
    reread: async () => {
      let file = await readFreshFileFromSources(sources);
      // The temp-folder search matches by name only: never use it for a file
      // that may really be empty, it could bring someone else's content.
      if ((!file || file.size === 0) && !emptyFile && options.recoverTempFile) {
        file = await options.recoverTempFile(name).catch(() => null);
      }
      return file && file.size > 0 ? file : null;
    },
  };
}

/** Waits for held drops to receive their content (someone typing an archive password). */
export async function waitForHeldDrops(
  held: HeldEmptyDrop[],
  options: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal } = {}
): Promise<{ recovered: { file: File; relativePath?: string }[]; stillEmpty: HeldEmptyDrop[] }> {
  const { timeoutMs = 90_000, intervalMs = 1000, signal } = options;
  const recovered: { file: File; relativePath?: string }[] = [];
  let pending = held.filter((h) => h.canReread);
  const stillEmpty = held.filter((h) => !h.canReread);
  const lastSize = new Map<HeldEmptyDrop, number>();
  const deadline = Date.now() + timeoutMs;

  while (pending.length > 0 && Date.now() < deadline && !signal?.aborted) {
    await sleep(intervalMs);
    const next: HeldEmptyDrop[] = [];
    for (const item of pending) {
      const file = await item.reread().catch(() => null);
      // Same size twice in a row: the archive tool has finished writing.
      if (file && lastSize.get(item) === file.size) {
        const buf = file.size <= EAGER_BUFFER_MAX_BYTES ? await safeReadArrayBuffer(file) : null;
        const stable = buf
          ? makeInMemoryFile(buf, item.name, file.type, file.lastModified, item.relativePath)
          : item.relativePath
            ? attachRelativePath(file, item.relativePath)
            : file;
        recovered.push({ file: stable, relativePath: item.relativePath });
        continue;
      }
      if (file) lastSize.set(item, file.size);
      next.push(item);
    }
    pending = next;
  }

  return { recovered, stillEmpty: [...stillEmpty, ...pending] };
}

/**
 * Resolves a synchronously captured external drop payload into importable files and folders,
 * handling WinRAR / 7-Zip delayed extraction, dragged folders, and corrupt 0-byte shell stubs.
 */
export async function resolveExternalDropPayload(
  payload: CapturedExternalDrop,
  options: ResolveExternalDropOptions = {}
): Promise<ResolvedExternalDrop> {
  const files: File[] = [];
  const folderFiles: File[] = [];
  const held: HeldEmptyDrop[] = [];
  const emptyFiles = new Map<File, DropSources>();
  const counter = { recovered: 0 };

  await runConcurrentPool(payload.items, 6, async (item) => {
    const handle = item.handlePromise ? await item.handlePromise : null;

    if (handle?.kind === 'directory') {
      await collectFromDirectoryHandle(
        handle as FileSystemDirectoryHandle,
        handle.name,
        options,
        folderFiles,
        held,
        emptyFiles,
        counter
      );
      return;
    }

    if (item.webkitEntry?.isDirectory) {
      await collectFromWebkitDirectoryEntry(
        item.webkitEntry,
        item.webkitEntry.name,
        options,
        folderFiles,
        held,
        emptyFiles,
        counter
      );
      return;
    }

    const sources: DropSources = {
      fileHandle:
        handle?.kind === 'file' ? (handle as FileSystemFileHandle) : null,
      webkitEntry: item.webkitEntry,
      fallbackFile: item.fallbackFile,
      eagerBufferPromise: item.eagerBufferPromise,
    };
    const res = await resolveSingleFileSource(sources, options);
    if (res.recovered) counter.recovered += 1;
    if (res.file) {
      files.push(res.file);
      if (res.file.size === 0) emptyFiles.set(res.file, sources);
    } else if (res.emptyName) {
      held.push(holdDrop(sources, res.emptyName, null, options));
    }
  });

  // Empty files among files with content are real (__init__.py, .gitkeep).
  // When *everything* arrived empty, it is most likely an archive that has not
  // been extracted yet: hold it instead of writing ghost files.
  if (![...files, ...folderFiles].some((f) => f.size > 0)) {
    for (const list of [files, folderFiles]) {
      for (const file of list.splice(0)) {
        const sources = emptyFiles.get(file);
        if (sources) held.push(holdDrop(sources, file.name, file, options));
        else list.push(file);
      }
    }
  }

  return {
    files,
    folderFiles,
    emptyArchiveDrops: held.map((h) => h.relativePath ?? h.name),
    held,
    recoveredCount: counter.recovered,
  };
}
