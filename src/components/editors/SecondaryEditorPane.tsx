import {
  forwardRef,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ChevronDown,
  Columns2,
  Download,
  FileCode2,
  FolderOpen,
  Loader2,
  Maximize2,
  PenTool,
  Save,
  Search,
  Type,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  FileSystemWriteError,
  readEntryAsArrayBuffer,
  readEntryFile,
  writeEntryToDisk,
} from '../../services/fileSystem';
import { saveFileSnapshot } from '../../services/storage';
import type { LocalEntry, PermissionMode } from '../../types/files';
import { formatBytes } from '../../utils/fileHelpers';
import { humanizeFileReadError } from '../../utils/readErrors';
import { FileTypeIcon } from '../FileTypeIcon';
import type { EditorHandle } from './types';

const DocxEditor = lazy(() =>
  import('./DocxEditor').then((m) => ({ default: m.DocxEditor }))
);
const MediaViewer = lazy(() =>
  import('./MediaViewer').then((m) => ({ default: m.MediaViewer }))
);
const PdfEditor = lazy(() =>
  import('./PdfEditor').then((m) => ({ default: m.PdfEditor }))
);
const SheetEditor = lazy(() =>
  import('./SheetEditor').then((m) => ({ default: m.SheetEditor }))
);
const TextCodeEditor = lazy(() =>
  import('./TextCodeEditor').then((m) => ({ default: m.TextCodeEditor }))
);
const ZipViewer = lazy(() =>
  import('./ZipViewer').then((m) => ({ default: m.ZipViewer }))
);
const EpubViewer = lazy(() =>
  import('./EpubViewer').then((m) => ({ default: m.EpubViewer }))
);
const FontViewer = lazy(() =>
  import('./FontViewer').then((m) => ({ default: m.FontViewer }))
);
const RichDocViewer = lazy(() =>
  import('./RichDocViewer').then((m) => ({ default: m.RichDocViewer }))
);
const SqliteViewer = lazy(() =>
  import('./SqliteViewer').then((m) => ({ default: m.SqliteViewer }))
);

const EDITABLE_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp']);

type PickerFilter = 'all' | 'docs' | 'pdf' | 'sheets' | 'text' | 'media';

export interface SecondaryEditorPaneHandle {
  save: () => Promise<boolean>;
  isDirty: () => boolean;
}

interface SecondaryEditorPaneProps {
  entry: LocalEntry | null;
  primaryEntry: LocalEntry;
  openTabs: LocalEntry[];
  siblings: LocalEntry[];
  allWorkspaceFiles: LocalEntry[];
  workspaceKey: string;
  permissionMode: PermissionMode;
  isActivePane: boolean;
  onActivatePane: () => void;
  onSelectEntry: (entry: LocalEntry) => void;
  onSwapPanes: () => void;
  onPromoteToFullScreen: (entry: LocalEntry) => void;
  onClosePane: () => void;
  onSaved: (
    entry: LocalEntry,
    meta: { size: number; lastModified: number }
  ) => void;
  onSaveCompanionFile?: (
    fileName: string,
    data: Blob | Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onExtractZipFiles?: (
    archiveName: string,
    items: { relativePath: string; data: Uint8Array }[]
  ) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  onNotify: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
    action?: { label: string; onClick: () => void };
  }) => void;
}

function matchesPickerFilter(file: LocalEntry, filter: PickerFilter): boolean {
  if (filter === 'all') return true;
  const ext = file.extension.toLowerCase();
  if (filter === 'pdf') return file.editorKind === 'pdf' || ext === 'pdf';
  if (filter === 'docs') {
    return (
      file.editorKind === 'docx' ||
      file.editorKind === 'rich-read' ||
      file.editorKind === 'epub' ||
      ext === 'docx' ||
      ext === 'doc' ||
      ext === 'odt' ||
      ext === 'rtf' ||
      ext === 'epub'
    );
  }
  if (filter === 'sheets') return file.editorKind === 'spreadsheet';
  if (filter === 'text') return file.editorKind === 'text';
  if (filter === 'media') return file.editorKind === 'media';
  return true;
}

export const SecondaryEditorPane = forwardRef<
  SecondaryEditorPaneHandle,
  SecondaryEditorPaneProps
