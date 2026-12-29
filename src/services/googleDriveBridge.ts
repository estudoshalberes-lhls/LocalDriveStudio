import type {
  ExtendedFileSystemDirectoryHandle,
  FallbackTree,
  LocalEntry,
  NewFileType,
} from '../types/files';
import {
  createFolderInDirectory,
  generateInitialFileContent,
  readEntryFile,
  resolveDirectoryByPath,
  writeNewBinaryFileInDirectory,
} from './fileSystem';
import { runConcurrentPool } from './transferEngine';
import {
  downloadDriveFileBlob,
  isDriveFolder,
  isGoogleWorkspaceDoc,
  listDriveFiles,
  type DriveFile,
} from './googleDriveApi';
import type { DrivePendingUploadItem } from './googleDriveSession';
import {
  resolveExternalDropPayload,
  type CapturedExternalDrop,
} from '../utils/externalDrop';
import {
  classifyFile,
  getExtension,
  guessMimeType,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from '../utils/fileHelpers';
import {
  getCachedDriveMediaFile,
  putCachedDriveMediaFile,
} from './driveMediaCache';
import { compareNames } from '../utils/compareNames';

export const GDRIVE_PATH_PREFIX = 'gdrive://';

export function isDriveLocalEntryPath(path?: string | null): boolean {
  return typeof path === 'string' && path.startsWith(GDRIVE_PATH_PREFIX);
}

/**
 * Recursively collects File objects (with preserved relativePath) from a local
 * FileSystemDirectoryHandle so folders dropped onto Google Drive keep their structure.
 */
async function collectFilesFromLocalDirHandle(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  prefix: string,
  out: DrivePendingUploadItem[]
): Promise<void> {
  const iterable = dirHandle as ExtendedFileSystemDirectoryHandle & {
    values: () => AsyncIterableIterator<FileSystemHandle>;
  };

  for await (const child of iterable.values()) {
    if (child.name === '.DS_Store' || child.name === 'Thumbs.db') continue;
    const rel = prefix ? `${prefix}/${child.name}` : child.name;
    if (child.kind === 'file') {
      try {
        const file = await (child as FileSystemFileHandle).getFile();
        out.push({ file, relativePath: rel });
      } catch {
        // Skip unreadable entries
      }
    } else if (child.kind === 'directory') {
      await collectFilesFromLocalDirHandle(
        child as ExtendedFileSystemDirectoryHandle,
        rel,
        out
      );
    }
  }
}

/**
 * Converts Local HD entries (files AND nested directories) into upload items
 * ready for the Google Drive confirmation upload modal.
 */
export async function collectUploadItemsFromLocalEntries(
  entries: LocalEntry[],
  rootHandle: ExtendedFileSystemDirectoryHandle | null,
  fallbackTree: FallbackTree | null
): Promise<DrivePendingUploadItem[]> {
  const out: DrivePendingUploadItem[] = [];

  for (const entry of entries) {
    if (entry.kind === 'file') {
      try {
        const file = await readEntryFile(entry);
        out.push({ file });
      } catch {
        // Ignore unreadable file
      }
      continue;
    }

    // Directory entry: walk recursively
    if (entry.handle && entry.handle.kind === 'directory') {
      await collectFilesFromLocalDirHandle(
        entry.handle as ExtendedFileSystemDirectoryHandle,
        entry.name,
        out
      );
    } else if (rootHandle) {
      try {
        const dir = await resolveDirectoryByPath(rootHandle, entry.path);
        await collectFilesFromLocalDirHandle(dir, entry.name, out);
      } catch {
        // Ignore missing dir
      }
    } else if (fallbackTree) {
      const prefix = `${entry.path}/`;
      for (const candidate of fallbackTree.allEntries) {
        if (
          candidate.kind === 'file' &&
          candidate.fallbackFile &&
          candidate.path.startsWith(prefix)
        ) {
          const tail = candidate.path.slice(prefix.length);
          out.push({
            file: candidate.fallbackFile,
            relativePath: `${entry.name}/${tail}`,
          });
        }
      }
    }
  }

  return out;
}

/**
 * Resolves a synchronously captured OS drag-and-drop payload (files + nested folders)
 * into DrivePendingUploadItem[] ready for explicit confirmation.
 */
export async function collectUploadItemsFromExternalDrop(
  captured: CapturedExternalDrop,
  options?: {
    recoverTempFile?: (fileName: string) => Promise<File | null>;
  }
): Promise<{
  items: DrivePendingUploadItem[];
  emptyArchiveDrops: string[];
}> {
  const resolved = await resolveExternalDropPayload(captured, {
    recoverTempFile: options?.recoverTempFile,
  });
  const items: DrivePendingUploadItem[] = [];

  for (const file of resolved.files) {
    items.push({ file });
  }
  for (const file of resolved.folderFiles) {
    const rel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    items.push({ file, relativePath: rel });
  }

  return {
    items,
    emptyArchiveDrops: resolved.emptyArchiveDrops,
  };
}

/**
 * Generates a real blank .docx, .xlsx, .csv, .md, or .txt File for creating
 * new documents directly inside Google Drive.
 */
export async function createBlankFileForDrive(
  fileType: NewFileType,
  rawName: string
): Promise<File> {
  const trimmed = rawName.trim() || 'Novo_Arquivo';
  const expectedExt = `.${fileType}`;
  const fileName = trimmed.toLowerCase().endsWith(expectedExt)
    ? trimmed
    : `${trimmed}${expectedExt}`;
  const title = fileName.slice(0, fileName.length - expectedExt.length);
  const content = await generateInitialFileContent(fileType, title, 'blank');
  const mimeType = guessMimeType(fileName);
  const blobPart: BlobPart =
    content instanceof Blob
      ? content
      : content instanceof Uint8Array
        ? content.slice().buffer
        : String(content);
  return new File([blobPart], fileName, {
    type: mimeType,
    lastModified: Date.now(),
  });
}

/**
 * Downloads a Google Drive file (or exports Google Docs/Sheets/Slides to an
 * editable format) and materializes it as a LocalEntry with `fallbackFile`,
 * allowing EVERY native editor, media player, and studio tool to open it.
 */
export async function materializeDriveFileAsLocalEntry(
  token: string,
  driveFile: DriveFile,
  parentPathLabel = 'Google Drive'
): Promise<{
  entry: LocalEntry;
  exportedFromWorkspace: boolean;
}> {
  if (isDriveFolder(driveFile)) {
    throw new Error('Pastas não podem ser abertas como arquivo.');
  }

  const exportedFromWorkspace = isGoogleWorkspaceDoc(driveFile.mimeType);
  const { blob, filename, mimeType } = await downloadDriveFileBlob(
    token,
    driveFile
  );

  const modifiedMs = driveFile.modifiedTime
    ? Date.parse(driveFile.modifiedTime) || Date.now()
    : Date.now();

  const file = new File([blob], filename, {
    type: mimeType || guessMimeType(filename),
    lastModified: modifiedMs,
  });

  const ext = getExtension(filename);
  const { category, editorKind } = classifyFile(filename, 'file');

  const entry: LocalEntry = {
    path: `${GDRIVE_PATH_PREFIX}${driveFile.id}/${filename}`,
    parentPath: parentPathLabel,
    name: filename,
    kind: 'file',
    extension: ext,
    category,
    editorKind,
    size: file.size,
    lastModified: modifiedMs,
    mimeType: file.type || mimeType || guessMimeType(filename),
    fallbackFile: file,
    driveFileId: driveFile.id,
    externalThumbnailUrl: driveFile.thumbnailLink ?? null,
  };

  return { entry, exportedFromWorkspace };
}

/**
 * Recursively downloads Google Drive files and folders into a connected Local HD
 * directory, exporting Google Docs/Sheets/Slides to standard Office files.
 */
export async function downloadDriveFilesToLocalDirectory(opts: {
  token: string;
  driveFiles: DriveFile[];
  destRootHandle: ExtendedFileSystemDirectoryHandle;
  destDirPath: string;
  onProgress?: (done: number, total: number, currentName: string) => void;
}): Promise<{ savedCount: number; folderCount: number }> {
  const { token, driveFiles, destRootHandle, destDirPath, onProgress } = opts;

  type DownloadTask =
    | {
        kind: 'folder';
        folder: DriveFile;
        targetDirPath: string;
      }
    | {
        kind: 'file';
        file: DriveFile;
        targetDirPath: string;
      };

  const tasks: DownloadTask[] = [];

  const collectFolderChildren = async (
    folder: DriveFile,
    parentPath: string
  ) => {
    const cleanName = folder.name.replace(/[<>:"/\\|?*]/g, '_').trim() || 'Pasta';
    const nextPath = parentPath ? `${parentPath}/${cleanName}` : cleanName;
    tasks.push({ kind: 'folder', folder, targetDirPath: nextPath });

    let pageToken: string | undefined;
    do {
      const res = await listDriveFiles(token, {
        section: 'my-drive',
        folderId: folder.id,
        pageSize: 100,
        pageToken,
      });
      for (const child of res.files) {
        if (child.trashed) continue;
        if (isDriveFolder(child)) {
          await collectFolderChildren(child, nextPath);
        } else {
          tasks.push({ kind: 'file', file: child, targetDirPath: nextPath });
        }
      }
      pageToken = res.nextPageToken;
    } while (pageToken);
  };

  for (const item of driveFiles) {
    if (isDriveFolder(item)) {
      await collectFolderChildren(item, destDirPath);
    } else {
      tasks.push({ kind: 'file', file: item, targetDirPath: destDirPath });
    }
  }

  const fileTasks = tasks.filter(
    (t): t is Extract<DownloadTask, { kind: 'file' }> => t.kind === 'file'
  );
  const total = Math.max(1, fileTasks.length);
  let savedCount = 0;
  let folderCount = 0;

  const dirHandleCache = new Map<string, ExtendedFileSystemDirectoryHandle>();
  const baseHandle = await resolveDirectoryByPath(destRootHandle, destDirPath);
  dirHandleCache.set(destDirPath, baseHandle);

  const ensureLocalDir = async (
    targetPath: string
  ): Promise<ExtendedFileSystemDirectoryHandle> => {
    const cached = dirHandleCache.get(targetPath);
    if (cached) return cached;
    const parts = targetPath.split('/').filter(Boolean);
    let current = destRootHandle;
    let built = '';
    for (const seg of parts) {
      const next = built ? `${built}/${seg}` : seg;
      const hit = dirHandleCache.get(next);
      if (hit) {
        current = hit;
      } else {
        await createFolderInDirectory(current, built, seg);
        current = await current.getDirectoryHandle(seg, { create: true });
        dirHandleCache.set(next, current);
      }
      built = next;
    }
    return current;
  };

  for (const task of tasks) {
    if (task.kind === 'folder') {
      await ensureLocalDir(task.targetDirPath);
      folderCount += 1;
    }
  }

  const downloadResults = await runConcurrentPool(
    fileTasks,
    3,
    async (task) => {
      onProgress?.(savedCount, total, task.file.name);
      const { blob, filename } = await downloadDriveFileBlob(token, task.file);
      const dirHandle = await ensureLocalDir(task.targetDirPath);
      await writeNewBinaryFileInDirectory(
        dirHandle,
        task.targetDirPath,
        filename,
        blob
      );
      savedCount += 1;
      onProgress?.(savedCount, total, filename);
    }
  );

  for (const res of downloadResults) {
    if (res.status === 'rejected') {
      throw res.reason;
    }
  }

  return { savedCount, folderCount };
}

const SUBTITLE_EXTS = new Set(['srt', 'vtt', 'ass', 'ssa']);
const PLAYLIST_EXTS = new Set(['m3u', 'm3u8']);

export interface DriveMediaSubfolder {
  id: string;
  name: string;
  path: string;
}

export interface DriveMediaScopeResult {
  folderId: string;
  folderName: string;
  entries: LocalEntry[];
  allFiles: LocalEntry[];
  playlistFiles: LocalEntry[];
  subfolders: DriveMediaSubfolder[];
}

/**
 * Recursively lists audio or video files (plus companion subtitles / playlists)
 * inside a linked Google Drive folder and maps them to lazy LocalEntry items
 * preserving subfolder paths so VideoLibrary and MusicLibrary organize them
 * identically to local HD folders.
 */
export async function listDriveFolderMediaScope(opts: {
  getToken: () => string | null;
  folderId: string;
  folderName: string;
  kind: 'video' | 'music' | 'photo';
  maxDepth?: number;
  maxFiles?: number;
}): Promise<DriveMediaScopeResult> {
  const {
    getToken,
    folderId,
    folderName,
    kind,
    maxDepth = 5,
    maxFiles = 2000,
  } = opts;

  const token = getToken();
  if (!token) {
    throw new Error('Conecte sua conta do Google Drive primeiro.');
  }

  const allFiles: LocalEntry[] = [];
  const entries: LocalEntry[] = [];
  const playlistFiles: LocalEntry[] = [];
  const subfolders: DriveMediaSubfolder[] = [];
  const visitedFolders = new Set<string>();

  const toLazyLocalEntry = (
    driveFile: DriveFile,
    parentPath: string,
    parentFolderId: string
  ): LocalEntry => {
    const cleanName = driveFile.name.trim() || 'Arquivo';
    const relPath = parentPath ? `${parentPath}/${cleanName}` : cleanName;
    const ext = getExtension(cleanName);
    const { category, editorKind } = classifyFile(cleanName, 'file');
    const modifiedMs = driveFile.modifiedTime
      ? Date.parse(driveFile.modifiedTime) || Date.now()
      : Date.now();
    const size = driveFile.size ? Number(driveFile.size) || 0 : 0;

    return {
      path: `${GDRIVE_PATH_PREFIX}${driveFile.id}/${relPath}`,
      parentPath,
      name: cleanName,
      kind: 'file',
      extension: ext,
      category,
      editorKind,
      size,
      lastModified: modifiedMs,
      mimeType: driveFile.mimeType || guessMimeType(cleanName),
      driveFileId: driveFile.id,
      driveParentId: driveFile.parents?.[0] ?? parentFolderId,
      externalThumbnailUrl: driveFile.thumbnailLink ?? null,
      externalFileLoader: async () => {
        const cached = await getCachedDriveMediaFile(
          driveFile.id,
          size,
          modifiedMs
        );
        if (cached) {
          return cached;
        }
        const liveToken = getToken();
        if (!liveToken) {
          throw new Error(
            'Sessão do Google Drive desconectada. Conecte novamente para reproduzir.'
          );
        }
        const { blob, filename, mimeType } = await downloadDriveFileBlob(
          liveToken,
          driveFile
        );
        const downloaded = new File([blob], filename || cleanName, {
          type: mimeType || driveFile.mimeType || guessMimeType(cleanName),
          lastModified: modifiedMs,
        });
        void putCachedDriveMediaFile(driveFile.id, downloaded, size, modifiedMs);
        return downloaded;
      },
    };
  };

  const walkFolder = async (
    currentFolderId: string,
    parentPath: string,
    depth: number
  ): Promise<void> => {
    if (visitedFolders.has(currentFolderId) || allFiles.length >= maxFiles) {
      return;
    }
    visitedFolders.add(currentFolderId);

    const liveToken = getToken();
    if (!liveToken) return;

    const childFolders: { id: string; nextPath: string }[] = [];
    let pageToken: string | undefined;

    do {
      const res = await listDriveFiles(liveToken, {
        section: 'my-drive',
        folderId: currentFolderId,
        pageSize: 100,
        pageToken,
      });

      for (const item of res.files) {
        if (item.trashed) continue;
        if (isDriveFolder(item)) {
          if (depth < maxDepth) {
            const cleanSub = item.name.trim() || 'Pasta';
            const nextPath = parentPath ? `${parentPath}/${cleanSub}` : cleanSub;
            childFolders.push({ id: item.id, nextPath });
            subfolders.push({ id: item.id, name: cleanSub, path: nextPath });
          }
          continue;
        }

        if (allFiles.length >= maxFiles) break;
        const ext = getExtension(item.name).toLowerCase();
        const isTargetMedia =
          kind === 'video'
            ? isVideoExtension(ext)
            : kind === 'photo'
              ? isImageExtension(ext) || Boolean(item.mimeType?.startsWith('image/'))
              : isAudioExtension(ext);
        const isCompanion =
          kind === 'video'
            ? SUBTITLE_EXTS.has(ext)
            : kind === 'music'
              ? PLAYLIST_EXTS.has(ext)
              : false;

        if (!isTargetMedia && !isCompanion) continue;

        const localEntry = toLazyLocalEntry(item, parentPath, currentFolderId);
        allFiles.push(localEntry);
        if (isTargetMedia) {
          entries.push(localEntry);
        } else if (kind === 'music' && PLAYLIST_EXTS.has(ext)) {
          playlistFiles.push(localEntry);
        }
      }

      pageToken = res.nextPageToken;
    } while (pageToken && allFiles.length < maxFiles);

    for (const sub of childFolders) {
      if (allFiles.length >= maxFiles) break;
      await walkFolder(sub.id, sub.nextPath, depth + 1);
    }
  };

  await walkFolder(folderId, '', 0);

  if (kind === 'photo') {
    entries.sort((a, b) => b.lastModified - a.lastModified);
  } else {
    entries.sort((a, b) =>
      compareNames(a.name, b.name)
    );
  }

  return {
    folderId,
    folderName,
    entries,
    allFiles,
    playlistFiles,
    subfolders,
  };
}
