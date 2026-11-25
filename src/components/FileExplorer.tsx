import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDownAZ,
  ArrowUpAZ,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileUp,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GitCompareArrows,
  HardDrive,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  MoreVertical,
  PanelRight,
  Pencil,
  RefreshCw,
  ShieldAlert,
  Star,
  StickyNote,
  TextCursorInput,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { readEntryFile } from '../services/fileSystem';
import type {
  ContentSearchHit,
  FileAnnotationMeta,
  FileTag,
  FilterCategory,
  LocalEntry,
  PermissionMode,
  SearchMode,
  SidebarSection,
  SortDirection,
  SortField,
  ViewMode,
} from '../types/files';
import {
  formatBytes,
  formatDate,
  getCategoryLabel,
  isImageExtension,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

function GridImageThumbnail({ entry }: { entry: LocalEntry }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    let loaded = false;
    setFailed(false);

    const loadThumb = async () => {
      if (loaded) return;
      loaded = true;
      try {
        const file = await readEntryFile(entryRef.current);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(file);
        setThumbUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };

    if (typeof IntersectionObserver === 'undefined') {
      void loadThumb();
      return () => {
        cancelled = true;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    const observer = new IntersectionObserver(
      (obsEntries) => {
        if (obsEntries.some((oe) => oe.isIntersecting)) {
          void loadThumb();
          observer.disconnect();
        }
      },
      { rootMargin: '140px' }
    );
    observer.observe(el);

    return () => {
      cancelled = true;
      observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [entry.path, entry.size, entry.lastModified]);

  return (
    <div
      ref={containerRef}
      className="mt-3 h-28 w-full rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-center"
    >
      {thumbUrl && !failed ? (
        <img
          src={thumbUrl}
          alt={entry.name}
          loading="lazy"
          className="w-full h-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <FileTypeIcon
          category={entry.category}
          extension={entry.extension}
          className="w-8 h-8 opacity-60"
        />
      )}
    </div>
  );
}

interface FileExplorerProps {
  rootName: string | null;
  currentPath: string;
  entries: LocalEntry[];
  loading: boolean;
  indexing: boolean;
  activeSection: SidebarSection;
  activeFilter: FilterCategory;
  activeTag: FileTag | null;
  tags: FileTag[];
  annotationsMap: Record<string, FileAnnotationMeta>;
  searchQuery: string;
  searchMode: SearchMode;
  contentHitMap: Map<string, ContentSearchHit>;
  permissionMode: PermissionMode;
  fsApiSupported: boolean;
  viewMode: ViewMode;
  sortField: SortField;
  sortDirection: SortDirection;
  favorites: Set<string>;
  selectedPaths: Set<string>;
  focusedEntryPath: string | null;
  detailsOpen: boolean;
  exportingZip: boolean;
  canCompareSelected: boolean;
  onToggleSelectEntry: (
    entry: LocalEntry,
    opts: { shiftKey: boolean; ctrlOrMeta: boolean }
  ) => void;
  onToggleSelectAll: () => void;
  onClearSelection: () => void;
  onBatchDownloadZip: () => void;
  onBatchMoveCopy: () => void;
  onBatchRename: () => void;
  onCompareSelected: () => void;
  onBatchFavorite: () => void;
  onBatchDelete: () => void;
  onToggleDetails: () => void;
  onFocusEntry: (entry: LocalEntry, openPanel?: boolean) => void;
  onNavigatePath: (path: string) => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onToggleFavorite: (entry: LocalEntry) => void;
  onRenameEntry: (entry: LocalEntry) => void;
  onDeleteEntry: (entry: LocalEntry) => void;
  onDownloadEntry: (entry: LocalEntry) => void;
  onEncryptOrDecryptEntry: (entry: LocalEntry) => void;
  onMoveOrCopyEntries: (
    entries: LocalEntry[],
    targetDirPath: string,
    operation: 'move' | 'copy'
  ) => Promise<void>;
  onImportExternalFiles: (files: File[]) => Promise<void>;
  transferringPath: string | null;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeSortField: (field: SortField) => void;
  onToggleSortDirection: () => void;
  onRefresh: () => void;
  onConnectFolder: () => void;
  onFallbackFolder: () => void;
  onFallbackFiles: () => void;
  onReauthorize: () => void;
  onClearSearchAndFilter: () => void;
}

const FILTER_TITLES: Record<FilterCategory, string> = {
  all: 'Todos os arquivos',
  document: 'Documentos Word',
  spreadsheet: 'Planilhas',
  pdf: 'Documentos PDF',
  text: 'Texto e Código',
  media: 'Imagens e Mídia',
};

export function FileExplorer({
  rootName,
  currentPath,
  entries,
  loading,
  indexing,
  activeSection,
  activeFilter,
  activeTag,
  tags,
  annotationsMap,
  searchQuery,
  searchMode,
  contentHitMap,
  permissionMode,
  fsApiSupported,
  viewMode,
  sortField,
  sortDirection,
  favorites,
  selectedPaths,
  focusedEntryPath,
  detailsOpen,
  exportingZip,
  canCompareSelected,
  onToggleSelectEntry,
  onToggleSelectAll,
  onClearSelection,
  onBatchDownloadZip,
  onBatchMoveCopy,
  onBatchRename,
  onCompareSelected,
  onBatchFavorite,
  onBatchDelete,
  onToggleDetails,
  onFocusEntry,
  onNavigatePath,
  onOpenEntry,
  onToggleFavorite,
  onRenameEntry,
  onDeleteEntry,
  onDownloadEntry,
  onEncryptOrDecryptEntry,
  onMoveOrCopyEntries,
  onImportExternalFiles,
  transferringPath,
  onChangeViewMode,
  onChangeSortField,
  onToggleSortDirection,
  onRefresh,
  onConnectFolder,
  onFallbackFolder,
  onFallbackFiles,
  onReauthorize,
  onClearSearchAndFilter,
}: FileExplorerProps) {
  const [openMenuPath, setOpenMenuPath] = useState<string | null>(null);
  const [draggedEntries, setDraggedEntries] = useState<LocalEntry[]>([]);
  const [dropTarget, setDropTarget] = useState<{
    path: string;
    label: string;
  } | null>(null);
  const [isCopyDrag, setIsCopyDrag] = useState(false);
  const [externalDragOver, setExternalDragOver] = useState(false);
  const externalDragDepthRef = useRef(0);

  const tagById = useMemo(() => {
    const map = new Map<string, FileTag>();
    for (const t of tags) map.set(t.id, t);
    return map;
  }, [tags]);

  useEffect(() => {
    const closeMenu = () => setOpenMenuPath(null);
    if (openMenuPath) {
      document.addEventListener('click', closeMenu);
    }
    return () => document.removeEventListener('click', closeMenu);
  }, [openMenuPath]);

  const canMutate = permissionMode === 'granted';
  const canImportDrop =
    permissionMode === 'granted' || permissionMode === 'fallback';
  const breadcrumbs = currentPath ? currentPath.split('/').filter(Boolean) : [];
  const folders = entries.filter((e) => e.kind === 'directory');
  const files = entries.filter((e) => e.kind === 'file');

  const isGlobalQuery =
    activeSection !== 'drive' ||
    activeFilter !== 'all' ||
    activeTag !== null ||
    searchQuery.trim().length > 0;

  const allSelected =
    entries.length > 0 && entries.every((e) => selectedPaths.has(e.path));

  const canDropEntriesOnTarget = (
    items: LocalEntry[],
    targetDirPath: string,
    copyMode: boolean
  ): boolean => {
    if (items.length === 0 || !canMutate || transferringPath !== null) {
      return false;
    }
    for (const item of items) {
      if (
        item.kind === 'directory' &&
        (targetDirPath === item.path ||
          targetDirPath.startsWith(`${item.path}/`))
      ) {
        return false;
      }
    }
    if (!copyMode && items.every((i) => i.parentPath === targetDirPath)) {
      return false;
    }
    return true;
  };

  const handleDragStart = (
    e: React.DragEvent<HTMLElement>,
    entry: LocalEntry
  ) => {
    if (!canMutate || transferringPath !== null) {
      e.preventDefault();
      return;
    }
    setOpenMenuPath(null);
    const itemsToDrag =
      selectedPaths.has(entry.path) && selectedPaths.size > 1
        ? entries.filter((item) => selectedPaths.has(item.path))
        : [entry];
    setDraggedEntries(itemsToDrag);
    setIsCopyDrag(e.altKey || e.ctrlKey);
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData(
      'application/x-localdrive-paths',
      JSON.stringify(itemsToDrag.map((i) => i.path))
    );
    e.dataTransfer.setData(
      'text/plain',
      itemsToDrag.length === 1
        ? itemsToDrag[0].name
        : `${itemsToDrag.length} itens`
    );
  };

  const handleDragEnd = () => {
    setDraggedEntries([]);
    setDropTarget(null);
    setIsCopyDrag(false);
  };

  const handleTargetDragOver = (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string,
    targetLabel: string
  ) => {
    if (draggedEntries.length === 0) return;
    const copyMode = e.altKey || e.ctrlKey;
    if (!canDropEntriesOnTarget(draggedEntries, targetDirPath, copyMode)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = copyMode ? 'copy' : 'move';
    if (isCopyDrag !== copyMode) setIsCopyDrag(copyMode);
    if (!dropTarget || dropTarget.path !== targetDirPath) {
      setDropTarget({ path: targetDirPath, label: targetLabel });
    }
  };

  const handleTargetDragLeave = (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string
  ) => {
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    setDropTarget((prev) => (prev?.path === targetDirPath ? null : prev));
  };

  const handleTargetDrop = (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string
  ) => {
    if (draggedEntries.length === 0) return;
    const copyMode = e.altKey || e.ctrlKey;
    if (!canDropEntriesOnTarget(draggedEntries, targetDirPath, copyMode)) {
      handleDragEnd();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const sources = draggedEntries;
    const operation: 'move' | 'copy' = copyMode ? 'copy' : 'move';
    handleDragEnd();
    void onMoveOrCopyEntries(sources, targetDirPath, operation);
  };

  // External OS file drag-and-drop handlers
  const isExternalFileDrag = (e: React.DragEvent) =>
    draggedEntries.length === 0 &&
    canImportDrop &&
    Array.from(e.dataTransfer.types).includes('Files');

  const handleContainerDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    externalDragDepthRef.current += 1;
    setExternalDragOver(true);
  };

  const handleContainerDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleContainerDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    externalDragDepthRef.current = Math.max(0, externalDragDepthRef.current - 1);
    if (externalDragDepthRef.current === 0) {
      setExternalDragOver(false);
    }
  };

  const handleContainerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    externalDragDepthRef.current = 0;
    setExternalDragOver(false);
    const droppedFiles = Array.from(e.dataTransfer.files);
    if (droppedFiles.length > 0) {
      void onImportExternalFiles(droppedFiles);
    }
  };

  const handleItemClick = (
    e: React.MouseEvent,
    entry: LocalEntry
  ) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      onToggleSelectEntry(entry, {
        shiftKey: e.shiftKey,
        ctrlOrMeta: e.ctrlKey || e.metaKey,
      });
      return;
    }
    if (detailsOpen) {
      onFocusEntry(entry);
      return;
    }
    onFocusEntry(entry);
    onOpenEntry(entry);
  };

  // Disconnected welcome screen (no mock files!)
  if (permissionMode === 'disconnected') {
    return (
      <div className="flex-1 overflow-y-auto bg-white dark:bg-slate-900">
        <div className="max-w-4xl mx-auto px-6 py-14 sm:py-20">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              Armazenamento local-first no seu navegador
            </p>
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-100 [text-wrap:balance]">
              Gerencie e edite arquivos diretamente no seu HD local
            </h1>
            <p className="mt-4 text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Conecte qualquer pasta do seu computador para navegar, organizar e editar documentos Word, planilhas Excel com fórmulas, PDFs interativos, código, Markdown e mídia sem enviar arquivos para servidores externos.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onConnectFolder}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
              >
                <FolderPlus className="w-4 h-4" />
                <span>Conectar Pasta do HD Local</span>
              </button>

              <button
                type="button"
                onClick={onFallbackFolder}
                className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                <FolderOpen className="w-4 h-4" />
                <span>Selecionar pasta (Fallback)</span>
              </button>

              <button
                type="button"
                onClick={onFallbackFiles}
                className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <FileUp className="w-4 h-4" />
                <span>Abrir arquivos avulsos</span>
              </button>
            </div>

            {!fsApiSupported && (
              <p className="mt-4 text-xs text-amber-700 dark:text-amber-400">
                Seu navegador não expõe a File System Access API diretamente. Utilize a opção de seleção de pasta ou arquivos avulsos (modo fallback com exportação via download).
              </p>
            )}
          </div>

          {/* Supported formats overview */}
          <div className="mt-14 pt-10 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            <div>
              <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Word (.docx)
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Leitura fiel com Mammoth, edição rich-text e gravação de .docx válido com histórico de versões.
              </p>
            </div>
            <div>
              <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Excel e CSV (.xlsx)
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Grade multi-aba com fórmulas (=SOMA, =MÉDIA, =MÍN, =MÁX), congelamento e separador CSV.
              </p>
            </div>
            <div>
              <FileText className="w-5 h-5 text-red-600 dark:text-red-400" />
              <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Documentos PDF
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Miniaturas reais, assinatura à mão livre, anotações arrastáveis, rotação, reordenação e mesclagem.
              </p>
            </div>
            <div>
              <FileCode2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Código, Markdown e Busca
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Realce de sintaxe, localizar/substituir, comparador Diff e busca por conteúdo em segundo plano.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Reauthorization prompt screen when previous handle exists in IndexedDB
  if (permissionMode === 'prompt' || permissionMode === 'denied') {
    return (
      <div className="flex-1 overflow-y-auto bg-white dark:bg-slate-900 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
            {permissionMode === 'denied' ? (
              <ShieldAlert className="w-6 h-6" />
            ) : (
              <HardDrive className="w-6 h-6" />
            )}
          </div>
          <h2 className="mt-4 font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {permissionMode === 'denied'
              ? 'Permissão de acesso bloqueada'
              : `Reconectar pasta "${rootName}"`}
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            {permissionMode === 'denied'
              ? 'O navegador negou acesso à pasta local. Você pode solicitar permissão novamente, escolher outra pasta ou abrir no modo fallback.'
              : 'Por segurança do navegador, confirme a permissão de leitura e escrita para retomar o acesso aos arquivos desta pasta.'}
          </p>
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onReauthorize}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reautorizar acesso</span>
            </button>
            <button
              type="button"
              onClick={onConnectFolder}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Trocar pasta
            </button>
          </div>
        </div>
      </div>
    );
  }

  const renderEntryMenu = (entry: LocalEntry) => (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpenMenuPath((curr) => (curr === entry.path ? null : entry.path));
        }}
        className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        aria-label={`Ações para ${entry.name}`}
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {openMenuPath === entry.path && (
        <div className="absolute right-0 mt-1 w-48 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg py-1 z-30">
          <button
            type="button"
            onClick={() => {
              setOpenMenuPath(null);
              onOpenEntry(entry);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
          >
            <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
            <span>
              {entry.kind === 'directory' ? 'Abrir pasta' : 'Abrir / Editar'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setOpenMenuPath(null);
              onFocusEntry(entry, true);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
          >
            <Eye className="w-3.5 h-3.5 text-slate-400" />
            <span>Detalhes e prévia</span>
          </button>

          {entry.kind === 'file' && (
            <button
              type="button"
              onClick={() => {
                setOpenMenuPath(null);
                onToggleFavorite(entry);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  favorites.has(entry.path)
                    ? 'text-amber-500 fill-amber-500'
                    : 'text-slate-400'
                }`}
              />
              <span>
                {favorites.has(entry.path)
                  ? 'Remover dos favoritos'
                  : 'Adicionar aos favoritos'}
              </span>
            </button>
          )}

          {entry.kind === 'file' && (
            <button
              type="button"
              onClick={() => {
                setOpenMenuPath(null);
                onDownloadEntry(entry);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              <Download className="w-3.5 h-3.5 text-slate-400" />
              <span>Baixar cópia</span>
            </button>
          )}

          {entry.kind === 'file' && (
            <button
              type="button"
              onClick={() => {
                setOpenMenuPath(null);
                onEncryptOrDecryptEntry(entry);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              {entry.extension.toLowerCase() === 'ldenc' ? (
                <>
                  <Unlock className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Descriptografar (.ldenc)</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5 text-amber-500" />
                  <span>Criptografar (AES-256)</span>
                </>
              )}
            </button>
          )}

          {canMutate && (
            <>
              <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
              <button
                type="button"
                onClick={() => {
                  setOpenMenuPath(null);
                  onRenameEntry(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <Pencil className="w-3.5 h-3.5 text-slate-400" />
                <span>Renomear</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenuPath(null);
                  onDeleteEntry(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 text-left"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir do HD</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );

  const dragSummaryLabel =
    draggedEntries.length === 1
      ? `"${draggedEntries[0].name}"`
      : `${draggedEntries.length} itens`;

  return (
    <div
      className="relative flex-1 flex flex-col min-w-0 min-h-0 bg-white dark:bg-slate-900"
      onDragEnter={handleContainerDragEnter}
      onDragOver={handleContainerDragOver}
      onDragLeave={handleContainerDragLeave}
      onDrop={handleContainerDrop}
    >
      {/* OS External File Dropzone Overlay */}
      {externalDragOver && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/90 dark:bg-blue-950/85 backdrop-blur-[2px] flex flex-col items-center justify-center text-center p-6">
          <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center mb-3 shadow-sm">
            <Upload className="w-6 h-6" />
          </div>
          <p className="text-base font-semibold text-blue-900 dark:text-blue-100">
            Solte arquivos do computador para importar
          </p>
          <p className="text-xs text-blue-700 dark:text-blue-300 mt-1">
            Destino: &ldquo;{currentPath || rootName}&rdquo;
            {permissionMode === 'fallback'
              ? ' (adicionado à sessão atual)'
              : ' (gravação direta no HD local)'}
          </p>
        </div>
      )}

      {/* Contextual sub-header: Breadcrumbs + Sort + View switcher + Details toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
        {/* Left: Breadcrumbs or section heading */}
        <div className="flex items-center gap-1 min-w-0 flex-wrap">
          {activeSection === 'drive' &&
          !searchQuery.trim() &&
          activeFilter === 'all' &&
          !activeTag ? (
            <nav
              aria-label="Navegação de pastas"
              className="flex items-center gap-1 min-w-0 flex-wrap"
            >
              <button
                type="button"
                onClick={() => onNavigatePath('')}
                onDragOver={(e) =>
                  handleTargetDragOver(e, '', rootName || 'Pasta raiz')
                }
                onDragLeave={(e) => handleTargetDragLeave(e, '')}
                onDrop={(e) => handleTargetDrop(e, '')}
                className={`px-2 py-1 rounded-md text-sm font-medium transition-colors truncate max-w-[200px] ${
                  dropTarget?.path === ''
                    ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 ring-2 ring-blue-500'
                    : breadcrumbs.length === 0
                      ? 'text-slate-900 dark:text-slate-100 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {rootName}
              </button>
              {breadcrumbs.map((segment, index) => {
                const fullPath = breadcrumbs.slice(0, index + 1).join('/');
                const isLast = index === breadcrumbs.length - 1;
                const isDropHere = dropTarget?.path === fullPath;
                return (
                  <div
                    key={fullPath}
                    className="flex items-center gap-1 min-w-0"
                  >
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    <button
                      type="button"
                      onClick={() => onNavigatePath(fullPath)}
                      onDragOver={(e) =>
                        handleTargetDragOver(e, fullPath, segment)
                      }
                      onDragLeave={(e) => handleTargetDragLeave(e, fullPath)}
                      onDrop={(e) => handleTargetDrop(e, fullPath)}
                      className={`px-2 py-1 rounded-md text-sm transition-colors truncate max-w-[180px] ${
                        isDropHere
                          ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 ring-2 ring-blue-500 font-medium'
                          : isLast
                            ? 'text-slate-900 dark:text-slate-100 font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {segment}
                    </button>
                  </div>
                );
              })}
            </nav>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              {activeTag && (
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: activeTag.color }}
                />
              )}
              <h1 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {searchQuery.trim()
                  ? searchMode === 'content'
                    ? `Conteúdo: "${searchQuery.trim()}"`
                    : `Resultados para "${searchQuery.trim()}"`
                  : activeTag
                    ? `Etiqueta: ${activeTag.name}`
                    : activeSection === 'recent'
                      ? 'Arquivos Recentes'
                      : activeSection === 'favorites'
                        ? 'Favoritos'
                        : FILTER_TITLES[activeFilter]}
              </h1>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                · {entries.length} {entries.length === 1 ? 'item' : 'itens'}
              </span>
              {indexing && (
                <span className="text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap">
                  · Indexando subpastas...
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Sort, View & Details controls */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1">
            <select
              value={sortField}
              onChange={(e) => onChangeSortField(e.target.value as SortField)}
              aria-label="Ordenar por"
              className="h-8 px-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="name">Nome</option>
              <option value="lastModified">Modificação</option>
              <option value="size">Tamanho</option>
              <option value="category">Tipo</option>
            </select>
            <button
              type="button"
              onClick={onToggleSortDirection}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              title={
                sortDirection === 'asc'
                  ? 'Ordem crescente (clique para inverter)'
                  : 'Ordem decrescente (clique para inverter)'
              }
              aria-label="Inverter direção da ordenação"
            >
              {sortDirection === 'asc' ? (
                <ArrowUpAZ className="w-4 h-4" />
              ) : (
                <ArrowDownAZ className="w-4 h-4" />
              )}
            </button>
          </div>

          <div
            className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800"
            role="group"
            aria-label="Modo de visualização"
          >
            <button
              type="button"
              onClick={() => onChangeViewMode('list')}
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Visualização em Lista"
              aria-label="Visualização em Lista"
            >
              <List className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode('grid')}
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Visualização em Grade"
              aria-label="Visualização em Grade"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleDetails}
            className={`p-1.5 rounded-lg border transition-colors ${
              detailsOpen
                ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
            title="Painel lateral de detalhes e prévia rápida (Espaço)"
            aria-label="Alternar painel de detalhes"
          >
            <PanelRight className="w-4 h-4" />
          </button>

          {permissionMode === 'granted' && (
            <button
              type="button"
              onClick={onRefresh}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              title="Atualizar listagem do HD local"
              aria-label="Atualizar pasta"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Contextual Batch Action Bar */}
      {selectedPaths.size > 0 && (
        <div className="px-4 sm:px-6 py-2 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 text-xs font-medium text-blue-800 dark:text-blue-200">
            <span className="tabular-nums">
              {selectedPaths.size}{' '}
              {selectedPaths.size === 1 ? 'selecionado' : 'selecionados'}
            </span>
            <button
              type="button"
              onClick={onToggleSelectAll}
              className="underline hover:no-underline text-blue-700 dark:text-blue-300"
            >
              {allSelected ? 'Desmarcar todos' : 'Selecionar todos'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={exportingZip}
              onClick={onBatchDownloadZip}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {exportingZip ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Archive className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              )}
              <span>{exportingZip ? 'Compactando...' : 'Baixar .ZIP'}</span>
            </button>

            {canCompareSelected && (
              <button
                type="button"
                onClick={onCompareSelected}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 whitespace-nowrap"
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                <span>Comparar 2 arquivos</span>
              </button>
            )}

            {canMutate && selectedPaths.size >= 2 && (
              <button
                type="button"
                onClick={onBatchRename}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <TextCursorInput className="w-3.5 h-3.5 text-slate-500" />
                <span>Renomear em lote</span>
              </button>
            )}

            {canMutate && (
              <button
                type="button"
                onClick={onBatchMoveCopy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <FolderInput className="w-3.5 h-3.5 text-slate-500" />
                <span>Mover / Copiar</span>
              </button>
            )}

            <button
              type="button"
              onClick={onBatchFavorite}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Star className="w-3.5 h-3.5 text-amber-500" />
              <span>Favoritar</span>
            </button>

            {canMutate && (
              <button
                type="button"
                onClick={onBatchDelete}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClearSelection}
              className="p-1.5 rounded-lg text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60"
              title="Limpar seleção"
              aria-label="Limpar seleção"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Fallback mode subtle notice */}
      {permissionMode === 'fallback' && (
        <div className="px-6 py-2 bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 shrink-0">
          <span>
            Pasta carregada em modo fallback (leitura direta). Ao salvar edições em documentos, planilhas ou PDFs, uma cópia atualizada será baixada automaticamente.
          </span>
          {fsApiSupported && (
            <button
              type="button"
              onClick={onConnectFolder}
              className="font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Ativar gravação direta no HD
            </button>
          )}
        </div>
      )}

      {/* Main file viewport */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
        {loading && entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Loader2 className="w-6 h-6 text-blue-600 dark:text-blue-400 animate-spin mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Lendo pasta local...
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Carregando arquivos diretamente do disco.
            </p>
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <FolderOpen className="w-10 h-10 text-slate-300 dark:text-slate-700 mb-3" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isGlobalQuery
                ? 'Nenhum arquivo encontrado'
                : 'Esta pasta está vazia'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
              {isGlobalQuery
                ? searchMode === 'content' && searchQuery.trim().length === 1
                  ? 'Digite pelo menos 2 caracteres para buscar dentro do conteúdo dos arquivos.'
                  : 'Nenhum item corresponde ao filtro ou termo de busca atual.'
                : 'Arraste arquivos do computador para cá ou use o botão "+ Novo" na barra superior.'}
            </p>
            {isGlobalQuery && (
              <button
                type="button"
                onClick={onClearSearchAndFilter}
                className="mt-4 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Limpar filtros
              </button>
            )}
          </div>
        ) : viewMode === 'list' ? (
          /* LIST VIEW */
          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pl-2 pr-1 w-9">
                    <button
                      type="button"
                      onClick={onToggleSelectAll}
                      className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                        allSelected
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'border-slate-300 dark:border-slate-600 hover:border-blue-500'
                      }`}
                      aria-label={
                        allSelected
                          ? 'Desmarcar todos os itens'
                          : 'Selecionar todos os itens'
                      }
                    >
                      {allSelected && <Check className="w-3 h-3" />}
                    </button>
                  </th>
                  <th className="py-2.5 pl-2 pr-4 font-medium">Nome</th>
                  <th className="py-2.5 px-3 font-medium hidden md:table-cell">
                    Tipo
                  </th>
                  <th className="py-2.5 px-3 font-medium hidden sm:table-cell">
                    Última modificação
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right hidden sm:table-cell">
                    Tamanho
                  </th>
                  <th className="py-2.5 pl-2 pr-1 w-24 text-right font-medium">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {entries.map((entry) => {
                  const isFav = favorites.has(entry.path);
                  const isSelected = selectedPaths.has(entry.path);
                  const isFocused = focusedEntryPath === entry.path;
                  const entryMeta = annotationsMap[entry.path];
                  const entryTags = (entryMeta?.tags ?? [])
                    .map((id) => tagById.get(id))
                    .filter((t): t is FileTag => Boolean(t));
                  const isDragging = draggedEntries.some(
                    (d) => d.path === entry.path
                  );
                  const isTransferring = transferringPath === entry.path;
                  const isDropTarget =
                    entry.kind === 'directory' &&
                    dropTarget?.path === entry.path;
                  const contentHit =
                    searchMode === 'content'
                      ? contentHitMap.get(entry.path)
                      : undefined;

                  return (
                    <tr
                      key={entry.path}
                      draggable={canMutate && transferringPath === null}
                      onDragStart={(e) => handleDragStart(e, entry)}
                      onDragEnd={handleDragEnd}
                      onDragOver={
                        entry.kind === 'directory'
                          ? (e) =>
                              handleTargetDragOver(e, entry.path, entry.name)
                          : undefined
                      }
                      onDragLeave={
                        entry.kind === 'directory'
                          ? (e) => handleTargetDragLeave(e, entry.path)
                          : undefined
                      }
                      onDrop={
                        entry.kind === 'directory'
                          ? (e) => handleTargetDrop(e, entry.path)
                          : undefined
                      }
                      onClick={(e) => handleItemClick(e, entry)}
                      onDoubleClick={() => onOpenEntry(entry)}
                      className={`group h-11 cursor-pointer transition-colors ${
                        isDropTarget
                          ? 'bg-blue-50 dark:bg-blue-950/60 ring-2 ring-inset ring-blue-500'
                          : isSelected || isFocused
                            ? 'bg-blue-50/70 dark:bg-blue-950/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
                    >
                      <td
                        className="py-2 pl-2 pr-1 w-9"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleSelectEntry(entry, {
                            shiftKey: e.shiftKey,
                            ctrlOrMeta: true,
                          });
                        }}
                      >
                        <button
                          type="button"
                          className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                            isSelected
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'border-slate-300 dark:border-slate-600 opacity-0 group-hover:opacity-100 hover:border-blue-500'
                          }`}
                          aria-label={`Selecionar ${entry.name}`}
                        >
                          {isSelected && <Check className="w-3 h-3" />}
                        </button>
                      </td>
                      <td className="py-2 pl-2 pr-4 max-w-[320px] sm:max-w-[460px]">
                        <div className="flex items-center gap-3 min-w-0">
                          {isTransferring ? (
                            <Loader2 className="w-5 h-5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                          ) : entry.extension.toLowerCase() === 'ldenc' ? (
                            <Lock className="w-5 h-5 text-amber-500 shrink-0" />
                          ) : (
                            <FileTypeIcon
                              category={entry.category}
                              extension={entry.extension}
                              className="w-5 h-5"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                {entry.name}
                              </span>
                              {entryTags.length > 0 && (
                                <span className="inline-flex items-center gap-1 shrink-0">
                                  {entryTags.map((t) => (
                                    <span
                                      key={t.id}
                                      className="w-2 h-2 rounded-full"
                                      style={{ backgroundColor: t.color }}
                                      title={`Etiqueta: ${t.name}`}
                                    />
                                  ))}
                                </span>
                              )}
                              {entryMeta?.note?.trim() && (
                                <span
                                  title={`Nota: ${entryMeta.note}`}
                                  className="text-amber-500 shrink-0"
                                >
                                  <StickyNote className="w-3.5 h-3.5" />
                                </span>
                              )}
                              {isDropTarget && (
                                <span className="text-xs font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0">
                                  · {isCopyDrag ? 'Copiar aqui' : 'Mover aqui'}
                                </span>
                              )}
                            </div>
                            {contentHit ? (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                <span className="text-blue-600 dark:text-blue-400 font-medium tabular-nums">
                                  {contentHit.matchCount}{' '}
                                  {contentHit.matchCount === 1
                                    ? 'ocorrência'
                                    : 'ocorrências'}
                                </span>
                                {' · '}
                                <span>{contentHit.snippet}</span>
                              </div>
                            ) : (
                              isGlobalQuery &&
                              entry.parentPath && (
                                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                                  {entry.parentPath}
                                </div>
                              )
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-2 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap hidden md:table-cell">
                        {getCategoryLabel(entry.category, entry.extension)}
                      </td>
                      <td className="py-2 px-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums hidden sm:table-cell">
                        {entry.kind === 'directory'
                          ? '—'
                          : formatDate(entry.lastModified)}
                      </td>
                      <td className="py-2 px-3 text-xs text-slate-500 dark:text-slate-400 text-right whitespace-nowrap font-mono tabular-nums hidden sm:table-cell">
                        {entry.kind === 'directory' ? '—' : formatBytes(entry.size)}
                      </td>
                      <td className="py-2 pl-2 pr-1">
                        <div className="flex items-center justify-end gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onFocusEntry(entry, true);
                            }}
                            className="p-1.5 rounded-md text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title="Prévia rápida e detalhes"
                            aria-label={`Ver detalhes de ${entry.name}`}
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {entry.kind === 'file' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite(entry);
                              }}
                              className={`p-1.5 rounded-md transition-colors ${
                                isFav
                                  ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/50'
                                  : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                              title={
                                isFav
                                  ? 'Remover dos favoritos'
                                  : 'Adicionar aos favoritos'
                              }
                              aria-label={
                                isFav
                                  ? `Remover ${entry.name} dos favoritos`
                                  : `Favoritar ${entry.name}`
                              }
                            >
                              <Star
                                className={`w-4 h-4 ${isFav ? 'fill-amber-500' : ''}`}
                              />
                            </button>
                          )}
                          {renderEntryMenu(entry)}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* GRID VIEW */
          <div className="space-y-8">
            {folders.length > 0 && (
              <section>
                <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
                  Pastas ({folders.length})
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                  {folders.map((folder) => {
                    const isSelected = selectedPaths.has(folder.path);
                    const isFocused =
                      detailsOpen && focusedEntryPath === folder.path;
                    const isDragging = draggedEntries.some(
                      (d) => d.path === folder.path
                    );
                    const isTransferring = transferringPath === folder.path;
                    const isDropTarget = dropTarget?.path === folder.path;

                    return (
                      <div
                        key={folder.path}
                        draggable={canMutate && transferringPath === null}
                        onDragStart={(e) => handleDragStart(e, folder)}
                        onDragEnd={handleDragEnd}
                        onDragOver={(e) =>
                          handleTargetDragOver(e, folder.path, folder.name)
                        }
                        onDragLeave={(e) =>
                          handleTargetDragLeave(e, folder.path)
                        }
                        onDrop={(e) => handleTargetDrop(e, folder.path)}
                        onClick={(e) => handleItemClick(e, folder)}
                        onDoubleClick={() => onOpenEntry(folder)}
                        className={`group flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl border cursor-pointer transition-colors ${
                          isDropTarget
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 ring-2 ring-blue-500/40'
                            : isSelected || isFocused
                              ? 'border-blue-400 dark:border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                        } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleSelectEntry(folder, {
                                shiftKey: e.shiftKey,
                                ctrlOrMeta: true,
                              });
                            }}
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-slate-300 dark:border-slate-600 opacity-0 group-hover:opacity-100 hover:border-blue-500'
                            }`}
                            aria-label={`Selecionar ${folder.name}`}
                          >
                            {isSelected && <Check className="w-3 h-3" />}
                          </button>
                          {isTransferring ? (
                            <Loader2 className="w-5 h-5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                          ) : (
                            <FileTypeIcon category="folder" className="w-5 h-5" />
                          )}
                          <div className="min-w-0">
                            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate block">
                              {folder.name}
                            </span>
                            {isDropTarget && (
                              <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 block">
                                {isCopyDrag
                                  ? 'Solte para copiar'
                                  : 'Solte para mover'}
                              </span>
                            )}
                          </div>
                        </div>
                        {renderEntryMenu(folder)}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {files.length > 0 && (
              <section>
                <h2 className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
                  Arquivos ({files.length})
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
                  {files.map((file) => {
                    const isFav = favorites.has(file.path);
                    const isSelected = selectedPaths.has(file.path);
                    const isFocused = focusedEntryPath === file.path;
                    const entryMeta = annotationsMap[file.path];
                    const entryTags = (entryMeta?.tags ?? [])
                      .map((id) => tagById.get(id))
                      .filter((t): t is FileTag => Boolean(t));
                    const isImgFile = isImageExtension(
                      file.extension.toLowerCase()
                    );
                    const isDragging = draggedEntries.some(
                      (d) => d.path === file.path
                    );
                    const isTransferring = transferringPath === file.path;
                    const contentHit =
                      searchMode === 'content'
                        ? contentHitMap.get(file.path)
                        : undefined;

                    return (
                      <div
                        key={file.path}
                        draggable={canMutate && transferringPath === null}
                        onDragStart={(e) => handleDragStart(e, file)}
                        onDragEnd={handleDragEnd}
                        onClick={(e) => handleItemClick(e, file)}
                        onDoubleClick={() => onOpenEntry(file)}
                        className={`group flex flex-col justify-between p-4 rounded-xl border cursor-pointer transition-colors ${
                          isSelected || isFocused
                            ? 'border-blue-400 dark:border-blue-600 bg-blue-50/60 dark:bg-blue-950/30'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/50 dark:hover:bg-slate-800/40'
                        } ${isDragging || isTransferring ? 'opacity-45' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleSelectEntry(file, {
                                  shiftKey: e.shiftKey,
                                  ctrlOrMeta: true,
                                });
                              }}
                              className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                isSelected
                                  ? 'bg-blue-600 border-blue-600 text-white'
                                  : 'border-slate-300 dark:border-slate-600 opacity-0 group-hover:opacity-100 hover:border-blue-500'
                              }`}
                              aria-label={`Selecionar ${file.name}`}
                            >
                              {isSelected && <Check className="w-3 h-3" />}
                            </button>
                            <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                              {isTransferring ? (
                                <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin" />
                              ) : file.extension.toLowerCase() === 'ldenc' ? (
                                <Lock className="w-4 h-4 text-amber-500" />
                              ) : (
                                <FileTypeIcon
                                  category={file.category}
                                  extension={file.extension}
                                  className="w-4 h-4"
                                />
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onFocusEntry(file, true);
                              }}
                              className="p-1.5 rounded-md text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                              title="Detalhes e prévia"
                              aria-label={`Ver detalhes de ${file.name}`}
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite(file);
                              }}
                              className={`p-1.5 rounded-md transition-colors ${
                                isFav
                                  ? 'text-amber-500'
                                  : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500'
                              }`}
                              aria-label={`Favoritar ${file.name}`}
                            >
                              <Star
                                className={`w-4 h-4 ${isFav ? 'fill-amber-500' : ''}`}
                              />
                            </button>
                            {renderEntryMenu(file)}
                          </div>
                        </div>

                        {isImgFile && <GridImageThumbnail entry={file} />}

                        <div className="mt-3 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate"
                              title={file.name}
                            >
                              {file.name}
                            </span>
                            {entryMeta?.note?.trim() && (
                              <span
                                title={`Nota: ${entryMeta.note}`}
                                className="text-amber-500 shrink-0"
                              >
                                <StickyNote className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            <span className="truncate">
                              {file.extension
                                ? file.extension.toUpperCase()
                                : 'ARQ'}{' '}
                              · {formatBytes(file.size)}
                            </span>
                            {entryTags.length > 0 && (
                              <span className="inline-flex items-center gap-1 shrink-0">
                                {entryTags.map((t) => (
                                  <span
                                    key={t.id}
                                    className="w-2 h-2 rounded-full"
                                    style={{ backgroundColor: t.color }}
                                    title={`Etiqueta: ${t.name}`}
                                  />
                                ))}
                              </span>
                            )}
                          </div>
                          {contentHit && (
                            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                              <span className="text-blue-600 dark:text-blue-400 font-medium tabular-nums">
                                {contentHit.matchCount}x
                              </span>{' '}
                              {contentHit.snippet}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {/* Subtle contextual drag status indicator */}
      {draggedEntries.length > 0 && (
        <div
          className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg max-w-[90vw]"
          role="status"
          aria-live="polite"
        >
          {isCopyDrag ? (
            <Copy className="w-4 h-4 shrink-0 text-blue-400 dark:text-blue-600" />
          ) : (
            <FolderInput className="w-4 h-4 shrink-0 text-blue-400 dark:text-blue-600" />
          )}
          <span className="truncate">
            {dropTarget
              ? `${isCopyDrag ? 'Copiar' : 'Mover'} ${dragSummaryLabel} para "${dropTarget.label}"`
              : `Arrastando ${dragSummaryLabel} — solte em uma pasta ou no caminho acima`}
          </span>
          <span className="hidden sm:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">
            · {isCopyDrag ? 'Modo cópia' : 'Segure Alt/Ctrl para copiar'}
          </span>
        </div>
      )}
    </div>
  );
}
