import type { ExtendedFileSystemDirectoryHandle, LocalEntry } from '../types/files';

export interface FolderSizeInfo {
  bytes: number;
  fileCount: number;
  folderCount: number;
  /** True when computed directly from the handle or complete recursive index. */
  exact: boolean;
}

/**
 * Computes folder sizes and descendant counts instantaneously from an already-indexed
 * flat entry list without touching the disk.
 */
export function calculateFolderStatsFromIndex(
  indexedEntries: readonly LocalEntry[],
  targetFolderPaths?: readonly string[]
): Map<string, FolderSizeInfo> {
  const result = new Map<string, FolderSizeInfo>();
  const targetSet =
    targetFolderPaths && targetFolderPaths.length > 0
      ? new Set(targetFolderPaths.map((p) => p.replace(/^\/+|\/+$/g, '')))
      : null;

  if (targetSet) {
    for (const p of targetSet) {
      result.set(p, { bytes: 0, fileCount: 0, folderCount: 0, exact: true });
    }
  }

  for (const entry of indexedEntries) {
    const cleanPath = entry.path.replace(/^\/+|\/+$/g, '');
    if (!cleanPath || cleanPath.startsWith('.localdrive_trash')) continue;

    if (entry.kind === 'directory' && !targetSet && !result.has(cleanPath)) {
      result.set(cleanPath, { bytes: 0, fileCount: 0, folderCount: 0, exact: true });
    }

    const parts = cleanPath.split('/');
    // Credit every ancestor folder along the entry's path
    let acc = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i];
      if (targetSet && !targetSet.has(acc)) continue;
      let stats = result.get(acc);
      if (!stats) {
        stats = { bytes: 0, fileCount: 0, folderCount: 0, exact: true };
        result.set(acc, stats);
      }
      if (entry.kind === 'file') {
        stats.bytes += entry.size || 0;
        stats.fileCount += 1;
      } else {
        stats.folderCount += 1;
      }
    }
  }

  return result;
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Traverses a single FileSystemDirectoryHandle asynchronously in non-blocking
 * chunks (yielding every `yieldEvery` items so the UI stays responsive at 60fps).
 */
export async function calculateDirectoryHandleStats(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  options: {
    signal?: AbortSignal;
    yieldEvery?: number;
    maxDepth?: number;
    onProgress?: (stats: FolderSizeInfo) => void;
  } = {}
): Promise<FolderSizeInfo> {
  const { signal, yieldEvery = 40, maxDepth = 16, onProgress } = options;
  const stats: FolderSizeInfo = {
    bytes: 0,
    fileCount: 0,
    folderCount: 0,
    exact: true,
  };

  let visited = 0;

  async function walk(
    handle: ExtendedFileSystemDirectoryHandle,
    depth: number
  ): Promise<void> {
    if (signal?.aborted) return;
    if (depth > maxDepth) {
      stats.exact = false;
      return;
    }

    const iterable = handle as unknown as {
      values: () => AsyncIterable<FileSystemFileHandle | FileSystemDirectoryHandle>;
    };

    try {
      for await (const child of iterable.values()) {
        if (signal?.aborted) return;
        if (child.name === '.localdrive_trash') continue;

        visited += 1;
        if (child.kind === 'file') {
          try {
            const file = await (child as FileSystemFileHandle).getFile();
            stats.bytes += file.size || 0;
            stats.fileCount += 1;
          } catch {
            // Skip unreadable system/locked files gracefully
          }
        } else {
          stats.folderCount += 1;
          await walk(child as ExtendedFileSystemDirectoryHandle, depth + 1);
        }

        if (visited % yieldEvery === 0) {
          onProgress?.({ ...stats });
          await yieldToMainThread();
        }
      }
    } catch {
      stats.exact = false;
    }
  }

  await walk(dirHandle, 0);
  return stats;
}

/**
 * Calculates sizes for a batch of folder entries on demand, yielding between folders
 * and reporting incremental progress so each row fills in live without freezing the UI.
 */
export async function calculateFoldersStatsBatch(
  folders: readonly LocalEntry[],
  options: {
    signal?: AbortSignal;
    onFolderComputed?: (path: string, info: FolderSizeInfo) => void;
  } = {}
): Promise<Map<string, FolderSizeInfo>> {
  const { signal, onFolderComputed } = options;
  const map = new Map<string, FolderSizeInfo>();

  for (const folder of folders) {
    if (signal?.aborted) break;
    if (folder.kind !== 'directory') continue;
    const handle = folder.handle as ExtendedFileSystemDirectoryHandle | undefined;
    if (!handle || handle.kind !== 'directory') continue;

    const info = await calculateDirectoryHandleStats(handle, {
      signal,
      onProgress: (partial) => onFolderComputed?.(folder.path, partial),
    });
    if (signal?.aborted) break;
    map.set(folder.path, info);
    onFolderComputed?.(folder.path, info);
    await yieldToMainThread();
  }

  return map;
}

/** Formats concise item count text for a folder's metadata (e.g. "12 itens"). */
export function formatFolderItemCount(info: FolderSizeInfo): string {
  const total = info.fileCount + info.folderCount;
  if (total === 0) return 'Vazia';
  return total === 1 ? '1 item' : `${total} itens`;
}
