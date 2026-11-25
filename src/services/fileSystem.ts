import { Document, Packer, Paragraph } from 'docx';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type {
  ExtendedFileSystemDirectoryHandle,
  ExtendedFileSystemFileHandle,
  FallbackTree,
  LocalEntry,
  NewFileType,
} from '../types/files';
import {
  classifyFile,
  getExtension,
  guessMimeType,
  validateEntryName,
} from '../utils/fileHelpers';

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

export async function resolveDirectoryByPath(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  relativePath: string
): Promise<ExtendedFileSystemDirectoryHandle> {
  if (!relativePath) return rootHandle;
  const segments = relativePath.split('/').filter(Boolean);
  let current = rootHandle;
  for (const segment of segments) {
    current = await current.getDirectoryHandle(segment);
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

async function buildEntryFromHandle(
  handle: ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle,
  parentPath: string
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
  let mimeType = guessMimeType(handle.name);
  try {
    const file = await readFileWithTimeout(handle, 2000);
    size = file.size;
    lastModified = file.lastModified;
    if (file.type) {
      mimeType = file.type;
    }
  } catch {
    // Keep defaults if file metadata is locked by OS or times out
  }

  return {
    path,
    parentPath,
    name: handle.name,
    kind: 'file',
    extension: getExtension(handle.name),
    category,
    editorKind,
    size,
    lastModified,
    mimeType,
    handle,
  };
}

export async function listDirectoryEntries(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  currentPath: string
): Promise<LocalEntry[]> {
  const handles: (
    | ExtendedFileSystemFileHandle
    | ExtendedFileSystemDirectoryHandle
  )[] = [];

  for await (const rawHandle of dirHandle.values()) {
    const handle = rawHandle as
      | ExtendedFileSystemFileHandle
      | ExtendedFileSystemDirectoryHandle;
    const lowerName = handle.name.toLowerCase();
    if (IGNORED_SYSTEM_ENTRIES.has(lowerName)) {
      continue;
    }
    handles.push(handle);
  }

  const entries: LocalEntry[] = [];
  const BATCH_SIZE = 24;
  for (let i = 0; i < handles.length; i += BATCH_SIZE) {
    const batch = handles.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map((handle) => buildEntryFromHandle(handle, currentPath))
    );
    for (const res of results) {
      if (res.status === 'fulfilled') {
        entries.push(res.value);
      }
    }
  }

  return entries;
}

export async function indexDirectoryRecursive(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  maxDepth = 5,
  maxEntries = 3000
): Promise<LocalEntry[]> {
  const collected: LocalEntry[] = [];

  async function walk(
    dirHandle: ExtendedFileSystemDirectoryHandle,
    parentPath: string,
    depth: number
  ): Promise<void> {
    if (depth > maxDepth || collected.length >= maxEntries) return;
    try {
      const subDirs: {
        handle: ExtendedFileSystemDirectoryHandle;
        path: string;
      }[] = [];
      const fileHandles: ExtendedFileSystemFileHandle[] = [];

      for await (const rawHandle of dirHandle.values()) {
        if (collected.length + fileHandles.length + subDirs.length >= maxEntries) {
          break;
        }
        const handle = rawHandle as
          | ExtendedFileSystemFileHandle
          | ExtendedFileSystemDirectoryHandle;
        const lowerName = handle.name.toLowerCase();
        if (IGNORED_SYSTEM_ENTRIES.has(lowerName)) {
          continue;
        }
        if (handle.kind === 'directory') {
          if (IGNORED_RECURSIVE_DIRS.has(lowerName)) {
            continue;
          }
          const dirEntry = await buildEntryFromHandle(handle, parentPath);
          collected.push(dirEntry);
          if (depth < maxDepth) {
            subDirs.push({
              handle: handle as ExtendedFileSystemDirectoryHandle,
              path: dirEntry.path,
            });
          }
        } else {
          fileHandles.push(handle as ExtendedFileSystemFileHandle);
        }
      }

      const BATCH_SIZE = 24;
      for (let i = 0; i < fileHandles.length; i += BATCH_SIZE) {
        if (collected.length >= maxEntries) break;
        const batch = fileHandles.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
          batch.map((fh) => buildEntryFromHandle(fh, parentPath))
        );
        for (const res of results) {
          if (res.status === 'fulfilled' && collected.length < maxEntries) {
            collected.push(res.value);
          }
        }
      }

      for (const sub of subDirs) {
        if (collected.length >= maxEntries) break;
        await walk(sub.handle, sub.path, depth + 1);
      }
    } catch {
      // Skip unreadable subdirectories gracefully
    }
  }

  await walk(rootHandle, '', 0);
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

export async function readEntryFile(entry: LocalEntry): Promise<File> {
  if (entry.handle && entry.handle.kind === 'file') {
    const fileHandle = entry.handle as ExtendedFileSystemFileHandle;
    return await fileHandle.getFile();
  }
  if (entry.fallbackFile) {
    return entry.fallbackFile;
  }
  throw new Error('Handle do arquivo indisponível.');
}

export async function readEntryAsArrayBuffer(entry: LocalEntry): Promise<ArrayBuffer> {
  const file = await readEntryFile(entry);
  return await file.arrayBuffer();
}

export async function readEntryAsText(entry: LocalEntry): Promise<string> {
  const file = await readEntryFile(entry);
  return await file.text();
}

export async function writeEntryToDisk(
  entry: LocalEntry,
  data: Blob | ArrayBuffer | Uint8Array | string
): Promise<{ size: number; lastModified: number }> {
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
      await writable.write(data as FileSystemWriteChunkType);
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

export async function generateInitialFileContent(
  type: NewFileType,
  title: string
): Promise<Blob | Uint8Array | string> {
  switch (type) {
    case 'txt':
      return '';
    case 'md':
      return `# ${title}\n\nEscreva suas anotações aqui.\n`;
    case 'csv':
      return 'Coluna A,Coluna B,Coluna C\n,,\n';
    case 'xlsx': {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['Item', 'Categoria', 'Valor', 'Observações'],
        ['', '', '', ''],
      ]);
      XLSX.utils.book_append_sheet(wb, ws, 'Planilha1');
      const arrayBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      return new Uint8Array(arrayBuf);
    }
    case 'docx': {
      const doc = new Document({
        sections: [
          {
            children: [
              new Paragraph({
                text: title,
              }),
              new Paragraph({
                text: '',
              }),
            ],
          },
        ],
      });
      return await Packer.toBlob(doc);
    }
  }
}

