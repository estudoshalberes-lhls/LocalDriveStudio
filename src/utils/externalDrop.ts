import { getExtension, guessMimeType } from './fileHelpers';
import { runConcurrentPool } from '../services/transferEngine';

/** Maximum file size (4 MB) to eagerly snapshot in memory during drop so OS temp cleanup cannot break tiny writes without double-copying large Explorer files. */
const EAGER_BUFFER_MAX_BYTES = 4 * 1024 * 1024;

/** Retry delays (ms) when a dropped file/folder starts at 0 bytes (e.g. WinRAR / 7-Zip delayed extraction). */
const DEFAULT_HYDRATION_DELAYS_MS = [120, 220, 350, 500, 700];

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
      fallbackFile.size <= EAGER_BUFFER_MAX_BYTES
    ) {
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
      const eagerBufferPromise =
        file.size > 0 && file.size <= EAGER_BUFFER_MAX_BYTES
          ? safeReadArrayBuffer(file)
          : null;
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
  if (sources.fileHandle) {
    try {
      return await sources.fileHandle.getFile();
    } catch {
      // fall through
    }
  }
  if (sources.webkitEntry?.isFile) {
    const f = await readWebkitFileEntry(sources.webkitEntry);
    if (f) return f;
  }
  return sources.fallbackFile ?? null;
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
    if (eagerBuf && eagerBuf.byteLength > 0) {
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

  // 2. If already non-empty, read/snapshot small-to-medium files or keep live stream for large files
  if (currentFile.size > 0) {
    if (currentFile.size <= EAGER_BUFFER_MAX_BYTES) {
      const buf = await safeReadArrayBuffer(currentFile);
      if (buf && buf.byteLength > 0) {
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
      // File may have been modified mid-read (e.g. WinRAR still flushing): re-fetch fresh handle
      if (sources.fileHandle || sources.webkitEntry) {
        await sleep(stabilizeDelay);
        const refreshed = await readFreshFileFromSources(sources);
        if (refreshed && refreshed.size > 0) {
          const retryBuf = await safeReadArrayBuffer(refreshed);
          if (retryBuf && retryBuf.byteLength > 0) {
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
    }
    return {
      file: sources.relativePath
        ? attachRelativePath(currentFile, sources.relativePath)
        : currentFile,
      emptyName: null,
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

  // 6. Remaining live handle / webkitEntry retries (for environments without local server)
  if (sources.fileHandle || sources.webkitEntry) {
    for (const delayMs of retryDelays.slice(1)) {
      await sleep(delayMs);
      const fresh = await readFreshFileFromSources(sources);
      if (!fresh) continue;
      currentFile = fresh;
      const hydrated = await tryReadStabilizedFromHandle(fresh);
      if (hydrated) {
        return { file: hydrated.file, emptyName: null, recovered: true };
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
  emptyArchiveDrops: string[],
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
      const res = await resolveSingleFileSource(
        {
          fileHandle: child as FileSystemFileHandle,
          relativePath: relPath,
        },
        options
      );
      if (res.recovered) counter.recovered += 1;
      if (res.file) outFiles.push(res.file);
      else if (res.emptyName) emptyArchiveDrops.push(relPath);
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
        emptyArchiveDrops,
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
  emptyArchiveDrops: string[],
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
      const res = await resolveSingleFileSource(
        {
          webkitEntry: child,
          relativePath: relPath,
        },
        options
      );
      if (res.recovered) counter.recovered += 1;
      if (res.file) outFiles.push(res.file);
      else if (res.emptyName) emptyArchiveDrops.push(relPath);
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
        emptyArchiveDrops,
        counter
      );
    });
  }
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
  const emptyArchiveDrops: string[] = [];
  const counter = { recovered: 0 };

  await runConcurrentPool(payload.items, 6, async (item) => {
    const handle = item.handlePromise ? await item.handlePromise : null;

    if (handle?.kind === 'directory') {
      await collectFromDirectoryHandle(
        handle as FileSystemDirectoryHandle,
        handle.name,
        options,
        folderFiles,
        emptyArchiveDrops,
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
        emptyArchiveDrops,
        counter
      );
      return;
    }

    const res = await resolveSingleFileSource(
      {
        fileHandle:
          handle?.kind === 'file' ? (handle as FileSystemFileHandle) : null,
        webkitEntry: item.webkitEntry,
        fallbackFile: item.fallbackFile,
        eagerBufferPromise: item.eagerBufferPromise,
      },
      options
    );
    if (res.recovered) counter.recovered += 1;
    if (res.file) {
      files.push(res.file);
    } else if (res.emptyName) {
      emptyArchiveDrops.push(res.emptyName);
    }
  });

  return {
    files,
    folderFiles,
    emptyArchiveDrops,
    recoveredCount: counter.recovered,
  };
}
