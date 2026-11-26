import { useCallback, useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  Archive,
  Check,
  ChevronRight,
  Download,
  Eye,
  FileCode2,
  Folder,
  FolderOutput,
  Image as ImageIcon,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
} from '../../services/fileSystem';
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
  zipObj: JSZip.JSZipObject;
}

interface ZipViewerProps {
  entry: LocalEntry;
  canExtractToDisk: boolean;
  onError: (message: string) => void;
  onExtractFiles?: (
    archiveName: string,
    items: { relativePath: string; data: Uint8Array }[]
  ) => Promise<void>;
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

export function ZipViewer({
  entry,
  canExtractToDisk,
  onError,
  onExtractFiles,
}: ZipViewerProps) {
  const [loading, setLoading] = useState(true);
  const [allEntries, setAllEntries] = useState<ZipNodeEntry[]>([]);
  const [innerPath, setInnerPath] = useState('');
  const [search, setSearch] = useState('');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [extracting, setExtracting] = useState(false);

  // Inline preview state
  const [previewItem, setPreviewItem] = useState<{
    name: string;
    path: string;
    kind: 'text' | 'image';
    content: string;
    size: number;
  } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setInnerPath('');
    setSelectedPaths(new Set());
    setPreviewItem(null);

    void (async () => {
      try {
        const buffer = await readEntryAsArrayBuffer(entry);
        const zip = await JSZip.loadAsync(buffer);
        if (cancelled) return;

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
            date: zipObj.date ? zipObj.date.getTime() : 0,
            ext: zipObj.dir ? '' : getExtension(name),
            zipObj,
          });
        });

