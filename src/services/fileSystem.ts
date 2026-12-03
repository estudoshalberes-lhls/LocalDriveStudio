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
  completedItems: number;
  totalItems: number;
  currentItemName: string;
}

const STREAM_CHUNK_BYTES = 512 * 1024;

async function streamBlobToWritable(
  source: Blob,
  writable: FileSystemWritableFileStream,
  onBytesDelta?: (delta: number) => void,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
  }

  if (typeof source.stream === 'function') {
    const reader = source.stream().getReader();
    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          for (
            let offset = 0;
            offset < value.byteLength;
            offset += STREAM_CHUNK_BYTES
          ) {
            if (signal?.aborted) {
              await reader.cancel().catch(() => {});
              throw new DOMException(
                'Operação cancelada pelo usuário.',
                'AbortError'
              );
            }
            const slice = value.subarray(
              offset,
              Math.min(offset + STREAM_CHUNK_BYTES, value.byteLength)
            );
            await writable.write(slice as unknown as FileSystemWriteChunkType);
            onBytesDelta?.(slice.byteLength);
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
    return;
  }

  if (source.size === 0) {
    const buffer = await source.arrayBuffer();
    if (buffer.byteLength > 0) {
      await writable.write(buffer);
      onBytesDelta?.(buffer.byteLength);
    }
    return;
  }

  for (let offset = 0; offset < source.size; offset += STREAM_CHUNK_BYTES) {
    if (signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    const chunk = source.slice(
      offset,
      Math.min(offset + STREAM_CHUNK_BYTES, source.size)
    );
    const buffer = await chunk.arrayBuffer();
    await writable.write(buffer);
    onBytesDelta?.(buffer.byteLength);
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
    lower.startsWith('.~lock.')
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
  let extension = getExtension(handle.name);
  let resolvedCategory = category;
  let resolvedEditorKind = editorKind;
  let mimeType = guessMimeType(handle.name);
  try {
    const file = await readFileWithTimeout(handle, 2000);
    size = file.size;
    lastModified = file.lastModified;
    if (file.type) {
      mimeType = file.type;
    }
    // Inspect magic bytes (first 512B) when extension is missing or unsupported
    if (
      (!extension || resolvedEditorKind === 'unsupported') &&
      size > 0 &&
      extension !== 'ldenc'
    ) {
      try {
        const headSlice = await file.slice(0, Math.min(size, 512)).arrayBuffer();
        const sig = detectFileSignature(new Uint8Array(headSlice));
        if (sig) {
          if (!extension) extension = sig.extension;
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
    if (isIgnoredSystemEntry(lowerName)) {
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
        if (isIgnoredSystemEntry(lowerName)) {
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
  targetName: string,
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
  }
): Promise<ExtendedFileSystemFileHandle> {
  if (options?.signal?.aborted) {
    throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
  }
  const file = await sourceFileHandle.getFile();
  const destHandle = await targetDir.getFileHandle(targetName, { create: true });
  const writable = await destHandle.createWritable();
  try {
    await streamBlobToWritable(
      file,
      writable,
      (delta) => options?.onBytesDelta?.(delta, targetName),
      options?.signal
    );
    await writable.close();
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // ignore abort error
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      await targetDir.removeEntry(targetName).catch(() => {});
    }
    throw err;
  }
  return destHandle;
}

async function copyDirectoryHandleRecursive(
  sourceDirHandle: ExtendedFileSystemDirectoryHandle,
  targetParentDir: ExtendedFileSystemDirectoryHandle,
  targetName: string,
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
  }
): Promise<ExtendedFileSystemDirectoryHandle> {
  if (options?.signal?.aborted) {
    throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
  }
  const destDir = await targetParentDir.getDirectoryHandle(targetName, {
    create: true,
  });

  for await (const childHandle of sourceDirHandle.values()) {
    if (options?.signal?.aborted) {
      throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
    }
    try {
      if (childHandle.kind === 'file') {
        await copyFileHandleToDirectory(
          childHandle as ExtendedFileSystemFileHandle,
          destDir,
          childHandle.name,
          options
        );
      } else {
        await copyDirectoryHandleRecursive(
          childHandle as ExtendedFileSystemDirectoryHandle,
          destDir,
          childHandle.name,
          options
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        continue;
      }
      throw err;
    }
  }

  return destDir;
}

async function sumDirectoryHandleBytes(
  dirHandle: ExtendedFileSystemDirectoryHandle
): Promise<number> {
  let total = 0;
  for await (const child of dirHandle.values()) {
    if (child.name === TRASH_DIR_NAME) continue;
    if (child.kind === 'file') {
      try {
        const f = await (child as ExtendedFileSystemFileHandle).getFile();
        total += f.size;
      } catch {
        // ignore unreadable entries
      }
    } else {
      total += await sumDirectoryHandleBytes(
        child as ExtendedFileSystemDirectoryHandle
      );
    }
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

export async function moveOrCopyEntryToDirectory(
  rootHandle: ExtendedFileSystemDirectoryHandle,
  entry: LocalEntry,
  targetDirPath: string,
  operation: 'move' | 'copy',
  options?: {
    signal?: AbortSignal;
    onBytesDelta?: (delta: number, fileName: string) => void;
    conflictResolution?: 'replace' | 'keep-both';
  }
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

  // Always resolve fresh handle from disk to avoid stale cached handles
  const sourceHandle = await resolveLiveEntryHandle(sourceParentDir, entry);

  if (operation === 'copy') {
    let finalName = entry.name;
    const exists = await entryExistsInDirectory(targetDir, entry.name);
    if (exists) {
      if (options?.conflictResolution === 'replace' && entry.parentPath !== normalizedTarget) {
        await targetDir.removeEntry(entry.name, { recursive: true });
        finalName = entry.name;
      } else {
        finalName = await resolveUniqueCopyName(targetDir, entry.name, entry.kind);
      }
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
  let targetName = entry.name;
  if (await entryExistsInDirectory(targetDir, entry.name)) {
    if (options?.conflictResolution === 'replace') {
      await targetDir.removeEntry(entry.name, { recursive: true });
    } else if (options?.conflictResolution === 'keep-both') {
      targetName = await resolveUniqueCopyName(targetDir, entry.name, entry.kind);
    } else {
      throw new Error(
        `Já existe um item chamado "${entry.name}" na pasta de destino.`
      );
    }
  }

  // Try native FileSystemHandle.move(destinationDir, newName) first
  if (typeof sourceHandle.move === 'function') {
    try {
      await sourceHandle.move(targetDir, targetName);
      if (entry.kind === 'file') {
        options?.onBytesDelta?.(entry.size, targetName);
      }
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
          targetName,
          options
        )
      : await copyDirectoryHandleRecursive(
          sourceHandle as ExtendedFileSystemDirectoryHandle,
          targetDir,
          targetName,
          options
        );

  await sourceParentDir.removeEntry(entry.name, {
    recursive: entry.kind === 'directory',
  });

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
    conflictResolution?: 'replace' | 'keep-both';
  }
): Promise<LocalEntry> {
  let isSameRoot = false;
  try {
    isSameRoot = await sourceRootHandle.isSameEntry(destRootHandle);
  } catch {
    isSameRoot = sourceRootHandle === destRootHandle;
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

  const sourceParentDir = await resolveDirectoryByPath(
    sourceRootHandle,
    entry.parentPath
  );
  const targetDir = await resolveDirectoryByPath(
    destRootHandle,
    normalizedTarget
  );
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
    let finalName = entry.name;
    const exists = await entryExistsInDirectory(targetDir, entry.name);
    if (exists) {
      if (options?.conflictResolution === 'replace') {
        await targetDir.removeEntry(entry.name, { recursive: true });
        finalName = entry.name;
      } else {
        finalName = await resolveUniqueCopyName(targetDir, entry.name, entry.kind);
      }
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

  let targetName = entry.name;
  if (await entryExistsInDirectory(targetDir, entry.name)) {
    if (options?.conflictResolution === 'replace') {
      await targetDir.removeEntry(entry.name, { recursive: true });
    } else if (options?.conflictResolution === 'keep-both') {
      targetName = await resolveUniqueCopyName(targetDir, entry.name, entry.kind);
    } else {
      throw new Error(
        `Já existe um item chamado "${entry.name}" na pasta de destino "${destRootHandle.name}".`
      );
    }
  }

  const copiedHandle =
    entry.kind === 'file'
      ? await copyFileHandleToDirectory(
          sourceHandle as ExtendedFileSystemFileHandle,
          targetDir,
          targetName,
          options
        )
      : await copyDirectoryHandleRecursive(
          sourceHandle as ExtendedFileSystemDirectoryHandle,
          targetDir,
          targetName,
          options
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
  files: File[],
  options?: {
    signal?: AbortSignal;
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
  const startedAt = performance.now();
  let bytesTransferred = 0;
  let completedItems = 0;
  let aborted = false;

  const emitProgress = (currentItemName: string) => {
    const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
    options?.onProgress?.({
      bytesTransferred,
      totalBytes,
      speedBps: bytesTransferred / elapsedSec,
      completedItems,
      totalItems,
      currentItemName,
    });
  };

  for (const file of files) {
    if (options?.signal?.aborted) {
      aborted = true;
      break;
    }
    emitProgress(file.name);
    let createdUniqueName: string | null = null;
    try {
      const sanitized = file.name.replace(/[<>:"/\\|?*]/g, '_').trim();
      if (!sanitized || sanitized === '.' || sanitized === '..') {
        throw new Error('Nome de arquivo inválido.');
      }
      const uniqueName = await resolveUniqueCopyName(dirHandle, sanitized, 'file');
      createdUniqueName = uniqueName;
      const fileHandle = await dirHandle.getFileHandle(uniqueName, {
        create: true,
      });
      const writable = await fileHandle.createWritable();
      try {
        await streamBlobToWritable(
          file,
          writable,
          (delta) => {
            bytesTransferred += delta;
            emitProgress(file.name);
          },
          options?.signal
        );
        await writable.close();
      } catch (innerErr) {
        try {
          await writable.abort();
        } catch {
          // ignore
        }
        if (
          innerErr instanceof DOMException &&
          innerErr.name === 'AbortError' &&
          createdUniqueName
        ) {
          await dirHandle.removeEntry(createdUniqueName).catch(() => {});
        }
        throw innerErr;
      }
      const entry = await buildEntryFromHandle(fileHandle, parentPath);
      imported.push(entry);
      completedItems += 1;
      emitProgress(file.name);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        aborted = true;
        break;
      }
      completedItems += 1;
      failed.push({
        name: file.name,
        error: err instanceof Error ? err.message : 'Erro ao gravar arquivo.',
      });
      emitProgress(file.name);
    }
  }

  return { imported, failed, aborted };
}

export async function importExternalFolderToDirectory(
  dirHandle: ExtendedFileSystemDirectoryHandle,
  parentPath: string,
  files: File[],
  options?: {
    signal?: AbortSignal;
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
  const dirCache = new Map<string, ExtendedFileSystemDirectoryHandle>();
  dirCache.set('', dirHandle);

  const totalBytes = validFiles.reduce((sum, f) => sum + f.size, 0);
  const totalItems = validFiles.length;
  const startedAt = performance.now();
  let bytesTransferred = 0;
  let completedItems = 0;
  let aborted = false;

  const emitProgress = (currentItemName: string) => {
    const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
    options?.onProgress?.({
      bytesTransferred,
      totalBytes,
      speedBps: bytesTransferred / elapsedSec,
      completedItems,
      totalItems,
      currentItemName,
    });
  };

  const ensureSubDir = async (
    segments: string[]
  ): Promise<ExtendedFileSystemDirectoryHandle> => {
    let runningKey = '';
    let current = dirHandle;
    for (const rawSeg of segments) {
      const seg = rawSeg.replace(/[<>:"/\\|?*]/g, '_').trim();
      if (!seg || seg === '.' || seg === '..') continue;
      runningKey = runningKey ? `${runningKey}/${seg}` : seg;
      const cached = dirCache.get(runningKey);
      if (cached) {
        current = cached;
      } else {
        current = await current.getDirectoryHandle(seg, { create: true });
        dirCache.set(runningKey, current);
      }
    }
    return current;
  };

  for (const file of validFiles) {
    if (options?.signal?.aborted) {
      aborted = true;
      break;
    }
    emitProgress(file.name);
    try {
      const rel =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name;
      const parts = rel.split('/').filter(Boolean);
      if (parts.length > 1 && rootFolderName === 'Pasta importada') {
        rootFolderName = parts[0];
      }
      const rawFileName = parts.pop() || file.name;
      const sanitizedName = rawFileName.replace(/[<>:"/\\|?*]/g, '_').trim();
      if (!sanitizedName || sanitizedName === '.' || sanitizedName === '..') {
        throw new Error('Nome de arquivo inválido.');
      }

      const targetDir = await ensureSubDir(parts);
      const uniqueName = await resolveUniqueCopyName(targetDir, sanitizedName, 'file');
      const fileHandle = await targetDir.getFileHandle(uniqueName, { create: true });
      const writable = await fileHandle.createWritable();
      try {
        await streamBlobToWritable(
          file,
          writable,
          (delta) => {
            bytesTransferred += delta;
            emitProgress(rel);
          },
          options?.signal
        );
        await writable.close();
      } catch (innerErr) {
        try {
          await writable.abort();
        } catch {
          // ignore
        }
        if (innerErr instanceof DOMException && innerErr.name === 'AbortError') {
          await targetDir.removeEntry(uniqueName).catch(() => {});
        }
        throw innerErr;
      }
      importedCount += 1;
      completedItems += 1;
      emitProgress(rel);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        aborted = true;
        break;
      }
      completedItems += 1;
      failed.push({
        name: file.name,
        error: err instanceof Error ? err.message : 'Erro ao gravar arquivo.',
      });
      emitProgress(file.name);
    }
  }

  void parentPath;
  return { importedCount, folderName: rootFolderName, failed, aborted };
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
  const fileHandle = await dirHandle.getFileHandle(uniqueName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    const blob =
      data instanceof Blob ? data : new Blob([data as BlobPart]);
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
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // ignore
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      await dirHandle.removeEntry(uniqueName).catch(() => {});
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
    let moved = false;
    if (typeof sourceHandle.move === 'function') {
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

  let moved = false;
  if (typeof storedHandle.move === 'function') {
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