export async function createFileInDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  rawName: string,
  fileType: NewFileType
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
  const content = await generateInitialFileContent(fileType, title);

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

  if (entry.handle && typeof entry.handle.move === 'function') {
    await entry.handle.move(newName);
    return await buildEntryFromHandle(entry.handle, entry.parentPath);
  }

  // Fallback rename for files when FileSystemHandle.move() is unavailable
  if (entry.kind === 'file' && entry.handle) {
    const oldFile = await (entry.handle as ExtendedFileSystemFileHandle).getFile();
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

async function entryExistsInDirectory(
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
  kind: 'file' | 'directory'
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
      counter === 1
        ? `${base} (cópia)${ext}`
        : `${base} (cópia ${counter})${ext}`;
    if (!(await entryExistsInDirectory(targetDir, candidate))) {
      return candidate;
    }
    counter += 1;
  }

  throw new Error('Não foi possível gerar um nome único para a cópia.');
}

async function copyFileHandleToDirectory(
  sourceFileHandle: ExtendedFileSystemFileHandle,
  targetDir: ExtendedFileSystemDirectoryHandle,
  targetName: string
): Promise<ExtendedFileSystemFileHandle> {
  const file = await sourceFileHandle.getFile();
  const destHandle = await targetDir.getFileHandle(targetName, { create: true });
  const writable = await destHandle.createWritable();
  try {
    await writable.write(await file.arrayBuffer());
    await writable.close();
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // ignore abort error
    }
    throw err;
  }
  return destHandle;
}

async function copyDirectoryHandleRecursive(
  sourceDirHandle: ExtendedFileSystemDirectoryHandle,
  targetParentDir: ExtendedFileSystemDirectoryHandle,
  targetName: string
): Promise<ExtendedFileSystemDirectoryHandle> {
  const destDir = await targetParentDir.getDirectoryHandle(targetName, {
    create: true,
  });

  for await (const childHandle of sourceDirHandle.values()) {
    if (childHandle.kind === 'file') {
      await copyFileHandleToDirectory(
        childHandle as ExtendedFileSystemFileHandle,
        destDir,
        childHandle.name
      );
    } else {
      await copyDirectoryHandleRecursive(
        childHandle as ExtendedFileSystemDirectoryHandle,
        destDir,
        childHandle.name
      );
    }
  }

  return destDir;
}