        setAllEntries(parsed);
      } catch (err) {
        if (!cancelled) {
          onError(
            err instanceof Error
              ? `Não foi possível ler o arquivo ZIP: ${err.message}`
              : 'Arquivo ZIP corrompido ou formato não suportado.'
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

  // Revoke object URL when preview changes
  useEffect(() => {
    return () => {
      if (previewItem?.kind === 'image' && previewItem.content.startsWith('blob:')) {
        URL.revokeObjectURL(previewItem.content);
      }
    };
  }, [previewItem]);

  const fileOnlyEntries = useMemo(
    () => allEntries.filter((item) => !item.dir),
    [allEntries]
  );

  const totalUncompressedBytes = useMemo(
    () => fileOnlyEntries.reduce((acc, item) => acc + item.size, 0),
    [fileOnlyEntries]
  );

  // Build visible directory listing or flat search results
  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q) {
      return allEntries
        .filter(
          (item) =>
            !item.dir &&
            (item.name.toLowerCase().includes(q) ||
              item.path.toLowerCase().includes(q))
        )
        .sort((a, b) => a.path.localeCompare(b.path));
    }

    const prefix = innerPath ? `${innerPath}/` : '';
    const folderSet = new Set<string>();
    const directFiles: ZipNodeEntry[] = [];

    for (const item of allEntries) {
      if (prefix && !item.path.startsWith(prefix)) continue;
      const rest = prefix ? item.path.slice(prefix.length) : item.path;
      if (!rest) continue;
      const slashIdx = rest.indexOf('/');
      if (slashIdx >= 0) {
        folderSet.add(rest.slice(0, slashIdx));
      } else if (item.dir) {
        folderSet.add(rest);
      } else {
        directFiles.push(item);
      }
    }

    const folderRows: ZipNodeEntry[] = Array.from(folderSet)
      .sort((a, b) => a.localeCompare(b, 'pt-BR'))
      .map((folderName) => {
        const fullFolderPath = prefix ? `${prefix}${folderName}` : folderName;
        const children = fileOnlyEntries.filter((f) =>
          f.path.startsWith(`${fullFolderPath}/`)
        );
        return {
          path: fullFolderPath,
          name: folderName,
          dir: true,
          size: children.reduce((s, c) => s + c.size, 0),
          compressedSize: children.length,
          date: 0,
          ext: '',
          zipObj: allEntries[0]?.zipObj,
        };
      });

    directFiles.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return [...folderRows, ...directFiles];
  }, [allEntries, fileOnlyEntries, innerPath, search]);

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

  const handlePreviewEntry = useCallback(async (item: ZipNodeEntry) => {
    if (item.dir) return;
    setLoadingPreview(true);
    try {
      if (isImageExtension(item.ext)) {
        const blob = await item.zipObj.async('blob');
        const typedBlob = new Blob([blob], { type: guessMimeType(item.name) });
        const url = URL.createObjectURL(typedBlob);
        setPreviewItem({
          name: item.name,
          path: item.path,
          kind: 'image',
          content: url,
          size: blob.size,
        });
      } else if (PREVIEWABLE_TEXT_EXTS.has(item.ext)) {
        const text = await item.zipObj.async('string');
        setPreviewItem({
          name: item.name,
          path: item.path,
          kind: 'text',
          content:
            text.length > 150_000
              ? `${text.slice(0, 150_000)}\n\n... [conteúdo truncado na prévia]`
              : text,
          size: item.size || text.length,
        });
      }
    } finally {
      setLoadingPreview(false);
    }
  }, []);

  const handleDownloadSingle = async (item: ZipNodeEntry) => {
    if (item.dir) return;
    const blob = await item.zipObj.async('blob');
    downloadBlobAsFile(blob, item.name, guessMimeType(item.name));
  };

  const handleExtract = async (mode: 'all' | 'selected') => {
    if (!onExtractFiles) return;
    const targets =
      mode === 'all'
        ? fileOnlyEntries
        : fileOnlyEntries.filter(
            (f) =>
              selectedPaths.has(f.path) ||
              Array.from(selectedPaths).some(
                (sel) => f.path.startsWith(`${sel}/`)
              )
          );

    if (targets.length === 0) return;
    setExtracting(true);
    try {
      const items: { relativePath: string; data: Uint8Array }[] = [];
      for (const fileItem of targets) {
        const data = await fileItem.zipObj.async('uint8array');
        items.push({ relativePath: fileItem.path, data });
      }
      await onExtractFiles(entry.name, items);
    } finally {
      setExtracting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-500 dark:text-slate-400">
        <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        <span className="text-xs font-medium">Lendo estrutura do arquivo ZIP...</span>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-white dark:bg-slate-950">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 shrink-0">
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            <Archive className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {fileOnlyEntries.length}{' '}
              {fileOnlyEntries.length === 1 ? 'arquivo' : 'arquivos'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{formatBytes(totalUncompressedBytes)} extraídos</span>
          </div>

          <div className="relative w-56 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar dentro do ZIP..."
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

        <div className="flex items-center gap-2 shrink-0">
          {canExtractToDisk && onExtractFiles && selectedPaths.size > 0 && (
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
          {canExtractToDisk && onExtractFiles && (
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
              <span>Extrair tudo para pasta</span>
            </button>
          )}
        </div>
      </div>

      {/* Inner breadcrumbs */}
      {!search.trim() && (
        <div className="flex items-center gap-1 px-4 sm:px-6 py-2 border-b border-slate-100 dark:border-slate-800 text-xs shrink-0 flex-wrap">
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
      )}

      {/* Main split: file list + inline preview */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 min-w-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {visibleRows.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhum item encontrado neste diretório do ZIP.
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
                (PREVIEWABLE_TEXT_EXTS.has(item.ext) || isImageExtension(item.ext));
              return (
                <div
                  key={item.path}
                  onDoubleClick={() => {
                    if (item.dir) {
                      setInnerPath(item.path);
                    } else if (canPreview) {
                      void handlePreviewEntry(item);
                    } else {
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
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                        {search.trim() ? item.path : item.dir ? `${item.compressedSize} itens` : formatDate(item.date)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatBytes(item.size)}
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
                    {!item.dir && (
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

        {/* Inline Preview Side Pane */}
        {(previewItem || loadingPreview) && (
          <aside className="w-full md:w-[44%] border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-col shrink-0">
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                {previewItem?.kind === 'image' ? (
                  <ImageIcon className="w-4 h-4 text-amber-500 shrink-0" />
                ) : (
                  <FileCode2 className="w-4 h-4 text-indigo-500 shrink-0" />
                )}
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {previewItem?.name || 'Carregando...'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Fechar prévia"
              >
                <X className="w-4 h-4" />
              </button>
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
              ) : previewItem ? (
                <pre className="text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                  {previewItem.content}
                </pre>
              ) : null}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
