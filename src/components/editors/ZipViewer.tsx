import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  Check,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FileText,
  Folder,
  FolderOutput,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
  readEntryFile,
} from '../../services/fileSystem';
import {
  detectArchiveFormat,
  inspectArchiveBuffer,
  inspectRarBlob,
  type ArchiveEntryInfo,
  type ArchiveFormat,
} from '../../services/archiveInspector';
import type { LocalEntry } from '../../types/files';
import {
  classifyFile,
  formatBytes,
  formatDate,
  getExtension,
  guessMimeType,
  isImageExtension,
} from '../../utils/fileHelpers';
import { FileTypeIcon } from '../FileTypeIcon';

interface ZipNodeEntry {
  path: string;
  name: string;
  dir: boolean;
  size: number;
  compressedSize: number;
  date: number;
  ext: string;
  encrypted?: boolean;
  method?: string;
  canExtractInBrowser: boolean;
  zipObj?: JSZip.JSZipObject;
  extractBytes?: () => Promise<Uint8Array>;
}

interface ZipViewerProps {
  entry: LocalEntry;
  canExtractToDisk: boolean;
  onError: (message: string) => void;
  onExtractFiles?: (
    archiveName: string,
    items: { relativePath: string; data: Uint8Array }[]
  ) => Promise<void>;
  onNativeExtractArchive?: () => Promise<void>;
  onSaveArchiveBlob?: (blob: Blob) => Promise<void>;
}

const PREVIEWABLE_TEXT_EXTS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'csv',
  'xml',
  'html',
  'htm',
  'css',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'sql',
  'yml',
  'yaml',
  'ini',
  'log',
  'sh',
  'toml',
  'svg',
]);

function parseZipEntries(zip: JSZip): ZipNodeEntry[] {
  const parsed: ZipNodeEntry[] = [];
  zip.forEach((relPath, zipObj) => {
    const cleanPath = relPath.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!cleanPath || cleanPath.startsWith('__MACOSX/')) return;
    const parts = cleanPath.split('/');
    const name = parts[parts.length - 1] || cleanPath;
    const internalData = (
      zipObj as unknown as {
        _data?: { uncompressedSize?: number; compressedSize?: number };
      }
    )._data;

    parsed.push({
      path: cleanPath,
      name,
      dir: zipObj.dir,
      size: internalData?.uncompressedSize ?? 0,
      compressedSize: internalData?.compressedSize ?? 0,
      date: zipObj.date ? zipObj.date.getTime() : Date.now(),
      ext: zipObj.dir ? '' : getExtension(name),
      canExtractInBrowser: true,
      method: 'ZIP',
      zipObj,
      extractBytes: zipObj.dir ? undefined : () => zipObj.async('uint8array'),
    });
  });
  return parsed;
}

function mapInspectedEntries(entries: ArchiveEntryInfo[]): ZipNodeEntry[] {
  const parsed: ZipNodeEntry[] = [];
  for (const item of entries) {
    const cleanPath = item.path.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!cleanPath || cleanPath.startsWith('__MACOSX/')) continue;
    parsed.push({
      path: cleanPath,
      name: item.name,
      dir: item.dir,
      size: item.size,
      compressedSize: item.compressedSize,
      date: item.date ? item.date.getTime() : 0,
      ext: item.ext,
      encrypted: item.encrypted,
      method: item.method,
      canExtractInBrowser: item.canExtractInBrowser,
      extractBytes: item.extractBytes,
    });
  }
  return parsed;
}

async function readNodeBytes(item: ZipNodeEntry): Promise<Uint8Array> {
  if (item.zipObj) {
    return item.zipObj.async('uint8array');
  }
  if (item.extractBytes) {
    return item.extractBytes();
  }
  throw new Error(
    'Este item requer extração nativa (aplicativo desktop ou utilitário do sistema).'
  );
}