export async function moveOrCopyEntryToDirectory(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry,
  targetDirPath: string,
  operation: 'move' | 'copy'
): Promise<LocalEntry> {
  const normalizedTarget = targetDirPath.replace(/^\/+|\/+$/g, '');

  if (operation === 'move' && entry.parentPath === normalizedTarget) {
    return entry;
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

  const perm = await requestHandlePermission(rootHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de leitura e escrita necessária para mover ou copiar itens no HD local.',
      'permission-denied'
    );
  }

  const sourceParentDir = await resolveDirectoryByPath(
    rootHandle,
    entry.parentPath
  );
  const targetDir = await resolveDirectoryByPath(rootHandle, normalizedTarget);

  // Resolve live source handle in case the entry came from search/recents/favorites
  let sourceHandle = entry.handle;
  if (!sourceHandle) {
    sourceHandle =
      entry.kind === 'directory'
        ? await sourceParentDir.getDirectoryHandle(entry.name)
        : await sourceParentDir.getFileHandle(entry.name);
  }

  if (operation === 'copy') {
    const finalName = await resolveUniqueCopyName(
      targetDir,
      entry.name,
      entry.kind
    );
    const copiedHandle =
      entry.kind === 'file'
        ? await copyFileHandleToDirectory(
            sourceHandle as ExtendedFileSystemFileHandle,
            targetDir,
            finalName
          )
        : await copyDirectoryHandleRecursive(
            sourceHandle as ExtendedFileSystemDirectoryHandle,
            targetDir,
            finalName
          );
    return await buildEntryFromHandle(copiedHandle, normalizedTarget);
  }

  // Operation === 'move'
  if (await entryExistsInDirectory(targetDir, entry.name)) {
    throw new Error(
      `Já existe um item chamado "${entry.name}" na pasta de destino.`
    );
  }

  // Try native FileSystemHandle.move(destinationDir, newName) first
  if (typeof sourceHandle.move === 'function') {
    try {
      await sourceHandle.move(targetDir, entry.name);
      return await buildEntryFromHandle(sourceHandle, normalizedTarget);
    } catch (nativeErr) {
      // Fall back to copy-then-delete if the browser doesn't support cross-dir move (e.g. directories)
      if (
        nativeErr instanceof DOMException &&
        nativeErr.name === 'NoModificationAllowedError'
      ) {
        throw new FileSystemWriteError(
          'O arquivo está bloqueado por outro programa no sistema operacional e não pôde ser movido.',
          'locked-or-io'
        );
      }
    }
  }

  // Safe copy-then-remove fallback using real handles
  const copiedHandle =
    entry.kind === 'file'
      ? await copyFileHandleToDirectory(
          sourceHandle as ExtendedFileSystemFileHandle,
          targetDir,
          entry.name
        )
      : await copyDirectoryHandleRecursive(
          sourceHandle as ExtendedFileSystemDirectoryHandle,
          targetDir,
          entry.name
        );

  await sourceParentDir.removeEntry(entry.name, {
    recursive: entry.kind === 'directory',
  });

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
  files: File[]
): Promise<{ imported: LocalEntry[]; failed: { name: string; error: string }[] }> {
  const perm = await requestHandlePermission(dirHandle, 'readwrite');
  if (perm !== 'granted') {
    throw new FileSystemWriteError(
      'Permissão de escrita necessária para importar arquivos para a pasta local.',
      'permission-denied'
    );
  }

  const imported: LocalEntry[] = [];
  const failed: { name: string; error: string }[] = [];

  for (const file of files) {
    try {
      const sanitized = file.name.replace(/[<>:"/\\|?*]/g, '_').trim();
      if (!sanitized || sanitized === '.' || sanitized === '..') {
        throw new Error('Nome de arquivo inválido.');
      }
      const uniqueName = await resolveUniqueCopyName(dirHandle, sanitized, 'file');
      const fileHandle = await dirHandle.getFileHandle(uniqueName, {
        create: true,
      });
      const writable = await fileHandle.createWritable();
      try {
        await writable.write(await file.arrayBuffer());
        await writable.close();
      } catch (innerErr) {
        try {
          await writable.abort();
        } catch {
          // ignore
        }
        throw innerErr;
      }
      const entry = await buildEntryFromHandle(fileHandle, parentPath);
      imported.push(entry);
    } catch (err) {
      failed.push({
        name: file.name,
        error: err instanceof Error ? err.message : 'Erro ao gravar arquivo.',
      });
    }
  }

  return { imported, failed };
}

async function addDirectoryHandleToZip(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  zipFolder: JSZip
): Promise<void> {
  for await (const child of dirHandle.values()) {
    if (child.name === '.DS_Store' || child.name === 'Thumbs.db') continue;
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

export async function createZipFromEntries(
  rootHandle: ExtendedFileSystemDirectoryHandle | null,
  entries: LocalEntry[],
  fallbackTree: FallbackTree | null
): Promise<Blob> {
  const zip = new JSZip();

  for (const entry of entries) {
    if (entry.kind === 'file') {
      const file = await readEntryFile(entry);
      zip.file(entry.name, await file.arrayBuffer());
      continue;
    }

    // Directory entry
    const folderZip = zip.folder(entry.name);
    if (!folderZip) continue;

    if (entry.handle && entry.handle.kind === 'directory') {
      await addDirectoryHandleToZip(
        entry.handle as ExtendedFileSystemDirectoryHandle,
        folderZip
      );
    } else if (rootHandle) {
      const dirHandle = await resolveDirectoryByPath(rootHandle, entry.path);
      await addDirectoryHandleToZip(dirHandle, folderZip);
    } else if (fallbackTree) {
      const prefix = `${entry.path}/`;
      const children = fallbackTree.allEntries.filter(
        (e) => e.kind === 'file' && e.path.startsWith(prefix)
      );
      for (const child of children) {
        if (!child.fallbackFile) continue;
        const rel = child.path.slice(prefix.length);
        folderZip.file(rel, await child.fallbackFile.arrayBuffer());
      }
    }
  }

  return await zip.generateAsync({ type: 'blob' });
}

export async function writeNewBinaryFileInDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  rawFileName: string,
  data: Blob | Uint8Array | ArrayBuffer | string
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
  const fileHandle = await dirHandle.getFileHandle(uniqueName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(data as FileSystemWriteChunkType);
    await writable.close();
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // ignore
    }
    throw err;
  }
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