>(function SecondaryEditorPane(
  {
    entry,
    primaryEntry,
    openTabs,
    siblings,
    allWorkspaceFiles,
    workspaceKey,
    permissionMode,
    isActivePane,
    onActivatePane,
    onSelectEntry,
    onSwapPanes,
    onPromoteToFullScreen,
    onClosePane,
    onSaved,
    onSaveCompanionFile,
    onExtractZipFiles,
    onDirtyChange,
    onNotify,
  },
  ref
) {
  const editorRef = useRef<EditorHandle>(null);
  const pickerDropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{
    bytesWritten: number;
    totalBytes: number;
  } | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [writeErrorBanner, setWriteErrorBanner] = useState<string | null>(null);
  const [activePdfTool, setActivePdfTool] = useState<string>('select');

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerFilter, setPickerFilter] = useState<PickerFilter>('all');

  const [pendingAction, setPendingAction] = useState<
    | null
    | { type: 'close' }
    | { type: 'switch'; target: LocalEntry }
    | { type: 'promote'; target: LocalEntry }
    | { type: 'swap' }
  >(null);

  // Sync dirty state up to EditorModal
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // Reset per-file transient UI state when secondary entry changes
  useEffect(() => {
    setIsDirty(false);
    setEditorError(null);
    setWriteErrorBanner(null);
    setJustSaved(false);
    setSaveProgress(null);
    setActivePdfTool('select');
    setSwitcherOpen(false);
    setPendingAction(null);
  }, [entry?.path]);

  // Focus search input when opening switcher or empty picker
  useEffect(() => {
    if (switcherOpen || !entry) {
      const id = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 30);
      return () => window.clearTimeout(id);
    }
  }, [entry, switcherOpen]);

  // Close switcher dropdown on outside click
  useEffect(() => {
    if (!switcherOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (
        pickerDropdownRef.current &&
        !pickerDropdownRef.current.contains(e.target as Node)
      ) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [switcherOpen]);

  const isEditable = useMemo(() => {
    if (!entry) return false;
    return (
      entry.editorKind === 'docx' ||
      entry.editorKind === 'spreadsheet' ||
      entry.editorKind === 'pdf' ||
      entry.editorKind === 'text' ||
      (entry.editorKind === 'media' &&
        EDITABLE_IMAGE_EXTS.has(entry.extension.toLowerCase()))
    );
  }, [entry]);

  const canWriteDirect =
    permissionMode === 'granted' && Boolean(entry?.handle) && isEditable;

  const commitWriteToDisk = useCallback(
    async (payload: Blob | Uint8Array | string): Promise<boolean> => {
      if (!entry) return false;
      try {
        try {
          const previousBytes = await readEntryAsArrayBuffer(entry);
          await saveFileSnapshot(
            workspaceKey,
            entry.path,
            entry.name,
            entry.mimeType,
            previousBytes
          );
        } catch {
          // Non-fatal snapshot failure
        }

        const updatedMeta = await writeEntryToDisk(entry, payload, {
          onProgress: (bytesWritten, totalBytes) =>
            setSaveProgress({ bytesWritten, totalBytes }),
        });
        onSaved(entry, updatedMeta);
        setIsDirty(false);
        setJustSaved(true);
        window.setTimeout(() => setJustSaved(false), 2000);
        onNotify({
          type: 'success',
          title: 'Arquivo salvo no HD',
          description: `"${entry.name}" (painel direito) foi atualizado.`,
        });
        return true;
      } catch (err) {
        const msg =
          err instanceof FileSystemWriteError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Erro desconhecido ao salvar o arquivo no disco.';
        setWriteErrorBanner(msg);
        onNotify({
          type: 'error',
          title: 'Não foi possível gravar no HD',
          description: msg,
        });
        return false;
      } finally {
        setIsSaving(false);
        setSaveProgress(null);
      }
    },
    [entry, onNotify, onSaved, workspaceKey]
  );

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!entry || !editorRef.current || !isEditable || isSaving) return false;
    setIsSaving(true);
    setWriteErrorBanner(null);

    let payload: Blob | Uint8Array | string;
    try {
      payload = await editorRef.current.getPayload();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Falha ao gerar arquivo.';
      setWriteErrorBanner(msg);
      onNotify({
        type: 'error',
        title: 'Erro ao preparar salvamento',
        description: msg,
      });
      setIsSaving(false);
      return false;
    }

    if (!canWriteDirect) {
      downloadBlobAsFile(payload, entry.name, entry.mimeType);
      setIsDirty(false);
      setJustSaved(true);
      setIsSaving(false);
      window.setTimeout(() => setJustSaved(false), 2000);
      onNotify({
        type: 'info',
        title: 'Cópia atualizada baixada',
        description: `"${entry.name}" foi baixado com as edições (modo cópia).`,
      });
      return true;
    }

    return commitWriteToDisk(payload);
  }, [canWriteDirect, commitWriteToDisk, entry, isEditable, isSaving, onNotify]);

  useImperativeHandle(
    ref,
    () => ({
      save: handleSave,
      isDirty: () => isDirty,
    }),
    [handleSave, isDirty]
  );

  const handleDownloadCopy = useCallback(async () => {
    if (!entry) return;
    try {
      if (isEditable && editorRef.current) {
        const payload = await editorRef.current.getPayload();
        downloadBlobAsFile(payload, entry.name, entry.mimeType);
      } else {
        const file = await readEntryFile(entry);
        downloadBlobAsFile(file, entry.name, entry.mimeType);
      }
      onNotify({
        type: 'success',
        title: 'Cópia baixada',
        description: `"${entry.name}" salvo na pasta de downloads.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Erro ao baixar cópia',
        description: err instanceof Error ? err.message : 'Falha na leitura.',
      });
    }
  }, [entry, isEditable, onNotify]);

  const executeAction = useCallback(
    (
      action:
        | { type: 'close' }
        | { type: 'switch'; target: LocalEntry }
        | { type: 'promote'; target: LocalEntry }
        | { type: 'swap' }
    ) => {
      if (action.type === 'close') {
        onClosePane();
      } else if (action.type === 'switch') {
        setSwitcherOpen(false);
        onSelectEntry(action.target);
      } else if (action.type === 'promote') {
        onPromoteToFullScreen(action.target);
      } else if (action.type === 'swap') {
        onSwapPanes();
      }
    },
    [onClosePane, onPromoteToFullScreen, onSelectEntry, onSwapPanes]
  );

  const requestGuardedAction = useCallback(
    (
      action:
        | { type: 'close' }
        | { type: 'switch'; target: LocalEntry }
        | { type: 'promote'; target: LocalEntry }
        | { type: 'swap' }
    ) => {
      if (isDirty) {
        setPendingAction(action);
        return;
      }
      executeAction(action);
    },
    [executeAction, isDirty]
  );

  // Build deduplicated, searchable file picker groups
  const pickerGroups = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const matchesQuery = (f: LocalEntry) => {
      if (!matchesPickerFilter(f, pickerFilter)) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.path.toLowerCase().includes(q) ||
        f.extension.toLowerCase().includes(q)
      );
    };

    const seen = new Set<string>();
    const openTabFiles: LocalEntry[] = [];
    for (const t of openTabs) {
      if (t.kind !== 'file') continue;
      if (!matchesQuery(t)) continue;
      if (seen.has(t.path)) continue;
      seen.add(t.path);
      openTabFiles.push(t);
    }

    const siblingFiles: LocalEntry[] = [];
    for (const s of siblings) {
      if (s.kind !== 'file') continue;
      if (!matchesQuery(s)) continue;
      if (seen.has(s.path)) continue;
      seen.add(s.path);
      siblingFiles.push(s);
    }

    const otherWorkspaceFiles: LocalEntry[] = [];
    for (const f of allWorkspaceFiles) {
      if (f.kind !== 'file') continue;
      if (!matchesQuery(f)) continue;
      if (seen.has(f.path)) continue;
      seen.add(f.path);
      otherWorkspaceFiles.push(f);
      if (otherWorkspaceFiles.length >= 80) break;
    }

    return { openTabFiles, siblingFiles, otherWorkspaceFiles };
  }, [allWorkspaceFiles, openTabs, pickerFilter, pickerQuery, siblings]);

  const filterChips: { id: PickerFilter; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: 'docs', label: 'Word / Docs' },
    { id: 'pdf', label: 'PDF' },
    { id: 'sheets', label: 'Planilhas' },
    { id: 'text', label: 'Texto' },
    { id: 'media', label: 'Mídia' },
  ];

  const renderPickerList = (compact: boolean) => {
    const { openTabFiles, siblingFiles, otherWorkspaceFiles } = pickerGroups;
    const totalCount =
      openTabFiles.length + siblingFiles.length + otherWorkspaceFiles.length;

    const renderGroup = (title: string, items: LocalEntry[]) => {
      if (items.length === 0) return null;
      return (
        <div className="mb-3 last:mb-0">
          <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
            {title}
          </div>
          <div className="space-y-0.5">
            {items.map((item) => {
              const isLeft = item.path === primaryEntry.path;
              const isCurrentRight = entry?.path === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => {
                    if (isCurrentRight) {
                      setSwitcherOpen(false);
                      return;
                    }
                    if (entry) {
                      requestGuardedAction({ type: 'switch', target: item });
                    } else {
                      onSelectEntry(item);
                    }
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                    isCurrentRight
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <FileTypeIcon
                    category={item.category}
                    extension={item.extension}
                    className="w-4 h-4 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-medium truncate">
                        {item.name}
                      </span>
                      {isLeft && (
                        <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 shrink-0">
                          (na esquerda)
                        </span>
                      )}
                    </div>
                    {!compact && item.parentPath && (
                      <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                        {item.parentPath}
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                    {formatBytes(item.size)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      );
    };

    return (
      <div className="flex flex-col min-h-0 flex-1">
        <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={pickerQuery}
              onChange={(e) => setPickerQuery(e.target.value)}
              placeholder="Buscar documento por nome ou extensão..."
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
            {pickerQuery && (
              <button
                type="button"
                onClick={() => setPickerQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Limpar busca"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {filterChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setPickerFilter(chip.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  pickerFilter === chip.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {totalCount === 0 ? (
            <div className="py-10 px-4 text-center">
              <FolderOpen className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Nenhum documento encontrado
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                Tente outro termo de busca ou altere o filtro acima.
              </p>
            </div>
          ) : (
            <>
              {renderGroup('Guias abertas', openTabFiles)}
              {renderGroup('Pasta atual', siblingFiles)}
              {renderGroup('Outros arquivos da pasta', otherWorkspaceFiles)}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      data-editor-pane="right"
      data-pane-active={isActivePane ? 'true' : 'false'}
      onPointerDownCapture={onActivatePane}
      onFocusCapture={onActivatePane}
      className="flex flex-col h-full w-full min-w-0 min-h-0 bg-white dark:bg-slate-950 relative"
    >
      {/* Secondary Pane Compact Header */}
      <div
        className={`flex items-center justify-between gap-2 px-3 h-10 border-b shrink-0 transition-colors ${
          isActivePane
            ? 'bg-blue-50/50 dark:bg-blue-950/25 border-blue-200/80 dark:border-blue-900/60'
            : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div ref={pickerDropdownRef} className="relative flex items-center gap-2 min-w-0 flex-1">
          {entry ? (
            <button
              type="button"
              onClick={() => setSwitcherOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 px-2 py-1 -ml-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors min-w-0 max-w-full"
              title={`Trocar documento do painel direito (${entry.path})`}
            >
              <FileTypeIcon
                category={entry.category}
                extension={entry.extension}
                className="w-3.5 h-3.5 shrink-0"
              />
              <span
                className={`text-xs font-semibold truncate ${
                  isActivePane
                    ? 'text-blue-700 dark:text-blue-300'
                    : 'text-slate-800 dark:text-slate-200'
                }`}
              >
                {entry.name}
              </span>
              {isDirty && (
                <span
                  className="text-[11px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0"
                  title="Alterações não salvas neste painel"
                >
                  · Não salvo
                </span>
              )}
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>
          ) : (
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
              <Columns2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="truncate">Escolher segundo documento</span>
            </div>
          )}

          {entry && isActivePane && (
            <span className="hidden xl:inline text-[10px] font-medium text-blue-600/80 dark:text-blue-400/80 whitespace-nowrap shrink-0">
              Painel ativo
            </span>
          )}

          {switcherOpen && entry && (
            <div className="absolute left-0 top-full mt-1 w-80 sm:w-96 max-h-[420px] flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl z-50 overflow-hidden">
              {renderPickerList(true)}
            </div>
          )}
        </div>

        {/* Right Pane Actions */}
        <div className="flex items-center gap-1 shrink-0">
          {entry?.editorKind === 'pdf' && (
            <div
              className="hidden sm:inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 p-0.5 mr-0.5"
              role="group"
              aria-label="Anotar PDF no painel direito"
            >
              <button
                type="button"
                onClick={() =>
                  editorRef.current?.setPdfTool?.(
                    activePdfTool === 'text' ? 'select' : 'text'
                  )
                }
                className={`p-1 rounded text-xs transition-colors ${
                  activePdfTool === 'text'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
                title="Adicionar texto no PDF"
                aria-label="Texto PDF"
              >
                <Type className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  editorRef.current?.setPdfTool?.(
                    activePdfTool === 'draw' ? 'select' : 'draw'
                  )
                }
                className={`p-1 rounded text-xs transition-colors ${
                  activePdfTool === 'draw'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
                title="Desenhar sobre o PDF"
                aria-label="Desenhar PDF"
              >
                <PenTool className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {entry && isEditable && (
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={isSaving}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0"
              title={
                canWriteDirect
                  ? 'Salvar painel direito no HD (Ctrl+S quando este painel estiver ativo)'
                  : 'Baixar cópia com alterações'
              }
            >
              {isSaving ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : justSaved ? (
                <Check className="w-3 h-3" />
              ) : (
                <Save className="w-3 h-3" />
              )}
              <span className="tabular-nums">
                {isSaving
                  ? saveProgress && saveProgress.totalBytes > 0
                    ? `${Math.min(100, Math.round((saveProgress.bytesWritten / saveProgress.totalBytes) * 100))}%`
                    : 'Salvando'
                  : justSaved
                    ? 'Salvo'
                    : canWriteDirect
                      ? 'Salvar'
                      : 'Baixar'}
              </span>
            </button>
          )}

          {entry && (!isEditable || canWriteDirect) && (
            <button
              type="button"
              onClick={() => void handleDownloadCopy()}
              className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
              title="Baixar cópia deste arquivo"
              aria-label="Baixar cópia"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}

          {entry && (
            <>
              <button
                type="button"
                onClick={() => requestGuardedAction({ type: 'swap' })}
                className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                title="Trocar documentos de lado (esquerda ↔ direita)"
                aria-label="Trocar documentos de lado"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  requestGuardedAction({ type: 'promote', target: entry })
                }
                className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                title="Abrir este documento em tela cheia"
                aria-label="Abrir em tela cheia"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => requestGuardedAction({ type: 'close' })}
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            title="Fechar painel lado a lado"
            aria-label="Fechar painel lado a lado"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Write error banner for right pane */}
      {writeErrorBanner && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{writeErrorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleDownloadCopy()}
            className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white font-medium whitespace-nowrap shrink-0"
          >
            Baixar cópia
          </button>
        </div>
      )}

      {/* Main Content Area: Either Document Picker or Active Editor */}
      {!entry ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50/50 dark:bg-slate-950">
          <div className="px-4 pt-4 pb-2 shrink-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Abrir segundo documento lado a lado
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Escolha um Word, PDF, planilha, texto ou mídia para usar e editar
              simultaneamente com{' '}
              <span className="font-medium text-slate-700 dark:text-slate-300">
                {primaryEntry.name}
              </span>
              .
            </p>
          </div>
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden mx-3 mb-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            {renderPickerList(false)}
          </div>
        </div>
      ) : editorError ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <AlertTriangle className="w-9 h-9 text-red-500 mb-3" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Não foi possível abrir {entry.name}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mt-1">
            {humanizeFileReadError(editorError)}
          </p>
          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              Escolher outro arquivo
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadCopy()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Download className="w-3.5 h-3.5" />
              Baixar original
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
          <Suspense
            fallback={
              <div className="flex flex-col items-center justify-center h-full gap-2.5 text-slate-500 dark:text-slate-400">
                <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                <span className="text-xs font-medium">
                  Carregando {entry.name}...
                </span>
              </div>
            }
          >
            {entry.editorKind === 'docx' ? (
              <DocxEditor
                key={`split-docx-${entry.path}`}
                ref={editorRef}
                entry={entry}
                onDirtyChange={setIsDirty}
                onError={setEditorError}
                onSaveCompanionFile={onSaveCompanionFile}
              />
            ) : entry.editorKind === 'spreadsheet' ? (
              <SheetEditor
                key={`split-sheet-${entry.path}`}
                ref={editorRef}
                entry={entry}
                onDirtyChange={setIsDirty}
                onError={setEditorError}
                onSaveCompanionFile={onSaveCompanionFile}
              />
            ) : entry.editorKind === 'pdf' ? (
              <PdfEditor
                key={`split-pdf-${entry.path}`}
                ref={editorRef}
                entry={entry}
                onDirtyChange={setIsDirty}
                onError={setEditorError}
                onSaveCompanionFile={onSaveCompanionFile}
                onActivePdfToolChange={setActivePdfTool}
              />
            ) : entry.editorKind === 'text' ? (
              <TextCodeEditor
                key={`split-text-${entry.path}`}
                ref={editorRef}
                entry={entry}
                onDirtyChange={setIsDirty}
                onError={setEditorError}
              />
            ) : entry.editorKind === 'media' ? (
              <MediaViewer
                key={`split-media-${entry.path}`}
                ref={editorRef}
                entry={entry}
                workspaceKey={workspaceKey}
                onDirtyChange={setIsDirty}
                onError={setEditorError}
                onSaveCompanionFile={onSaveCompanionFile}
                canMutate={permissionMode === 'granted'}
                onEntryModified={onSaved}
              />
            ) : entry.editorKind === 'zip' ? (
              <ZipViewer
                key={`split-zip-${entry.path}`}
                entry={entry}
                canExtractToDisk={permissionMode === 'granted'}
                onError={setEditorError}
                onExtractFiles={onExtractZipFiles}
                onSaveArchiveBlob={
                  permissionMode === 'granted'
                    ? async (blob) => {
                        await commitWriteToDisk(blob);
                      }
                    : undefined
                }
              />
            ) : entry.editorKind === 'epub' ? (
              <EpubViewer
                key={`split-epub-${entry.path}`}
                entry={entry}
                workspaceKey={workspaceKey}
                onError={setEditorError}
              />
            ) : entry.editorKind === 'font' ? (
              <FontViewer
                key={`split-font-${entry.path}`}
                entry={entry}
                onError={setEditorError}
              />
            ) : entry.editorKind === 'rich-read' ? (
              <RichDocViewer
                key={`split-rich-${entry.path}`}
                ref={editorRef}
                entry={entry}
                onDirtyChange={setIsDirty}
                onError={setEditorError}
              />
            ) : entry.editorKind === 'sqlite' ? (
              <SqliteViewer
                key={`split-sqlite-${entry.path}`}
                ref={editorRef}
                entry={entry}
                onDirtyChange={setIsDirty}
                onError={setEditorError}
              />
            ) : (
              <div className="flex flex-col items-center justify-center h-full p-6 text-center">
                <FileCode2 className="w-9 h-9 text-slate-400 mb-2.5" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Visualização indisponível para .{entry.extension || 'bin'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mt-1">
                  Escolha outro documento ou baixe uma cópia deste arquivo.
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSwitcherOpen(true)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    Trocar arquivo
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadCopy()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Baixar cópia
                  </button>
                </div>
              </div>
            )}
          </Suspense>
        </div>
      )}

      {/* Unsaved Changes Confirmation Dialog scoped to Secondary Pane */}
      {pendingAction && entry && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-2xl">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Alterações não salvas no painel direito
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5">
              Você editou{' '}
              <strong className="font-medium text-slate-900 dark:text-slate-200">
                {entry.name}
              </strong>{' '}
              sem salvar no HD.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = pendingAction;
                  setPendingAction(null);
                  setIsDirty(false);
                  executeAction(act);
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white"
              >
                Descartar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const act = pendingAction;
                  setPendingAction(null);
                  const ok = await handleSave();
                  if (ok) {
                    executeAction(act);
                  }
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                Salvar e continuar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