export function ZipViewer({
  entry,
  canExtractToDisk,
  onError,
  onExtractFiles,
  onNativeExtractArchive,
  onSaveArchiveBlob,
}: ZipViewerProps) {
  const [loading, setLoading] = useState(true);
  const [archiveFormat, setArchiveFormat] = useState<ArchiveFormat>('zip');
  const [formatLabel, setFormatLabel] = useState('ZIP');
  const [archiveNotice, setArchiveNotice] = useState<string | null>(null);
  const [canExtractAllInBrowser, setCanExtractAllInBrowser] = useState(true);
  const [allEntries, setAllEntries] = useState<ZipNodeEntry[]>([]);
  const [innerPath, setInnerPath] = useState('');
  const [search, setSearch] = useState('');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [extracting, setExtracting] = useState(false);
  const [savingZip, setSavingZip] = useState(false);
  const [zipDirty, setZipDirty] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [passwordProtected, setPasswordProtected] = useState(false);

  const zipRef = useRef<JSZip | null>(null);
  const addFileInputRef = useRef<HTMLInputElement>(null);

  const isMutableZip = archiveFormat === 'zip' && zipRef.current !== null;

  // Inline preview + text editor state
  const [previewItem, setPreviewItem] = useState<{
    name: string;
    path: string;
    kind: 'text' | 'image' | 'pdf';
    content: string;
    size: number;
    truncated?: boolean;
  } | null>(null);
  const [editingText, setEditingText] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);

  const refreshParsedEntries = useCallback(() => {
    if (!zipRef.current) return;
    setAllEntries(parseZipEntries(zipRef.current));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setInnerPath('');
    setSelectedPaths(new Set());
    setPreviewItem(null);
    setEditingText(false);
    setZipDirty(false);
    setArchiveNotice(null);
    setPasswordProtected(false);
    zipRef.current = null;

    void (async () => {
      try {
        // RAR: list by reading only the headers via Blob slices, so a
        // multi-GB .rar never loads whole into memory just to be listed
        // or to preview a stored entry.
        if (/\.rar$/i.test(entry.name)) {
          const file = await readEntryFile(entry);
          if (cancelled) return;
          const inspected = await inspectRarBlob(file, entry.name);
          if (cancelled) return;
          setArchiveFormat(inspected.format);
          setFormatLabel(inspected.formatLabel);
          setCanExtractAllInBrowser(inspected.canExtractAllInBrowser);
          setArchiveNotice(inspected.notice ?? null);
          setAllEntries(mapInspectedEntries(inspected.entries));
          return;
        }
        const buffer = await readEntryAsArrayBuffer(entry);
        if (cancelled) return;
        const headerBytes = new Uint8Array(
          buffer,
          0,
          Math.min(buffer.byteLength, 512)
        );
        const detected = detectArchiveFormat(entry.name, headerBytes);

        if (detected === 'zip') {
          const zip = await JSZip.loadAsync(buffer);
          if (cancelled) return;
          zipRef.current = zip;
          setArchiveFormat('zip');
          setFormatLabel('ZIP');
          setCanExtractAllInBrowser(true);
          setArchiveNotice(null);
          setAllEntries(parseZipEntries(zip));
        } else {
          const inspected = await inspectArchiveBuffer(buffer, entry.name);
          if (cancelled) return;
          setArchiveFormat(inspected.format);
          setFormatLabel(inspected.formatLabel);
          setCanExtractAllInBrowser(inspected.canExtractAllInBrowser);
          setArchiveNotice(inspected.notice ?? null);
          setAllEntries(mapInspectedEntries(inspected.entries));
        }
      } catch (err) {
        if (!cancelled && err instanceof Error && /encrypted/i.test(err.message)) {
          setArchiveFormat('zip');
          setFormatLabel('ZIP com senha');
          setCanExtractAllInBrowser(false);
          setArchiveNotice(
            'Este ZIP é protegido por senha, por isso o conteúdo não é listado aqui. Use “Extrair com senha” (aplicativo instalado, com 7-Zip ou WinRAR).'
          );
          setPasswordProtected(true);
          setAllEntries([]);
        } else if (!cancelled) {
          onError(
            err instanceof Error
              ? `Erro ao ler pacote compactado: ${err.message}`
              : 'Arquivo compactado inválido ou protegido por senha.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [entry, onError]);

  useEffect(() => {
    return () => {
      if (
        (previewItem?.kind === 'image' || previewItem?.kind === 'pdf') &&
        previewItem.content.startsWith('blob:')
      ) {
        URL.revokeObjectURL(previewItem.content);
      }
    };
  }, [previewItem]);

  const fileOnlyEntries = useMemo(
    () => allEntries.filter((e) => !e.dir),
    [allEntries]
  );

  const extractableFilesCount = useMemo(
    () => fileOnlyEntries.filter((e) => e.canExtractInBrowser).length,
    [fileOnlyEntries]
  );

  const totalUncompressedBytes = useMemo(
    () => fileOnlyEntries.reduce((acc, f) => acc + f.size, 0),
    [fileOnlyEntries]
  );

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q) {
      return allEntries
        .filter((item) => item.path.toLowerCase().includes(q))
        .sort((a, b) => {
          if (a.dir !== b.dir) return a.dir ? -1 : 1;
          return a.path.localeCompare(b.path, 'pt-BR', { numeric: true });
        });
    }

    const prefix = innerPath ? `${innerPath}/` : '';
    const folderMap = new Map<string, ZipNodeEntry>();
    const filesHere: ZipNodeEntry[] = [];

    for (const item of allEntries) {
      if (!item.path.startsWith(prefix)) continue;
      const remainder = item.path.slice(prefix.length);
      if (!remainder) continue;

      const slashIdx = remainder.indexOf('/');
      if (slashIdx === -1) {
        if (item.dir) {
          if (!folderMap.has(item.path)) folderMap.set(item.path, item);
        } else {
          filesHere.push(item);
        }
      } else {
        const subFolderName = remainder.slice(0, slashIdx);
        const subFolderPath = prefix + subFolderName;
        if (!folderMap.has(subFolderPath)) {
          folderMap.set(subFolderPath, {
            path: subFolderPath,
            name: subFolderName,
            dir: true,
            size: 0,
            compressedSize: 0,
            date: item.date,
            ext: '',
            canExtractInBrowser: item.canExtractInBrowser,
            zipObj: item.zipObj,
          });
        }
        const dirAgg = folderMap.get(subFolderPath)!;
        if (!item.dir) {
          dirAgg.size += item.size;
          dirAgg.compressedSize += 1;
        }
      }
    }

    const dirs = Array.from(folderMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR', { numeric: true })
    );
    filesHere.sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR', { numeric: true })
    );
    return [...dirs, ...filesHere];
  }, [allEntries, innerPath, search]);

  const breadcrumbs = useMemo(
    () => (innerPath ? innerPath.split('/').filter(Boolean) : []),
    [innerPath]
  );

  const toggleSelect = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const persistZipChanges = useCallback(
    async (zip: JSZip) => {
      setSavingZip(true);
      try {
        const blob = await zip.generateAsync({
          type: 'blob',
          mimeType: entry.mimeType || 'application/zip',
          compression: 'DEFLATE',
        });
        if (onSaveArchiveBlob && canExtractToDisk) {
          await onSaveArchiveBlob(blob);
          setZipDirty(false);
        } else {
          downloadBlobAsFile(blob, entry.name, 'application/zip');
          setZipDirty(false);
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao salvar arquivo ZIP: ${err.message}`
            : 'Falha ao gravar arquivo ZIP atualizado.'
        );
      } finally {
        setSavingZip(false);
      }
    },
    [canExtractToDisk, entry.mimeType, entry.name, onError, onSaveArchiveBlob]
  );

  const handleAddExternalFiles = useCallback(
    async (files: FileList | File[]) => {
      const zip = zipRef.current;
      if (!zip) return;
      const list = Array.from(files);
      if (list.length === 0) return;

      const prefix = innerPath ? `${innerPath}/` : '';
      for (const file of list) {
        const ab = await file.arrayBuffer();
        zip.file(`${prefix}${file.name}`, ab, { date: new Date() });
      }
      refreshParsedEntries();
      setZipDirty(true);
    },
    [innerPath, refreshParsedEntries]
  );

  const handleDeleteSelectedFromZip = useCallback(() => {
    const zip = zipRef.current;
    if (!zip || selectedPaths.size === 0) return;
    for (const sel of selectedPaths) {
      zip.remove(sel);
      const prefix = `${sel}/`;
      for (const item of allEntries) {
        if (item.path.startsWith(prefix)) {
          zip.remove(item.path);
        }
      }
    }
    if (previewItem && selectedPaths.has(previewItem.path)) {
      setPreviewItem(null);
      setEditingText(false);
    }
    setSelectedPaths(new Set());
    refreshParsedEntries();
    setZipDirty(true);
  }, [allEntries, previewItem, refreshParsedEntries, selectedPaths]);

  const handlePreviewEntry = useCallback(
    async (item: ZipNodeEntry) => {
      if (item.dir || !item.canExtractInBrowser) return;
      setLoadingPreview(true);
      setEditingText(false);
      try {
        const bytes = await readNodeBytes(item);
        const copied = new Uint8Array(bytes.byteLength);
        copied.set(bytes);
        if (isImageExtension(item.ext)) {
          const typedBlob = new Blob([copied], { type: guessMimeType(item.name) });
          const url = URL.createObjectURL(typedBlob);
          setPreviewItem({
            name: item.name,
            path: item.path,
            kind: 'image',
            content: url,
            size: typedBlob.size,
          });
        } else if (item.ext === 'pdf') {
          const pdfBlob = new Blob([copied], { type: 'application/pdf' });
          const url = URL.createObjectURL(pdfBlob);
          setPreviewItem({
            name: item.name,
            path: item.path,
            kind: 'pdf',
            content: url,
            size: pdfBlob.size,
          });
        } else if (PREVIEWABLE_TEXT_EXTS.has(item.ext)) {
          const text = new TextDecoder('utf-8', { fatal: false }).decode(copied);
          const truncated = text.length > 200_000;
          const shown = truncated
            ? `${text.slice(0, 200_000)}\n\n... [conteúdo truncado na prévia]`
            : text;
          setPreviewItem({
            name: item.name,
            path: item.path,
            kind: 'text',
            content: shown,
            size: item.size || text.length,
            truncated,
          });
          setDraftText(text);
        }
      } catch (err) {
        onError(
          err instanceof Error ? err.message : 'Não foi possível pré-visualizar o item.'
        );
      } finally {
        setLoadingPreview(false);
      }
    },
    [onError]
  );

  const handleSaveInlineTextEdit = () => {
    const zip = zipRef.current;
    if (!zip || !previewItem || previewItem.kind !== 'text') return;
    zip.file(previewItem.path, draftText, { date: new Date() });
    refreshParsedEntries();
    setPreviewItem((prev) =>
      prev
        ? {
            ...prev,
            content: draftText,
            size: new Blob([draftText]).size,
            truncated: false,
          }
        : null
    );
    setEditingText(false);
    setZipDirty(true);
  };

  const handleDownloadSingle = async (item: ZipNodeEntry) => {
    if (item.dir || !item.canExtractInBrowser) return;
    try {
      const bytes = await readNodeBytes(item);
      const copied = new Uint8Array(bytes.byteLength);
      copied.set(bytes);
      const blob = new Blob([copied], { type: guessMimeType(item.name) });
      downloadBlobAsFile(blob, item.name, guessMimeType(item.name));
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Não foi possível baixar este item.');
    }
  };

  const handleExtract = async (mode: 'all' | 'selected') => {
    if (!onExtractFiles) return;
    const rawTargets =
      mode === 'all'
        ? fileOnlyEntries
        : fileOnlyEntries.filter(
            (f) =>
              selectedPaths.has(f.path) ||
              Array.from(selectedPaths).some((sel) =>
                f.path.startsWith(`${sel}/`)
              )
          );

    const targets = rawTargets.filter((f) => f.canExtractInBrowser);
    if (targets.length === 0) {
      if (onNativeExtractArchive) {
        setExtracting(true);
        try {
          await onNativeExtractArchive();
        } finally {
          setExtracting(false);
        }
      }
      return;
    }

    setExtracting(true);
    try {
      const items: { relativePath: string; data: Uint8Array }[] = [];
      for (const fileItem of targets) {
        const data = await readNodeBytes(fileItem);
        items.push({ relativePath: fileItem.path, data });
      }
      await onExtractFiles(entry.name, items);
    } finally {
      setExtracting(false);
    }
  };

  const handleNativeExtract = async () => {
    if (!onNativeExtractArchive) return;
    setExtracting(true);
    try {
      await onNativeExtractArchive();
    } finally {
      setExtracting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-500 dark:text-slate-400">
        <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        <span className="text-xs font-medium">
          Lendo estrutura do arquivo compactado...
        </span>
      </div>
    );
  }

  return (
    <div
      onDragOver={(e) => {
        if (isMutableZip && e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          if (!dragOver) setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        setDragOver(false);
        if (isMutableZip && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          void handleAddExternalFiles(e.dataTransfer.files);
        }
      }}
      className={`h-full flex flex-col bg-white dark:bg-slate-950 relative ${
        dragOver ? 'ring-2 ring-inset ring-blue-500' : ''
      }`}
    >
      <input
        ref={addFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleAddExternalFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {dragOver && isMutableZip && (
        <div className="absolute inset-0 z-30 bg-blue-600/15 backdrop-blur-[1px] flex items-center justify-center pointer-events-none">
          <div className="px-5 py-3 rounded-xl bg-white dark:bg-slate-900 border border-blue-500 shadow-xl flex items-center gap-2.5 text-sm font-semibold text-blue-700 dark:text-blue-300">
            <Upload className="w-4 h-4" />
            <span>
              Solte para adicionar dentro de /{innerPath || entry.name}
            </span>
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 shrink-0">
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            <Archive className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 font-bold text-[10px] tracking-wide">
              {formatLabel}
            </span>
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {fileOnlyEntries.length}{' '}
              {fileOnlyEntries.length === 1 ? 'arquivo' : 'arquivos'}
            </span>
            {totalUncompressedBytes > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(totalUncompressedBytes)} extraídos</span>
              </>
            )}
          </div>

          <div className="relative w-52 sm:w-60">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar dentro do pacote..."
              className="w-full h-8 pl-8 pr-7 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Limpar busca"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          {isMutableZip && (
            <button
              type="button"
              onClick={() => addFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Adicionar arquivos dentro deste ZIP (ou arraste e solte)"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Adicionar ao ZIP</span>
            </button>
          )}

          {isMutableZip && selectedPaths.size > 0 && (
            <button
              type="button"
              onClick={handleDeleteSelectedFromZip}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remover ({selectedPaths.size})</span>
            </button>
          )}

          {isMutableZip && zipDirty && (
            <button
              type="button"
              disabled={savingZip}
              onClick={() => {
                if (zipRef.current) void persistZipChanges(zipRef.current);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors"
            >
              {savingZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {canExtractToDisk ? 'Salvar ZIP no HD' : 'Baixar ZIP editado'}
              </span>
            </button>
          )}

          {canExtractToDisk &&
            onExtractFiles &&
            extractableFilesCount > 0 &&
            selectedPaths.size > 0 && (
              <button
                type="button"
                disabled={extracting}
                onClick={() => void handleExtract('selected')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 disabled:opacity-50"
              >
                {extracting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderOutput className="w-3.5 h-3.5" />
                )}
                <span>Extrair selecionados ({selectedPaths.size})</span>
              </button>
            )}

          {canExtractToDisk && onExtractFiles && extractableFilesCount > 0 && (
            <button
              type="button"
              disabled={extracting || fileOnlyEntries.length === 0}
              onClick={() => void handleExtract('all')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
            >
              {extracting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderOutput className="w-3.5 h-3.5" />
              )}
              <span>Extrair tudo</span>
            </button>
          )}

          {!canExtractAllInBrowser && onNativeExtractArchive && (
            <button
              type="button"
              disabled={extracting}
              onClick={() => void handleNativeExtract()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white transition-colors"
              title="Descompactar nativamente via 7-Zip / UnRAR / tar no HD local"
            >
              {extracting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderOutput className="w-3.5 h-3.5" />
              )}
              <span>{passwordProtected ? 'Extrair com senha' : 'Extrair no Desktop'}</span>
            </button>
          )}
        </div>
      </div>

      {archiveNotice && (
        <div className="flex items-center gap-2 px-4 sm:px-6 py-2 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200/70 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-200 shrink-0">
          <Info className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>{archiveNotice}</span>
        </div>
      )}

      {/* Inner breadcrumbs */}
      {!search.trim() && (
        <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-2 border-b border-slate-100 dark:border-slate-800 text-xs shrink-0 flex-wrap">
          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              onClick={() => setInnerPath('')}
              className={`px-2 py-1 rounded-md transition-colors ${
                innerPath === ''
                  ? 'font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {entry.name}
            </button>
            {breadcrumbs.map((seg, idx) => {
              const full = breadcrumbs.slice(0, idx + 1).join('/');
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <div key={full} className="flex items-center gap-1">
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  <button
                    type="button"
                    onClick={() => setInnerPath(full)}
                    className={`px-2 py-1 rounded-md transition-colors ${
                      isLast
                        ? 'font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {seg}
                  </button>
                </div>
              );
            })}
          </div>
          <span className="text-[11px] text-slate-400">
            {isMutableZip
              ? 'Arraste arquivos do computador para adicionar sem descompactar'
              : `Visualizador ${formatLabel} · navegação direta sem descompactar`}
          </span>
        </div>
      )}

      {/* Main split: file list + inline preview/editor */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 min-w-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {visibleRows.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum item encontrado neste diretório do arquivo {formatLabel}.
            </div>
          ) : (
            visibleRows.map((item) => {
              const checked = selectedPaths.has(item.path);
              const { category } = classifyFile(
                item.name,
                item.dir ? 'directory' : 'file'
              );
              const canPreview =
                !item.dir &&
                item.canExtractInBrowser &&
                (PREVIEWABLE_TEXT_EXTS.has(item.ext) ||
                  isImageExtension(item.ext) ||
                  item.ext === 'pdf');
              return (
                <div
                  key={item.path}
                  onDoubleClick={() => {
                    if (item.dir) {
                      setInnerPath(item.path);
                    } else if (canPreview) {
                      void handlePreviewEntry(item);
                    } else if (item.canExtractInBrowser) {
                      void handleDownloadSingle(item);
                    }
                  }}
                  className={`flex items-center justify-between gap-3 px-4 sm:px-6 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-900/70 transition-colors cursor-pointer ${
                    previewItem?.path === item.path
                      ? 'bg-blue-50/60 dark:bg-blue-950/30'
                      : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {(isMutableZip || item.canExtractInBrowser) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(item.path);
                        }}
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                          checked
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'border-slate-300 dark:border-slate-600 hover:border-blue-500'
                        }`}
                        aria-label={`Selecionar ${item.name}`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                      </button>
                    )}

                    {item.dir ? (
                      <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                    ) : (
                      <FileTypeIcon
                        category={category}
                        extension={item.ext}
                        className="w-4 h-4 shrink-0"
                      />
                    )}

                    <div
                      className="min-w-0 flex-1"
                      onClick={() => {
                        if (item.dir) setInnerPath(item.path);
                        else if (canPreview) void handlePreviewEntry(item);
                      }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.name}
                        </p>
                        {item.encrypted && (
                          <Lock
                            className="w-3 h-3 text-amber-500 shrink-0"
                            aria-label="Protegido por senha"
                          />
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {search.trim()
                          ? item.path
                          : item.dir
                            ? `${item.compressedSize} itens`
                            : item.date > 0
                              ? formatDate(item.date)
                              : item.method || formatLabel}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      {item.size > 0 || item.dir ? formatBytes(item.size) : '—'}
                    </span>
                    {!item.dir && canPreview && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handlePreviewEntry(item);
                        }}
                        className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                        title="Pré-visualizar"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!item.dir && item.canExtractInBrowser && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownloadSingle(item);
                        }}
                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                        title="Baixar este arquivo"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Inline Preview & Editor Side Pane */}
        {(previewItem || loadingPreview) && (
          <aside className="w-full md:w-[46%] border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-col shrink-0">
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                {previewItem?.kind === 'image' ? (
                  <ImageIcon className="w-4 h-4 text-amber-500 shrink-0" />
                ) : previewItem?.kind === 'pdf' ? (
                  <FileText className="w-4 h-4 text-red-500 shrink-0" />
                ) : (
                  <FileCode2 className="w-4 h-4 text-blue-500 shrink-0" />
                )}
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {previewItem?.name || 'Carregando...'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {isMutableZip &&
                  previewItem?.kind === 'text' &&
                  !previewItem.truncated && (
                    editingText ? (
                      <button
                        type="button"
                        onClick={handleSaveInlineTextEdit}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium"
                      >
                        <Check className="w-3 h-3" />
                        <span>Aplicar</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingText(true)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Editar</span>
                      </button>
                    )
                  )}
                <button
                  type="button"
                  onClick={() => {
                    setPreviewItem(null);
                    setEditingText(false);
                  }}
                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  aria-label="Fechar prévia"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4">
              {loadingPreview ? (
                <div className="flex items-center justify-center h-full text-xs text-slate-500 gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Carregando prévia...</span>
                </div>
              ) : previewItem?.kind === 'image' ? (
                <div className="flex items-center justify-center h-full">
                  <img
                    src={previewItem.content}
                    alt={previewItem.name}
                    className="max-w-full max-h-full object-contain rounded-lg border border-slate-200 dark:border-slate-700"
                  />
                </div>
              ) : previewItem?.kind === 'pdf' ? (
                <iframe
                  src={previewItem.content}
                  title={previewItem.name}
                  className="w-full h-full min-h-[420px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white"
                />
              ) : previewItem ? (
                editingText && isMutableZip ? (
                  <textarea
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    className="w-full h-full min-h-[360px] p-3 rounded-lg border border-blue-400 dark:border-blue-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none resize-none leading-relaxed"
                  />
                ) : (
                  <pre className="text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                    {previewItem.content}
                  </pre>
                )
              ) : null}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
