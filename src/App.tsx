import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Undo2 } from 'lucide-react';
import {
  BatchImageModal,
  type BatchImageOptions,
} from './components/BatchImageModal';
import { BatchRenameModal } from './components/BatchRenameModal';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { DetailsPanel } from './components/DetailsPanel';
import {
  ConfirmBatchDeleteDialog,
  ConfirmDeleteDialog,
  FolderPickerDialog,
  NamePromptDialog,
} from './components/Dialogs';
import { EditorModal } from './components/editors/EditorModal';
import { FileExplorer } from './components/FileExplorer';
import { OfflineIndicator } from './components/PWAControls';
import { Sidebar } from './components/Sidebar';
import { SplitPaneExplorer } from './components/SplitPaneExplorer';
import { TaskCenter } from './components/TaskCenter';
import { ToastContainer } from './components/ToastContainer';
import { TopBar } from './components/TopBar';
import { VaultCryptoModal } from './components/VaultCryptoModal';
import { ContentSearchController } from './services/contentSearch';
import {
  buildFallbackTreeFromFiles,
  checkHandlePermission,
  createFileInDirectory,
  createFolderInDirectory,
  createProjectInDirectory,
  createZipFromEntries,
  deleteEntryFromDirectory,
  downloadBlobAsFile,
  emptyTrashDirectory,
  importExternalFilesToDirectory,
  importExternalFolderToDirectory,
  indexDirectoryRecursive,
  isFileSystemAccessSupported,
  listDirectoryEntries,
  listTrashEntries,
  moveEntryToTrash,
  moveOrCopyEntryToDirectory,
  permanentlyDeleteTrashEntry,
  pickLocalDirectory,
  readEntryFile,
  renameEntryInDirectory,
  requestHandlePermission,
  resolveDirectoryByPath,
  resolveFileByPath,
  restoreTrashEntry,
  TRASH_DIR_NAME,
  writeNewBinaryFileInDirectory,
  type FileTemplateKind,
} from './services/fileSystem';
import {
  fetchServerCapabilities,
  optimizeFileOnServer,
  runServerConvertJob,
} from './services/serverApi';
import {
  DEFAULT_TAGS,
  loadActiveWorkspaceId,
  loadCustomTags,
  loadFavorites,
  loadPreferences,
  loadRecents,
  loadRootDirectoryHandle,
  loadSmartFolders,
  loadWorkspaceActivity,
  loadWorkspaceAnnotations,
  loadWorkspaces,
  removeWorkspace,
  saveActiveWorkspaceId,
  saveCustomTags,
  saveFavorites,
  savePreferences,
  saveRecents,
  saveRootDirectoryHandle,
  saveSmartFolders,
  saveWorkspaceActivity,
  saveWorkspaceAnnotations,
  upsertWorkspace,
} from './services/storage';
import type {
  AdvancedFilterState,
  BackgroundTask,
  ContentSearchHit,
  ExplorerTab,
  ExtendedFileSystemDirectoryHandle,
  FallbackTree,
  FileActivityEvent,
  FileActivityType,
  FileAnnotationMeta,
  FileTag,
  FilterCategory,
  ListDensity,
  LocalEntry,
  NavLocation,
  NewFileType,
  PermissionMode,
  RecentFileMeta,
  SearchMode,
  ServerCapabilities,
  SidebarSection,
  SmartFolder,
  SortDirection,
  SortField,
  ThemeMode,
  ToastItem,
  TrashItemMeta,
  UndoOperation,
  ViewMode,
  WorkspaceRecord,
} from './types/files';
import {
  classifyFile,
  formatBytes,
  getExtension,
  guessMimeType,
  isImageExtension,
} from './utils/fileHelpers';

const FileCompareModal = lazy(() =>
  import('./components/FileCompareModal').then((m) => ({
    default: m.FileCompareModal,
  }))
);
const StorageAnalyzerModal = lazy(() =>
  import('./components/StorageAnalyzerModal').then((m) => ({
    default: m.StorageAnalyzerModal,
  }))
);

const NEW_FILE_LABELS: Record<
  NewFileType,
  { title: string; placeholder: string }
> = {
  docx: { title: 'Novo documento Word', placeholder: 'Relatorio_Mensal' },
  xlsx: { title: 'Nova planilha Excel', placeholder: 'Controle_Financeiro' },
  csv: { title: 'Nova planilha CSV', placeholder: 'dados_exportados' },
  md: { title: 'Nova nota Markdown', placeholder: 'anotacoes' },
  txt: { title: 'Novo arquivo de texto', placeholder: 'notas' },
};

const DEFAULT_ADVANCED_FILTERS: AdvancedFilterState = {
  sizeRange: 'any',
  dateRange: 'any',
  extension: '',
  tagIds: [],
  tagMatchMode: 'all',
};

const INITIAL_NAV_LOCATION: NavLocation = {
  section: 'drive',
  path: '',
  filter: 'all',
  tagId: null,
};

export default function App() {
  // Preferences & UI state
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [density, setDensity] = useState<ListDensity>('comfortable');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Connected workspaces & filesystem state
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(
    null
  );
  const [rootHandle, setRootHandle] =
    useState<ExtendedFileSystemDirectoryHandle | null>(null);
  const [fallbackTree, setFallbackTree] = useState<FallbackTree | null>(null);
  const [permissionMode, setPermissionMode] =
    useState<PermissionMode>('disconnected');
  const [currentPath, setCurrentPath] = useState('');
  const [currentEntries, setCurrentEntries] = useState<LocalEntry[]>([]);
  const [indexedEntries, setIndexedEntries] = useState<LocalEntry[]>([]);
  const [loadingDir, setLoadingDir] = useState(false);
  const [indexingTree, setIndexingTree] = useState(false);

  const rootHandleRef = useRef<ExtendedFileSystemDirectoryHandle | null>(null);
  const fallbackTreeRef = useRef<FallbackTree | null>(null);
  const currentPathRef = useRef('');
  const dirLoadSeqRef = useRef(0);
  const indexSeqRef = useRef(0);
  const loadingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasHydratedRef = useRef(false);

  rootHandleRef.current = rootHandle;
  fallbackTreeRef.current = fallbackTree;
  currentPathRef.current = currentPath;

  // Navigation, search & full-text content indexing
  const [activeSection, setActiveSection] = useState<SidebarSection>('drive');
  const [activeFilter, setActiveFilter] = useState<FilterCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMode, setSearchMode] = useState<SearchMode>('name');
  const [contentIndexing, setContentIndexing] = useState(false);
  const [indexedContentCount, setIndexedContentCount] = useState(0);
  const [contentHits, setContentHits] = useState<ContentSearchHit[]>([]);
  const contentSearchRef = useRef<ContentSearchController | null>(null);

  // Back / Forward navigation history stack
  const navHistoryRef = useRef<NavLocation[]>([{ ...INITIAL_NAV_LOCATION }]);
  const navIdxRef = useRef(0);
  const pendingStepTargetRef = useRef<NavLocation | null>(null);
  const [hasHistoryBack, setHasHistoryBack] = useState(false);
  const [hasHistoryForward, setHasHistoryForward] = useState(false);
  const [navHistoryState, setNavHistoryState] = useState<NavLocation[]>([
    { ...INITIAL_NAV_LOCATION },
  ]);
  const [navHistoryIdxState, setNavHistoryIdxState] = useState(0);

  // Folder Tabs, Split View, Smart Folders, Server Capabilities & Background Task Center
  const [tabs, setTabs] = useState<ExplorerTab[]>([
    {
      id: 'tab-1',
      title: 'Raiz',
      path: '',
      section: 'drive',
      filter: 'all',
      tagId: null,
      history: [{ ...INITIAL_NAV_LOCATION }],
      historyIdx: 0,
    },
  ]);
  const [activeTabId, setActiveTabId] = useState('tab-1');
  const [splitViewOpen, setSplitViewOpen] = useState(false);
  const [splitPanePath, setSplitPanePath] = useState('');
  const [splitRefreshSignal, setSplitRefreshSignal] = useState(0);
  const [advancedFilters, setAdvancedFilters] = useState<AdvancedFilterState>(
    DEFAULT_ADVANCED_FILTERS
  );
  const [smartFolders, setSmartFolders] = useState<SmartFolder[]>([]);
  const [activeSmartFolderId, setActiveSmartFolderId] = useState<string | null>(
    null
  );
  const [serverCaps, setServerCaps] = useState<ServerCapabilities | null>(null);
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const taskAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const [openHistoryOnMount, setOpenHistoryOnMount] = useState(false);
  const [batchImageEntries, setBatchImageEntries] = useState<LocalEntry[]>([]);

  const createTask = useCallback((title: string, cancellable = true) => {
    const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    if (cancellable) {
      taskAbortMapRef.current.set(id, controller);
    }
    setTasks((prev) => [
      {
        id,
        title,
        status: 'running',
        progress: 0,
        cancellable,
        createdAt: Date.now(),
      },
      ...prev.slice(0, 14),
    ]);
    return { taskId: id, signal: controller.signal };
  }, []);

  const updateTask = useCallback(
    (taskId: string, patch: Partial<BackgroundTask>) => {
      if (
        patch.status &&
        (patch.status === 'done' ||
          patch.status === 'error' ||
          patch.status === 'cancelled')
      ) {
        taskAbortMapRef.current.delete(taskId);
      }
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t))
      );
    },
    []
  );

  const handleCancelTask = useCallback((taskId: string) => {
    const controller = taskAbortMapRef.current.get(taskId);
    if (controller) {
      controller.abort();
      taskAbortMapRef.current.delete(taskId);
    }
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: 'cancelled',
              detail: 'Cancelado pelo usuário',
            }
          : t
      )
    );
  }, []);

  const handleDismissTask = useCallback((taskId: string) => {
    taskAbortMapRef.current.delete(taskId);
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
  }, []);

  const handleClearFinishedTasks = useCallback(() => {
    setTasks((prev) =>
      prev.filter((t) => t.status === 'running' || t.status === 'queued')
    );
  }, []);

  const syncNavFlags = useCallback(() => {
    setHasHistoryBack(navIdxRef.current > 0);
    setHasHistoryForward(navIdxRef.current < navHistoryRef.current.length - 1);
    setNavHistoryState([...navHistoryRef.current]);
    setNavHistoryIdxState(navIdxRef.current);
  }, []);

  const resetNavHistory = useCallback(() => {
    const initial = [{ ...INITIAL_NAV_LOCATION }];
    navHistoryRef.current = initial;
    navIdxRef.current = 0;
    pendingStepTargetRef.current = null;
    setHasHistoryBack(false);
    setHasHistoryForward(false);
    setNavHistoryState(initial);
    setNavHistoryIdxState(0);
    setTabs([
      {
        id: 'tab-1',
        title: 'Raiz',
        path: '',
        section: 'drive',
        filter: 'all',
        tagId: null,
        history: initial,
        historyIdx: 0,
      },
    ]);
    setActiveTabId('tab-1');
    setSplitPanePath('');
  }, []);

  // Multi-selection & Details Panel
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const lastSelectedPathRef = useRef<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [focusedEntryPath, setFocusedEntryPath] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchMoveOpen, setBatchMoveOpen] = useState(false);

  // Metadata caches (IndexedDB)
  const [favorites, setFavorites] = useState<string[]>([]);
  const [recents, setRecents] = useState<RecentFileMeta[]>([]);
  const [customTags, setCustomTags] = useState<FileTag[]>(DEFAULT_TAGS);
  const [activeTagId, setActiveTagId] = useState<string | null>(null);
  const [annotationsMap, setAnnotationsMap] = useState<
    Record<string, FileAnnotationMeta>
  >({});
  const [activityMap, setActivityMap] = useState<
    Record<string, FileActivityEvent[]>
  >({});
  const workspaceKeyRef = useRef<string>('default');

  const recordFileActivity = useCallback(
    (entryPath: string, type: FileActivityType, detail?: string) => {
      if (!entryPath) return;
      const event: FileActivityEvent = {
        id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type,
        timestamp: Date.now(),
        detail,
      };
      const wsKey = workspaceKeyRef.current;
      setActivityMap((prev) => {
        const current = prev[entryPath] ?? [];
        const nextMap: Record<string, FileActivityEvent[]> = {
          ...prev,
          [entryPath]: [event, ...current].slice(0, 60),
        };
        void saveWorkspaceActivity(wsKey, nextMap);
        return nextMap;
      });
    },
    []
  );

  const remapActivityPaths = useCallback(
    (remaps: { oldPath: string; newPath: string; isDir: boolean }[]) => {
      if (remaps.length === 0) return;
      const wsKey = workspaceKeyRef.current;
      setActivityMap((prev) => {
        let changed = false;
        const next: Record<string, FileActivityEvent[]> = {};
        for (const [path, events] of Object.entries(prev)) {
          let mapped = path;
          for (const m of remaps) {
            if (mapped === m.oldPath) {
              mapped = m.newPath;
              break;
            }
            if (m.isDir && mapped.startsWith(`${m.oldPath}/`)) {
              mapped = `${m.newPath}/${mapped.slice(m.oldPath.length + 1)}`;
              break;
            }
          }
          if (mapped !== path) changed = true;
          next[mapped] = next[mapped] ? [...events, ...next[mapped]] : events;
        }
        if (changed) {
          void saveWorkspaceActivity(wsKey, next);
          return next;
        }
        return prev;
      });
    },
    []
  );

  // Active editor & dialogs
  const [openEntry, setOpenEntry] = useState<LocalEntry | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [creatingFileType, setCreatingFileType] = useState<NewFileType | null>(
    null
  );
  const [creatingFileTemplate, setCreatingFileTemplate] =
    useState<FileTemplateKind>('blank');
  const [renamingEntry, setRenamingEntry] = useState<LocalEntry | null>(null);
  const [deletingEntry, setDeletingEntry] = useState<LocalEntry | null>(null);
  const [singleMoveEntry, setSingleMoveEntry] = useState<LocalEntry | null>(
    null
  );
  const [clipboard, setClipboard] = useState<{
    entries: LocalEntry[];
    mode: 'copy' | 'cut';
  } | null>(null);
  const [transferringPath, setTransferringPath] = useState<string | null>(null);

  // New studio tool modals
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [batchRenameOpen, setBatchRenameOpen] = useState(false);
  const [storageAnalyzerOpen, setStorageAnalyzerOpen] = useState(false);
  const [vaultModalState, setVaultModalState] = useState<{
    entry: LocalEntry;
    mode: 'encrypt' | 'decrypt';
  } | null>(null);
  const [compareEntries, setCompareEntries] = useState<
    [LocalEntry, LocalEntry] | null
  >(null);

  // Local Trash & Undo stack
  const [trashItems, setTrashItems] = useState<TrashItemMeta[]>([]);
  const [undoOp, setUndoOp] = useState<UndoOperation | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentEntriesRef = useRef<LocalEntry[]>([]);
  currentEntriesRef.current = currentEntries;

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Hidden fallback & direct upload inputs
  const fallbackDirInputRef = useRef<HTMLInputElement>(null);
  const fallbackFilesInputRef = useRef<HTMLInputElement>(null);
  const uploadFilesInputRef = useRef<HTMLInputElement>(null);
  const uploadFolderInputRef = useRef<HTMLInputElement>(null);
  const analyzerDirtyRef = useRef(false);
  const altCChordRef = useRef<number>(0);

  const fsApiSupported = useMemo(() => isFileSystemAccessSupported(), []);

  const addToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleClearFileActivity = useCallback(
    (entryPath: string) => {
      const wsKey = workspaceKeyRef.current;
      const hadEvents = Boolean(activityMap[entryPath]?.length);
      setActivityMap((prev) => {
        if (!prev[entryPath]) return prev;
        const next = { ...prev };
        delete next[entryPath];
        void saveWorkspaceActivity(wsKey, next);
        return next;
      });
      if (hadEvents) {
        addToast({
          type: 'info',
          title: 'Histórico de atividades limpo',
          description: `Os registros de "${entryPath.split('/').pop() || entryPath}" foram removidos.`,
        });
      }
    },
    [activityMap, addToast]
  );

  const refreshTrashItems = useCallback(
    async (handle: ExtendedFileSystemDirectoryHandle | null) => {
      if (!handle) {
        setTrashItems([]);
        return;
      }
      try {
        const items = await listTrashEntries(handle);
        setTrashItems(items);
      } catch {
        setTrashItems([]);
      }
    },
    []
  );

  const pushUndo = useCallback((op: UndoOperation) => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
    }
    setUndoOp(op);
    undoTimerRef.current = setTimeout(() => {
      setUndoOp(null);
      undoTimerRef.current = null;
    }, 10000);
  }, []);

  // Initialize Web Worker full-text search controller
  useEffect(() => {
    const ctrl = new ContentSearchController({
      onCountChange: setIndexedContentCount,
      onIndexingChange: setContentIndexing,
    });
    contentSearchRef.current = ctrl;
    return () => {
      if (loadingTimerRef.current) {
        clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      ctrl.dispose();
      contentSearchRef.current = null;
    };
  }, []);

  // Apply Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Persist preferences to IndexedDB
  const persistPrefs = useCallback(
    (next: {
      theme?: ThemeMode;
      viewMode?: ViewMode;
      density?: ListDensity;
      sidebarCollapsed?: boolean;
      sortField?: SortField;
      sortDirection?: SortDirection;
    }) => {
      const merged = {
        theme: next.theme ?? theme,
        viewMode: next.viewMode ?? viewMode,
        density: next.density ?? density,
        sidebarCollapsed: next.sidebarCollapsed ?? sidebarCollapsed,
        sortField: next.sortField ?? sortField,
        sortDirection: next.sortDirection ?? sortDirection,
      };
      void savePreferences(merged);
    },
    [density, sidebarCollapsed, sortDirection, sortField, theme, viewMode]
  );

  // Load current directory contents from real disk handle or fallback tree
  const loadDirectoryContents = useCallback(
    async (
      targetPath: string,
      handleOverride?: ExtendedFileSystemDirectoryHandle | null,
      fallbackOverride?: FallbackTree | null
    ) => {
      const activeHandle =
        handleOverride !== undefined ? handleOverride : rootHandleRef.current;
      const activeFallback =
        fallbackOverride !== undefined
          ? fallbackOverride
          : fallbackTreeRef.current;

      const seq = ++dirLoadSeqRef.current;
      if (loadingTimerRef.current) {
        clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }

      setSelectedPaths(new Set());
      lastSelectedPathRef.current = null;

      if (activeFallback) {
        const list = activeFallback.directories.get(targetPath) ?? [];
        setCurrentEntries(list);
        setCurrentPath(targetPath);
        setLoadingDir(false);
        return;
      }

      if (!activeHandle) {
        setCurrentEntries([]);
        setLoadingDir(false);
        return;
      }

      // Only show loading indicator if reading takes > 180ms (prevents rapid flashing)
      const isSameDirectory = targetPath === currentPathRef.current;
      if (!isSameDirectory) {
        loadingTimerRef.current = setTimeout(() => {
          if (seq === dirLoadSeqRef.current) {
            setLoadingDir(true);
          }
        }, 180);
      }

      try {
        const dirHandle = await resolveDirectoryByPath(activeHandle, targetPath);
        const list = await listDirectoryEntries(dirHandle, targetPath);
        if (seq !== dirLoadSeqRef.current) return;
        setCurrentEntries(list);
        setCurrentPath(targetPath);
      } catch (err) {
        if (seq !== dirLoadSeqRef.current) return;
        addToast({
          type: 'error',
          title: 'Erro ao ler pasta local',
          description:
            err instanceof Error
              ? err.message
              : 'Verifique se a pasta ainda existe no disco.',
        });
      } finally {
        if (seq === dirLoadSeqRef.current) {
          if (loadingTimerRef.current) {
            clearTimeout(loadingTimerRef.current);
            loadingTimerRef.current = null;
          }
          setLoadingDir(false);
        }
      }
    },
    [addToast]
  );

  const contentIndexDirtyRef = useRef(false);

  // Background recursive index for global search, categories & lightweight Web Worker content indexing
  const refreshRecursiveIndex = useCallback(
    async (handle: ExtendedFileSystemDirectoryHandle) => {
      const seq = ++indexSeqRef.current;
      setIndexingTree(true);
      try {
        const all = await indexDirectoryRecursive(handle);
        if (seq !== indexSeqRef.current) return;
        setIndexedEntries(all);
        if (all.length <= 150) {
          contentIndexDirtyRef.current = false;
          void contentSearchRef.current?.indexEntries(all);
        } else {
          // Defer heavy PDF/DOCX text extraction on large drives until user enables Content search
          contentIndexDirtyRef.current = true;
          contentSearchRef.current?.clear();
        }
      } finally {
        if (seq === indexSeqRef.current) {
          setIndexingTree(false);
        }
      }
    },
    []
  );

  // Trigger deferred full-text indexing on demand when user switches to 'content' search mode
  useEffect(() => {
    if (
      searchMode === 'content' &&
      contentIndexDirtyRef.current &&
      indexedEntries.length > 0 &&
      !contentIndexing
    ) {
      contentIndexDirtyRef.current = false;
      void contentSearchRef.current?.indexEntries(indexedEntries);
    }
  }, [contentIndexing, indexedEntries, searchMode]);

  // Hydrate preferences, favorites, recents, and saved workspaces ONCE on startup
  useEffect(() => {
    if (hasHydratedRef.current) return;
    hasHydratedRef.current = true;
    let cancelled = false;

    async function hydrate() {
      const [
        prefs,
        savedFavs,
        savedRecents,
        savedWorkspaces,
        savedActiveId,
        legacyHandle,
        savedTags,
        savedSmartFolders,
      ] = await Promise.all([
        loadPreferences(),
        loadFavorites(),
        loadRecents(),
        loadWorkspaces(),
        loadActiveWorkspaceId(),
        loadRootDirectoryHandle(),
        loadCustomTags(),
        loadSmartFolders(),
      ]);

      if (cancelled) return;
      setTheme(prefs.theme);
      setViewMode(prefs.viewMode);
      setDensity(prefs.density ?? 'comfortable');
      setSidebarCollapsed(Boolean(prefs.sidebarCollapsed));
      setSortField(prefs.sortField);
      setSortDirection(prefs.sortDirection);
      setFavorites(savedFavs);
      setRecents(savedRecents);
      setCustomTags(savedTags);
      setSmartFolders(savedSmartFolders);

      void fetchServerCapabilities().then((caps) => {
        if (!cancelled && caps) setServerCaps(caps);
      });

      let wsList = savedWorkspaces;
      if (wsList.length === 0 && legacyHandle) {
        const migrated = await upsertWorkspace(legacyHandle);
        if (cancelled) return;
        wsList = [migrated];
      }
      setWorkspaces(wsList);

      const chosen =
        wsList.find((w) => w.id === savedActiveId) ?? wsList[0] ?? null;

      if (chosen) {
        setActiveWorkspaceId(chosen.id);
        setRootHandle(chosen.handle);
        const perm = await checkHandlePermission(chosen.handle, 'readwrite');
        if (cancelled) return;
        if (perm === 'granted') {
          setPermissionMode('granted');
          await loadDirectoryContents('', chosen.handle, null);
          void refreshRecursiveIndex(chosen.handle);
          void refreshTrashItems(chosen.handle);
        } else {
          setPermissionMode(perm === 'denied' ? 'denied' : 'prompt');
        }
      }
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [loadDirectoryContents, refreshRecursiveIndex, refreshTrashItems]);

  // Client-side external file change detection (window focus / visibility + FileSystemObserver)
  useEffect(() => {
    if (!rootHandle || permissionMode !== 'granted' || fallbackTree) return;

    const buildSignature = (entries: LocalEntry[]) =>
      entries
        .filter((e) => e.name !== TRASH_DIR_NAME)
        .map((e) => `${e.name}|${e.kind}|${e.size}|${e.lastModified}`)
        .sort()
        .join(';');

    let checking = false;
    let lastCheckedAt = 0;

    const syncIfChangedExternally = async () => {
      const now = Date.now();
      if (checking || now - lastCheckedAt < 1200) return;
      checking = true;
      lastCheckedAt = now;
      try {
        const activePath = currentPathRef.current;
        const dirHandle = await resolveDirectoryByPath(rootHandle, activePath);
        const liveList = await listDirectoryEntries(dirHandle, activePath);
        if (
          buildSignature(liveList) !== buildSignature(currentEntriesRef.current)
        ) {
          await loadDirectoryContents(activePath, rootHandle, null);
          void refreshRecursiveIndex(rootHandle);
          void refreshTrashItems(rootHandle);
        }
      } catch {
        // Ignore transient permission or directory-deleted errors
      } finally {
        checking = false;
      }
    };

    const onWindowFocus = () => {
      void syncIfChangedExternally();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncIfChangedExternally();
      }
    };

    window.addEventListener('focus', onWindowFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    let observer: { disconnect: () => void } | null = null;
    let observerDebounce: ReturnType<typeof setTimeout> | null = null;
    try {
      const ObserverCtor = (
        window as unknown as {
          FileSystemObserver?: new (
            cb: (records: unknown[]) => void
          ) => {
            observe: (
              handle: FileSystemHandle,
              opts?: { recursive?: boolean }
            ) => Promise<void>;
            disconnect: () => void;
          };
        }
      ).FileSystemObserver;
      if (typeof ObserverCtor === 'function') {
        const inst = new ObserverCtor(() => {
          if (observerDebounce) clearTimeout(observerDebounce);
          observerDebounce = setTimeout(() => {
            void syncIfChangedExternally();
          }, 450);
        });
        observer = inst;
        void inst.observe(rootHandle, { recursive: false }).catch(() => {});
      }
    } catch {
      // FileSystemObserver unavailable or disallowed
    }

    return () => {
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (observerDebounce) clearTimeout(observerDebounce);
      try {
        observer?.disconnect();
      } catch {
        // ignore
      }
    };
  }, [
    fallbackTree,
    loadDirectoryContents,
    permissionMode,
    refreshRecursiveIndex,
    refreshTrashItems,
    rootHandle,
  ]);

  // Run debounced Web Worker content search when searchMode === 'content'
  useEffect(() => {
    if (searchMode !== 'content' || searchQuery.trim().length < 2) {
      setContentHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void contentSearchRef.current?.search(searchQuery).then((hits) => {
        if (!cancelled) setContentHits(hits);
      });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchMode, searchQuery, indexedContentCount]);

  // Connect local folder via File System Access API (adds to Multi-Workspaces)
  const handleConnectLocalFolder = async () => {
    if (!fsApiSupported) {
      addToast({
        type: 'warning',
        title: 'API direta indisponível neste navegador',
        description:
          'Abrindo seleção de pasta em modo fallback compatível.',
      });
      fallbackDirInputRef.current?.click();
      return;
    }

    try {
      const { handle, permission } = await pickLocalDirectory();
      const wsRecord = await upsertWorkspace(handle);
      const updatedWorkspaces = await loadWorkspaces();
      await saveActiveWorkspaceId(wsRecord.id);
      await saveRootDirectoryHandle(handle);

      setWorkspaces(updatedWorkspaces);
      setActiveWorkspaceId(wsRecord.id);
      setFallbackTree(null);
      setRootHandle(handle);
      setCurrentPath('');
      setActiveSection('drive');
      setActiveFilter('all');
      setActiveTagId(null);
      setSearchQuery('');
      setSelectedPaths(new Set());
      setFocusedEntryPath(null);
      resetNavHistory();

      if (permission === 'granted') {
        setPermissionMode('granted');
        await loadDirectoryContents('', handle, null);
        void refreshRecursiveIndex(handle);
        void refreshTrashItems(handle);
        addToast({
          type: 'success',
          title: 'Pasta local conectada',
          description: `Operando diretamente em "${handle.name}" com leitura e escrita.`,
        });
      } else {
        const requested = await requestHandlePermission(handle, 'readwrite');
        if (requested === 'granted') {
          setPermissionMode('granted');
          await loadDirectoryContents('', handle, null);
          void refreshRecursiveIndex(handle);
          void refreshTrashItems(handle);
        } else {
          setPermissionMode(requested === 'denied' ? 'denied' : 'prompt');
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (
        err instanceof DOMException &&
        (err.name === 'SecurityError' || err.name === 'NotAllowedError')
      ) {
        addToast({
          type: 'warning',
          title: 'Acesso direto restrito neste contexto',
          description:
            'O navegador restringiu showDirectoryPicker neste frame. Selecione a pasta pelo modo fallback.',
          action: {
            label: 'Abrir modo fallback',
            onClick: () => fallbackDirInputRef.current?.click(),
          },
        });
        return;
      }
      addToast({
        type: 'error',
        title: 'Não foi possível conectar a pasta',
        description:
          err instanceof Error
            ? err.message
            : 'Tente novamente ou utilize o modo fallback.',
      });
    }
  };

  // Switch between saved local workspaces
  const handleSelectWorkspace = async (ws: WorkspaceRecord) => {
    setFallbackTree(null);
    setActiveWorkspaceId(ws.id);
    setRootHandle(ws.handle);
    setCurrentPath('');
    setActiveSection('drive');
    setActiveFilter('all');
    setActiveTagId(null);
    setSearchQuery('');
    setSelectedPaths(new Set());
    setFocusedEntryPath(null);
    resetNavHistory();
    await saveActiveWorkspaceId(ws.id);
    await saveRootDirectoryHandle(ws.handle);
    await upsertWorkspace(ws.handle);
    setWorkspaces(await loadWorkspaces());

    let perm = await checkHandlePermission(ws.handle, 'readwrite');
    if (perm !== 'granted') {
      perm = await requestHandlePermission(ws.handle, 'readwrite');
    }
    if (perm === 'granted') {
      setPermissionMode('granted');
      await loadDirectoryContents('', ws.handle, null);
      void refreshRecursiveIndex(ws.handle);
      void refreshTrashItems(ws.handle);
    } else {
      setCurrentEntries([]);
      setIndexedEntries([]);
      setTrashItems([]);
      contentSearchRef.current?.clear();
      setPermissionMode(perm === 'denied' ? 'denied' : 'prompt');
    }
  };

  // Remove saved workspace shortcut (does NOT delete folder on disk)
  const handleRemoveWorkspace = async (workspaceId: string) => {
    await removeWorkspace(workspaceId);
    const remaining = await loadWorkspaces();
    setWorkspaces(remaining);

    if (activeWorkspaceId === workspaceId) {
      if (remaining.length > 0) {
        void handleSelectWorkspace(remaining[0]);
      } else {
        setActiveWorkspaceId(null);
        setRootHandle(null);
        setCurrentEntries([]);
        setIndexedEntries([]);
        setTrashItems([]);
        setUndoOp(null);
        setCurrentPath('');
        setActiveSection('drive');
        setActiveFilter('all');
        setActiveTagId(null);
        setSearchQuery('');
        setSelectedPaths(new Set());
        setFocusedEntryPath(null);
        resetNavHistory();
        setPermissionMode('disconnected');
        contentSearchRef.current?.clear();
        await saveActiveWorkspaceId(null);
      }
    }
    addToast({
      type: 'info',
      title: 'Espaço de trabalho removido da lista',
      description: 'Os arquivos originais no seu HD permanecem intactos.',
    });
  };

  // Reauthorize expired handle permission
  const handleReauthorize = async () => {
    if (!rootHandle) {
      await handleConnectLocalFolder();
      return;
    }
    const perm = await requestHandlePermission(rootHandle, 'readwrite');
    if (perm === 'granted') {
      setPermissionMode('granted');
      await loadDirectoryContents(currentPath, rootHandle, null);
      void refreshRecursiveIndex(rootHandle);
      void refreshTrashItems(rootHandle);
      addToast({
        type: 'success',
        title: 'Permissão restaurada',
        description: `Acesso de leitura e escrita ativo em "${rootHandle.name}".`,
      });
    } else {
      setPermissionMode(perm === 'denied' ? 'denied' : 'prompt');
      addToast({
        type: 'warning',
        title: 'Permissão não concedida',
        description:
          'Conceda permissão quando solicitado pelo navegador ou use o modo fallback.',
      });
    }
  };

  // Fallback <input type="file" webkitdirectory> handler
  const handleFallbackInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const tree = buildFallbackTreeFromFiles(fileList);
    e.target.value = '';

    setRootHandle(null);
    setFallbackTree(tree);
    setTrashItems([]);
    setUndoOp(null);
    setPermissionMode('fallback');
    setCurrentPath('');
    setActiveSection('drive');
    setActiveFilter('all');
    setActiveTagId(null);
    setSearchQuery('');
    setSelectedPaths(new Set());
    setFocusedEntryPath(null);
    resetNavHistory();
    setIndexedEntries(tree.allEntries);
    setCurrentEntries(tree.directories.get('') ?? []);
    void contentSearchRef.current?.indexEntries(tree.allEntries);

    addToast({
      type: 'info',
      title: 'Pasta carregada em modo fallback',
      description: `${tree.allEntries.filter((x) => x.kind === 'file').length} arquivos prontos para leitura e edição (salvamento via download).`,
    });
  };

  // Import external OS files dragged onto explorer
  const handleImportExternalFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;

      if (rootHandle && permissionMode === 'granted') {
        try {
          const targetDir = await resolveDirectoryByPath(rootHandle, currentPath);
          const { imported, failed } = await importExternalFilesToDirectory(
            targetDir,
            currentPath,
            files
          );
          await loadDirectoryContents(currentPath);
          void refreshRecursiveIndex(rootHandle);

          if (imported.length > 0) {
            for (const imp of imported) {
              recordFileActivity(
                imp.path,
                'created',
                `Importado (${formatBytes(imp.size)})`
              );
            }
            addToast({
              type: 'success',
              title:
                imported.length === 1
                  ? 'Arquivo importado para o HD local'
                  : `${imported.length} arquivos importados para o HD local`,
              description:
                failed.length > 0
                  ? `${failed.length} falha(s) durante a importação.`
                  : `Gravados em "${currentPath || rootHandle.name}".`,
            });
          } else if (failed.length > 0) {
            addToast({
              type: 'error',
              title: 'Falha ao importar arquivos',
              description: failed[0].error,
            });
          }
        } catch (err) {
          addToast({
            type: 'error',
            title: 'Erro ao importar arquivos externos',
            description:
              err instanceof Error ? err.message : 'Permissão negada ou erro de disco.',
          });
        }
        return;
      }

      if (fallbackTree && permissionMode === 'fallback') {
        const nextDirs = new Map(fallbackTree.directories);
        const targetList = [...(nextDirs.get(currentPath) ?? [])];
        const nextAll = [...fallbackTree.allEntries];
        const addedEntries: LocalEntry[] = [];

        for (const file of files) {
          const path = currentPath ? `${currentPath}/${file.name}` : file.name;
          const { category, editorKind } = classifyFile(file.name, 'file');
          const entry: LocalEntry = {
            path,
            parentPath: currentPath,
            name: file.name,
            kind: 'file',
            extension: getExtension(file.name),
            category,
            editorKind,
            size: file.size,
            lastModified: file.lastModified,
            mimeType: file.type || guessMimeType(file.name),
            fallbackFile: file,
          };
          targetList.push(entry);
          nextAll.push(entry);
          addedEntries.push(entry);
        }

        nextDirs.set(currentPath, targetList);
        const updatedTree: FallbackTree = {
          rootName: fallbackTree.rootName,
          directories: nextDirs,
          allEntries: nextAll,
        };
        setFallbackTree(updatedTree);
        setCurrentEntries(targetList);
        setIndexedEntries(nextAll);
        for (const entry of addedEntries) {
          void contentSearchRef.current?.reindexSingleEntry(entry);
          recordFileActivity(
            entry.path,
            'created',
            `Adicionado à sessão (${formatBytes(entry.size)})`
          );
        }
        addToast({
          type: 'info',
          title: `${files.length} ${files.length === 1 ? 'arquivo adicionado' : 'arquivos adicionados'} à sessão`,
          description: 'Modo fallback ativo — alterações são salvas via download.',
        });
      }
    },
    [
      addToast,
      currentPath,
      fallbackTree,
      loadDirectoryContents,
      permissionMode,
      recordFileActivity,
      refreshRecursiveIndex,
      rootHandle,
    ]
  );

  // Import an external OS folder (preserving nested subfolders) into active directory
  const handleImportExternalFolder = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;

      if (rootHandle && permissionMode === 'granted') {
        try {
          const targetDir = await resolveDirectoryByPath(rootHandle, currentPath);
          const { importedCount, folderName, failed } =
            await importExternalFolderToDirectory(targetDir, currentPath, files);
          await loadDirectoryContents(currentPath);
          void refreshRecursiveIndex(rootHandle);

          if (importedCount > 0) {
            addToast({
              type: failed.length > 0 ? 'warning' : 'success',
              title: `Pasta "${folderName}" carregada no HD local`,
              description:
                failed.length > 0
                  ? `${importedCount} arquivo(s) gravado(s), ${failed.length} falha(s).`
                  : `${importedCount} ${importedCount === 1 ? 'arquivo gravado' : 'arquivos gravados'} em "${currentPath || rootHandle.name}".`,
            });
          } else if (failed.length > 0) {
            addToast({
              type: 'error',
              title: 'Falha ao carregar pasta',
              description: failed[0].error,
            });
          }
        } catch (err) {
          addToast({
            type: 'error',
            title: 'Erro ao carregar pasta externa',
            description:
              err instanceof Error
                ? err.message
                : 'Permissão negada ou erro ao gravar no disco.',
          });
        }
        return;
      }

      if (fallbackTree && permissionMode === 'fallback') {
        const nextDirs = new Map<string, LocalEntry[]>();
        for (const [k, v] of fallbackTree.directories.entries()) {
          nextDirs.set(k, [...v]);
        }
        const nextAll = [...fallbackTree.allEntries];
        const registeredDirs = new Set<string>(
          nextAll.filter((e) => e.kind === 'directory').map((e) => e.path)
        );
        const addedEntries: LocalEntry[] = [];

        const ensureFallbackDir = (dirPath: string) => {
          if (!nextDirs.has(dirPath)) {
            nextDirs.set(dirPath, []);
          }
        };

        const registerFallbackFolderChain = (relDirPath: string) => {
          const parts = relDirPath.split('/').filter(Boolean);
          let running = currentPath;
          for (const seg of parts) {
            const parent = running;
            running = running ? `${running}/${seg}` : seg;
            if (!registeredDirs.has(running)) {
              registeredDirs.add(running);
              const folderEntry: LocalEntry = {
                path: running,
                parentPath: parent,
                name: seg,
                kind: 'directory',
                extension: '',
                category: 'folder',
                editorKind: 'unsupported',
                size: 0,
                lastModified: Date.now(),
                mimeType: 'inode/directory',
              };
              ensureFallbackDir(parent);
              nextDirs.get(parent)!.push(folderEntry);
              nextAll.push(folderEntry);
              ensureFallbackDir(running);
            }
          }
        };

        for (const file of files) {
          if (file.name === '.DS_Store' || file.name === 'Thumbs.db') continue;
          const rel =
            (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
            file.name;
          const parts = rel.split('/').filter(Boolean);
          const fileName = parts.pop() || file.name;
          const subDirRel = parts.join('/');
          if (subDirRel) {
            registerFallbackFolderChain(subDirRel);
          }
          const parent = subDirRel
            ? currentPath
              ? `${currentPath}/${subDirRel}`
              : subDirRel
            : currentPath;
          const fullPath = parent ? `${parent}/${fileName}` : fileName;
          const { category, editorKind } = classifyFile(fileName, 'file');
          const entry: LocalEntry = {
            path: fullPath,
            parentPath: parent,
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
          ensureFallbackDir(parent);
          nextDirs.get(parent)!.push(entry);
          nextAll.push(entry);
          addedEntries.push(entry);
        }

        const updatedTree: FallbackTree = {
          rootName: fallbackTree.rootName,
          directories: nextDirs,
          allEntries: nextAll,
        };
        setFallbackTree(updatedTree);
        setCurrentEntries(nextDirs.get(currentPath) ?? []);
        setIndexedEntries(nextAll);
        for (const entry of addedEntries) {
          void contentSearchRef.current?.reindexSingleEntry(entry);
        }
        addToast({
          type: 'info',
          title: `Pasta adicionada à sessão (${addedEntries.length} arquivos)`,
          description: 'Modo fallback ativo — alterações são salvas via download.',
        });
      }
    },
    [
      addToast,
      currentPath,
      fallbackTree,
      loadDirectoryContents,
      permissionMode,
      refreshRecursiveIndex,
      rootHandle,
    ]
  );

  // Open folder or file
  const handleOpenEntry = useCallback(
    async (entry: LocalEntry) => {
      if (entry.kind === 'directory') {
        setActiveSection('drive');
        setActiveFilter('all');
        setSearchQuery('');
        await loadDirectoryContents(entry.path);
        return;
      }

      let resolvedEntry = entry;
      if (!entry.handle && !entry.fallbackFile && rootHandle) {
        const fresh = await resolveFileByPath(rootHandle, entry.path);
        if (!fresh) {
          addToast({
            type: 'error',
            title: 'Arquivo não encontrado no HD',
            description: `"${entry.name}" pode ter sido movido ou removido fora do aplicativo.`,
          });
          return;
        }
        resolvedEntry = fresh;
      }

      // Open encrypted .ldenc files directly in the AES-256 Vault Decryptor
      if (resolvedEntry.extension.toLowerCase() === 'ldenc') {
        setVaultModalState({ entry: resolvedEntry, mode: 'decrypt' });
        return;
      }

      setOpenEntry(resolvedEntry);

      const nextRecent: RecentFileMeta = {
        path: resolvedEntry.path,
        name: resolvedEntry.name,
        extension: resolvedEntry.extension,
        category: resolvedEntry.category,
        size: resolvedEntry.size,
        lastOpened: Date.now(),
      };
      setRecents((prev) => {
        const filtered = prev.filter((r) => r.path !== resolvedEntry.path);
        const updated = [nextRecent, ...filtered].slice(0, 40);
        void saveRecents(updated);
        return updated;
      });
    },
    [addToast, loadDirectoryContents, rootHandle]
  );

  // Toggle favorite
  const handleToggleFavorite = useCallback(
    (entry: LocalEntry) => {
      const existed = favorites.includes(entry.path);
      setFavorites((prev) => {
        const exists = prev.includes(entry.path);
        const next = exists
          ? prev.filter((p) => p !== entry.path)
          : [entry.path, ...prev];
        void saveFavorites(next);
        return next;
      });
      recordFileActivity(
        entry.path,
        'favorited',
        existed ? 'Removido dos favoritos' : 'Adicionado aos favoritos'
      );
    },
    [favorites, recordFileActivity]
  );

  // Create new folder in active directory
  const handleCreateFolder = async (folderName: string) => {
    if (!rootHandle || permissionMode !== 'granted') return;
    const targetDir = await resolveDirectoryByPath(rootHandle, currentPath);
    const created = await createFolderInDirectory(targetDir, currentPath, folderName);
    recordFileActivity(created.path, 'created', 'Pasta criada no HD local');
    setCreatingFolder(false);
    await loadDirectoryContents(currentPath);
    void refreshRecursiveIndex(rootHandle);
    addToast({
      type: 'success',
      title: 'Pasta criada no HD local',
      description: `A pasta "${folderName}" foi criada.`,
    });
  };

  // Create new file in active directory and open in editor
  const handleCreateFile = async (rawName: string) => {
    if (!rootHandle || permissionMode !== 'granted' || !creatingFileType) return;
    const targetDir = await resolveDirectoryByPath(rootHandle, currentPath);
    const created = await createFileInDirectory(
      targetDir,
      currentPath,
      rawName,
      creatingFileType,
      creatingFileTemplate
    );
    recordFileActivity(
      created.path,
      'created',
      `Arquivo .${creatingFileType.toUpperCase()} criado no HD`
    );
    setCreatingFileType(null);
    setCreatingFileTemplate('blank');
    await loadDirectoryContents(currentPath);
    void refreshRecursiveIndex(rootHandle);
    addToast({
      type: 'success',
      title: 'Arquivo criado no HD local',
      description: `"${created.name}" pronto para edição.`,
    });
    void handleOpenEntry(created);
  };

  // Create structured project directory directly on local HD
  const handleCreateProject = async (projectName: string) => {
    if (!rootHandle || permissionMode !== 'granted') return;
    const targetDir = await resolveDirectoryByPath(rootHandle, currentPath);
    const created = await createProjectInDirectory(
      targetDir,
      currentPath,
      projectName
    );
    recordFileActivity(
      created.path,
      'created',
      'Projeto estruturado criado no HD'
    );
    setCreatingProject(false);
    await loadDirectoryContents(created.path);
    void refreshRecursiveIndex(rootHandle);
    addToast({
      type: 'success',
      title: `Projeto "${created.name}" criado no HD`,
      description:
        'Estrutura criada com README.md, Documentos, Planilhas e Midia.',
    });
  };

  // Rename file or folder
  const handleRenameEntry = async (newName: string) => {
    if (!rootHandle || !renamingEntry) return;
    const oldName = renamingEntry.name;
    const oldPath = renamingEntry.path;
    const isDir = renamingEntry.kind === 'directory';
    const parentDir = await resolveDirectoryByPath(
      rootHandle,
      renamingEntry.parentPath
    );
    const updated = await renameEntryInDirectory(
      parentDir,
      renamingEntry,
      newName
    );
    remapActivityPaths([{ oldPath, newPath: updated.path, isDir }]);
    recordFileActivity(
      updated.path,
      'renamed',
      `De "${oldName}" para "${updated.name}"`
    );
    setRenamingEntry(null);
    if (focusedEntryPath === renamingEntry.path) {
      setFocusedEntryPath(updated.path);
    }
    pushUndo({
      id: `undo-${Date.now()}`,
      type: 'rename',
      label: `"${oldName}" renomeado para "${updated.name}"`,
      entry: updated,
      oldName,
    });
    await loadDirectoryContents(currentPath);
    void refreshRecursiveIndex(rootHandle);
    addToast({
      type: 'success',
      title: 'Item renomeado no HD',
      description: `Renomeado para "${updated.name}".`,
    });
  };

  // Delete single file or folder (move to local .localdrive_trash or permanent)
  const handleDeleteEntry = async (mode: 'trash' | 'permanent' = 'trash') => {
    if (!rootHandle || !deletingEntry) return;
    const target = deletingEntry;
    const deletedPath = target.path;
    const deletedName = target.name;

    const finalizeRemovedPath = async () => {
      setDeletingEntry(null);
      contentSearchRef.current?.removePath(deletedPath);
      if (focusedEntryPath === deletedPath) {
        setFocusedEntryPath(null);
      }
      setFavorites((prev) => {
        const next = prev.filter((p) => p !== deletedPath);
        void saveFavorites(next);
        return next;
      });
      setRecents((prev) => {
        const next = prev.filter((r) => r.path !== deletedPath);
        void saveRecents(next);
        return next;
      });
      await loadDirectoryContents(currentPath);
      void refreshRecursiveIndex(rootHandle);
    };

    try {
      if (mode === 'trash') {
        const trashMeta = await moveEntryToTrash(rootHandle, target);
        pushUndo({
          id: `undo-${Date.now()}`,
          type: 'trash',
          label: `"${target.name}" movido para a Lixeira`,
          items: [trashMeta],
        });
        void refreshTrashItems(rootHandle);
      } else {
        const parentDir = await resolveDirectoryByPath(
          rootHandle,
          target.parentPath
        );
        await deleteEntryFromDirectory(parentDir, target);
      }

      await finalizeRemovedPath();
      addToast({
        type: 'success',
        title: mode === 'trash' ? 'Movido para a Lixeira' : 'Excluído do HD local',
        description:
          mode === 'trash'
            ? `"${deletedName}" pode ser restaurado na Lixeira.`
            : `"${deletedName}" foi removido permanentemente.`,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotFoundError') {
        await finalizeRemovedPath();
        void refreshTrashItems(rootHandle);
        addToast({
          type: 'info',
          title: 'Lista atualizada',
          description: `"${deletedName}" já não estava mais no disco local.`,
        });
        return;
      }
      addToast({
        type: 'error',
        title: 'Falha ao excluir item',
        description:
          err instanceof Error
            ? err.message
            : 'Verifique se o item não está aberto em outro programa.',
      });
    }
  };

  // Move or copy 1 or multiple entries directly on local HD handles
  const handleMoveOrCopyEntries = useCallback(
    async (
      entriesToProcess: LocalEntry[],
      targetDirPath: string,
      operation: 'move' | 'copy'
    ) => {
      if (!rootHandle || permissionMode !== 'granted' || entriesToProcess.length === 0) {
        return;
      }

      const trackInTasks = entriesToProcess.length >= 2;
      const taskCtx = trackInTasks
        ? createTask(
            operation === 'copy'
              ? `Copiando ${entriesToProcess.length} itens`
              : `Movendo ${entriesToProcess.length} itens`,
            true
          )
        : null;

      let succeeded = 0;
      let firstError: string | null = null;
      const movedRemaps: { oldPath: string; newPath: string; isDir: boolean }[] =
        [];
      const movedUndoItems: { entry: LocalEntry; originalParentPath: string }[] =
        [];

      for (let i = 0; i < entriesToProcess.length; i++) {
        if (taskCtx?.signal.aborted) break;
        const entry = entriesToProcess[i];
        setTransferringPath(entry.path);
        if (taskCtx) {
          updateTask(taskCtx.taskId, {
            progress: Math.round((i / entriesToProcess.length) * 100),
            detail: entry.name,
          });
        }
        try {
          const resultEntry = await moveOrCopyEntryToDirectory(
            rootHandle,
            entry,
            targetDirPath,
            operation
          );
          succeeded += 1;
          if (operation === 'move' && resultEntry.path !== entry.path) {
            movedRemaps.push({
              oldPath: entry.path,
              newPath: resultEntry.path,
              isDir: entry.kind === 'directory',
            });
            movedUndoItems.push({
              entry: resultEntry,
              originalParentPath: entry.parentPath,
            });
          } else if (operation === 'copy') {
            recordFileActivity(
              resultEntry.path,
              'copied',
              `Copiado de "${entry.name}"`
            );
          }
        } catch (err) {
          if (!firstError) {
            firstError =
              err instanceof Error
                ? err.message
                : 'Erro de permissão ou bloqueio no sistema de arquivos.';
          }
        }
      }
      setTransferringPath(null);

      if (taskCtx && !taskCtx.signal.aborted) {
        updateTask(taskCtx.taskId, {
          status: succeeded > 0 ? 'done' : 'error',
          progress: 100,
          detail:
            succeeded > 0
              ? `${succeeded}/${entriesToProcess.length} concluído(s)`
              : firstError || 'Falha na transferência',
        });
      }

      const destinationLabel = targetDirPath || rootHandle.name;

      if (movedRemaps.length > 0) {
        remapActivityPaths(movedRemaps);
        for (const m of movedRemaps) {
          recordFileActivity(
            m.newPath,
            'moved',
            `Movido para "${destinationLabel}"`
          );
        }

        const remapPath = (p: string): string => {
          for (const m of movedRemaps) {
            if (p === m.oldPath) return m.newPath;
            if (m.isDir && p.startsWith(`${m.oldPath}/`)) {
              return `${m.newPath}/${p.slice(m.oldPath.length + 1)}`;
            }
          }
          return p;
        };

        setFavorites((prev) => {
          const updated = prev.map(remapPath);
          void saveFavorites(updated);
          return updated;
        });

        setRecents((prev) => {
          const updated = prev.map((r) => {
            const mapped = remapPath(r.path);
            return mapped !== r.path ? { ...r, path: mapped } : r;
          });
          void saveRecents(updated);
          return updated;
        });
      }

      if (operation === 'move' && movedUndoItems.length > 0) {
        pushUndo({
          id: `undo-${Date.now()}`,
          type: 'move',
          label:
            movedUndoItems.length === 1
              ? `"${movedUndoItems[0].entry.name}" movido`
              : `${movedUndoItems.length} itens movidos`,
          movedEntries: movedUndoItems,
        });
      }

      setSelectedPaths(new Set());
      await loadDirectoryContents(currentPath);
      setSplitRefreshSignal((n) => n + 1);
      void refreshRecursiveIndex(rootHandle);

      if (succeeded > 0) {
        addToast({
          type: firstError ? 'warning' : 'success',
          title:
            operation === 'copy'
              ? succeeded === 1
                ? 'Cópia criada no HD local'
                : `${succeeded} itens copiados no HD local`
              : succeeded === 1
                ? 'Movido no HD local'
                : `${succeeded} itens movidos no HD local`,
          description: firstError
            ? `Destino: "${destinationLabel}". Alguns itens falharam: ${firstError}`
            : `Destino: "${destinationLabel}".`,
        });
      } else if (firstError) {
        addToast({
          type: 'error',
          title:
            operation === 'copy'
              ? 'Falha ao copiar item(ns) no HD'
              : 'Falha ao mover item(ns) no HD',
          description: firstError,
        });
      }
    },
    [
      addToast,
      createTask,
      currentPath,
      loadDirectoryContents,
      permissionMode,
      pushUndo,
      recordFileActivity,
      refreshRecursiveIndex,
      remapActivityPaths,
      rootHandle,
      updateTask,
    ]
  );

  // Download single file copy from explorer
  const handleDownloadEntry = async (entry: LocalEntry) => {
    try {
      const file = await readEntryFile(entry);
      downloadBlobAsFile(file, entry.name, file.type);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Erro ao baixar arquivo',
        description: err instanceof Error ? err.message : 'Erro de leitura.',
      });
    }
  };

  // Duplicate a single file or folder right inside its parent directory
  const handleDuplicateEntry = useCallback(
    async (entry: LocalEntry) => {
      await handleMoveOrCopyEntries([entry], entry.parentPath, 'copy');
    },
    [handleMoveOrCopyEntries]
  );

  // Copy or cut an entry to the internal clipboard
  const handleCopyOrCutEntry = useCallback(
    (entry: LocalEntry, mode: 'copy' | 'cut') => {
      setClipboard({ entries: [entry], mode });
      addToast({
        type: 'info',
        title:
          mode === 'cut'
            ? `"${entry.name}" pronto para mover`
            : `"${entry.name}" copiado`,
        description:
          'Abra a pasta de destino e clique com o botão direito → Colar (ou Ctrl+V).',
      });
    },
    [addToast]
  );

  // Paste clipboard items into the currently open directory
  const handlePasteClipboard = useCallback(async () => {
    if (!clipboard || clipboard.entries.length === 0) return;
    if (permissionMode !== 'granted') return;
    const op = clipboard.mode === 'cut' ? 'move' : 'copy';
    const items = clipboard.entries;
    if (clipboard.mode === 'cut') {
      setClipboard(null);
    }
    await handleMoveOrCopyEntries(items, currentPath, op);
  }, [clipboard, currentPath, handleMoveOrCopyEntries, permissionMode]);

  // Zip and download a single file or folder directly from the context menu
  const handleZipSingleEntry = useCallback(
    async (entry: LocalEntry) => {
      if (exportingZip) return;
      setExportingZip(true);
      try {
        const zipBlob = await createZipFromEntries(
          rootHandle,
          [entry],
          fallbackTree
        );
        downloadBlobAsFile(zipBlob, `${entry.name}.zip`, 'application/zip');
        addToast({
          type: 'success',
          title: 'Arquivo .ZIP gerado',
          description: `"${entry.name}.zip" pronto na sua pasta de downloads.`,
        });
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Erro ao compactar em .ZIP',
          description: err instanceof Error ? err.message : 'Erro de leitura.',
        });
      } finally {
        setExportingZip(false);
      }
    },
    [addToast, exportingZip, fallbackTree, rootHandle]
  );

  // Update metadata and reindex content when a file is saved inside EditorModal
  const handleFileSaved = useCallback(
    (entry: LocalEntry, meta: { size: number; lastModified: number }) => {
      const patched = {
        ...entry,
        size: meta.size,
        lastModified: meta.lastModified,
      };
      const patchEntry = (item: LocalEntry) =>
        item.path === entry.path
          ? { ...item, size: meta.size, lastModified: meta.lastModified }
          : item;
      setCurrentEntries((prev) => prev.map(patchEntry));
      setIndexedEntries((prev) => prev.map(patchEntry));
      setOpenEntry((prev) =>
        prev && prev.path === entry.path
          ? { ...prev, size: meta.size, lastModified: meta.lastModified }
          : prev
      );
      void contentSearchRef.current?.reindexSingleEntry(patched);
      recordFileActivity(
        entry.path,
        'modified',
        `${formatBytes(meta.size)} salvos no HD`
      );
    },
    [recordFileActivity]
  );

  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);

  const contentHitMap = useMemo(() => {
    const map = new Map<string, ContentSearchHit>();
    for (const hit of contentHits) {
      map.set(hit.path, hit);
    }
    return map;
  }, [contentHits]);

  const indexedByPath = useMemo(() => {
    const map = new Map<string, LocalEntry>();
    for (const item of indexedEntries) {
      map.set(item.path, item);
    }
    for (const item of currentEntries) {
      map.set(item.path, item);
    }
    return map;
  }, [currentEntries, indexedEntries]);

  // All folder paths for batch move/copy picker
  const allFolderPaths = useMemo(() => {
    const pool = indexedEntries.length > 0 ? indexedEntries : currentEntries;
    return pool
      .filter((e) => e.kind === 'directory')
      .map((e) => e.path)
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [currentEntries, indexedEntries]);

  // Compute live counts for sidebar categories
  const categoryCounts = useMemo<Record<FilterCategory, number>>(() => {
    const pool = indexedEntries.length > 0 ? indexedEntries : currentEntries;
    const filesOnly = pool.filter((e) => e.kind === 'file');
    return {
      all: filesOnly.length,
      document: filesOnly.filter((e) => e.category === 'document').length,
      spreadsheet: filesOnly.filter((e) => e.category === 'spreadsheet').length,
      pdf: filesOnly.filter((e) => e.category === 'pdf').length,
      text: filesOnly.filter((e) => e.category === 'text').length,
      media: filesOnly.filter((e) => e.category === 'media').length,
    };
  }, [currentEntries, indexedEntries]);

  const hasAdvancedFilters = useMemo(
    () =>
      advancedFilters.sizeRange !== 'any' ||
      advancedFilters.dateRange !== 'any' ||
      advancedFilters.extension.trim().length > 0 ||
      advancedFilters.tagIds.length > 0,
    [advancedFilters]
  );

  // Compute displayed entries based on section, filter, advanced filters, search (name vs content), and sort
  const displayedEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list: LocalEntry[] = [];

    if (activeSection === 'recent') {
      list = recents
        .map((r) => indexedByPath.get(r.path))
        .filter((e): e is LocalEntry => Boolean(e));
    } else if (activeSection === 'favorites') {
      list = favorites
        .map((path) => indexedByPath.get(path))
        .filter((e): e is LocalEntry => Boolean(e));
    } else if (q || activeFilter !== 'all' || hasAdvancedFilters) {
      const pool = indexedEntries.length > 0 ? indexedEntries : currentEntries;
      list = pool;
    } else {
      list = currentEntries;
    }

    if (activeFilter !== 'all') {
      list = list.filter(
        (e) => e.kind === 'file' && e.category === activeFilter
      );
    }

    if (activeTagId) {
      const pool =
        activeSection === 'drive' &&
        !q &&
        activeFilter === 'all' &&
        !hasAdvancedFilters
          ? indexedEntries.length > 0
            ? indexedEntries
            : currentEntries
          : list;
      list = pool.filter((e) =>
        annotationsMap[e.path]?.tags?.includes(activeTagId)
      );
    }

    // Combinable advanced filters
    if (hasAdvancedFilters) {
      if (advancedFilters.sizeRange !== 'any') {
        const MB = 1024 * 1024;
        list = list.filter((e) => {
          if (e.kind !== 'file') return false;
          switch (advancedFilters.sizeRange) {
            case 'small':
              return e.size < MB;
            case 'medium':
              return e.size >= MB && e.size < 10 * MB;
            case 'large':
              return e.size >= 10 * MB && e.size < 100 * MB;
            case 'huge':
              return e.size >= 100 * MB;
            default:
              return true;
          }
        });
      }

      if (advancedFilters.dateRange !== 'any') {
        const now = Date.now();
        const DAY = 24 * 60 * 60 * 1000;
        const maxAge =
          advancedFilters.dateRange === 'today'
            ? DAY
            : advancedFilters.dateRange === 'week'
              ? 7 * DAY
              : advancedFilters.dateRange === 'month'
                ? 30 * DAY
                : 365 * DAY;
        list = list.filter((e) => e.lastModified > 0 && now - e.lastModified <= maxAge);
      }

      if (advancedFilters.extension.trim()) {
        const exts = advancedFilters.extension
          .split(/[\s,;]+/)
          .map((s) => s.trim().replace(/^\./, '').toLowerCase())
          .filter(Boolean);
        if (exts.length > 0) {
          list = list.filter(
            (e) =>
              e.kind === 'file' &&
              exts.includes(e.extension.toLowerCase())
          );
        }
      }

      if (advancedFilters.tagIds.length > 0) {
        const matchAllTags = (advancedFilters.tagMatchMode ?? 'all') === 'all';
        list = list.filter((e) => {
          const entryTags = annotationsMap[e.path]?.tags ?? [];
          return matchAllTags
            ? advancedFilters.tagIds.every((id) => entryTags.includes(id))
            : advancedFilters.tagIds.some((id) => entryTags.includes(id));
        });
      }
    }

    if (q) {
      if (searchMode === 'content' && q.length >= 2) {
        list = list.filter((e) => contentHitMap.has(e.path));
      } else {
        list = list.filter(
          (e) =>
            e.name.toLowerCase().includes(q) ||
            e.path.toLowerCase().includes(q)
        );
      }
    }

    const dirFactor = sortDirection === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (searchMode === 'content' && q.length >= 2) {
        const hitA = contentHitMap.get(a.path)?.matchCount ?? 0;
        const hitB = contentHitMap.get(b.path)?.matchCount ?? 0;
        if (hitA !== hitB) return hitB - hitA;
      }
      if (a.kind !== b.kind) {
        return a.kind === 'directory' ? -1 : 1;
      }
      switch (sortField) {
        case 'size':
          return (a.size - b.size) * dirFactor;
        case 'lastModified':
          return (a.lastModified - b.lastModified) * dirFactor;
        case 'category':
          return (
            a.category.localeCompare(b.category, 'pt-BR') * dirFactor ||
            a.name.localeCompare(b.name, 'pt-BR', { numeric: true })
          );
        case 'name':
        default:
          return (
            a.name.localeCompare(b.name, 'pt-BR', {
              sensitivity: 'base',
              numeric: true,
            }) * dirFactor
          );
      }
    });
  }, [
    activeFilter,
    activeSection,
    activeTagId,
    advancedFilters,
    annotationsMap,
    contentHitMap,
    currentEntries,
    favorites,
    hasAdvancedFilters,
    indexedByPath,
    indexedEntries,
    recents,
    searchMode,
    searchQuery,
    sortDirection,
    sortField,
  ]);

  // Multi-selection handlers
  const handleToggleSelectEntry = useCallback(
    (entry: LocalEntry, opts: { shiftKey: boolean; ctrlOrMeta: boolean }) => {
      setFocusedEntryPath(entry.path);
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (opts.shiftKey && lastSelectedPathRef.current) {
          const paths = displayedEntries.map((e) => e.path);
          const startIdx = paths.indexOf(lastSelectedPathRef.current);
          const endIdx = paths.indexOf(entry.path);
          if (startIdx !== -1 && endIdx !== -1) {
            const [lo, hi] =
              startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
            for (let i = lo; i <= hi; i++) {
              next.add(paths[i]);
            }
            return next;
          }
        }

        if (next.has(entry.path)) {
          next.delete(entry.path);
        } else {
          next.add(entry.path);
        }
        lastSelectedPathRef.current = entry.path;
        return next;
      });
    },
    [displayedEntries]
  );

  const handleToggleSelectAll = useCallback(() => {
    setSelectedPaths((prev) => {
      const allSelectedNow =
        displayedEntries.length > 0 &&
        displayedEntries.every((e) => prev.has(e.path));
      if (allSelectedNow) return new Set();
      return new Set(displayedEntries.map((e) => e.path));
    });
  }, [displayedEntries]);

  const handleMarqueeSelectPaths = useCallback(
    (paths: string[], additive: boolean) => {
      setSelectedPaths((prev) => {
        const next = additive ? new Set(prev) : new Set<string>();
        for (const p of paths) next.add(p);
        return next;
      });
      if (paths.length > 0) {
        lastSelectedPathRef.current = paths[paths.length - 1];
      }
    },
    []
  );

  const selectedEntries = useMemo(
    () =>
      Array.from(selectedPaths)
        .map((p) => indexedByPath.get(p))
        .filter((e): e is LocalEntry => Boolean(e)),
    [indexedByPath, selectedPaths]
  );

  const handleBatchDownloadZip = async () => {
    if (selectedEntries.length === 0 || exportingZip) return;
    setExportingZip(true);
    const { taskId } = createTask(
      `Compactando ${selectedEntries.length} ${selectedEntries.length === 1 ? 'item' : 'itens'} em .ZIP`,
      false
    );
    updateTask(taskId, { progress: 25, detail: 'Lendo arquivos selecionados...' });
    try {
      const zipBlob = await createZipFromEntries(
        rootHandle,
        selectedEntries,
        fallbackTree
      );
      const baseName =
        selectedEntries.length === 1
          ? `${selectedEntries[0].name}.zip`
          : `LocalDrive_${selectedEntries.length}_itens.zip`;
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        detail: `${baseName} (${formatBytes(zipBlob.size)})`,
      });
      downloadBlobAsFile(zipBlob, baseName, 'application/zip');
      addToast({
        type: 'success',
        title: 'Arquivo .ZIP gerado',
        description: `${selectedEntries.length} ${selectedEntries.length === 1 ? 'item compactado' : 'itens compactados'} com sucesso.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro de leitura.';
      updateTask(taskId, { status: 'error', detail: msg });
      addToast({
        type: 'error',
        title: 'Erro ao compactar arquivos em .ZIP',
        description: msg,
      });
    } finally {
      setExportingZip(false);
    }
  };

  const handleBatchFavorite = () => {
    const filePaths = selectedEntries
      .filter((e) => e.kind === 'file')
      .map((e) => e.path);
    if (filePaths.length === 0) return;

    setFavorites((prev) => {
      const prevSet = new Set(prev);
      const allAlreadyFav = filePaths.every((p) => prevSet.has(p));
      let next: string[];
      if (allAlreadyFav) {
        const removeSet = new Set(filePaths);
        next = prev.filter((p) => !removeSet.has(p));
      } else {
        const toAdd = filePaths.filter((p) => !prevSet.has(p));
        next = [...toAdd, ...prev];
      }
      void saveFavorites(next);
      return next;
    });
  };

  const handleBatchDelete = async (mode: 'trash' | 'permanent' = 'trash') => {
    if (!rootHandle || selectedEntries.length === 0) return;
    let deletedCount = 0;
    const deletedPaths = new Set<string>();
    const trashedItems: TrashItemMeta[] = [];
    let firstErr: string | null = null;

    for (const entry of selectedEntries) {
      try {
        if (mode === 'trash') {
          const meta = await moveEntryToTrash(rootHandle, entry);
          trashedItems.push(meta);
        } else {
          const parentDir = await resolveDirectoryByPath(
            rootHandle,
            entry.parentPath
          );
          await deleteEntryFromDirectory(parentDir, entry);
        }
        deletedCount += 1;
        deletedPaths.add(entry.path);
        contentSearchRef.current?.removePath(entry.path);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'NotFoundError') {
          deletedCount += 1;
          deletedPaths.add(entry.path);
          contentSearchRef.current?.removePath(entry.path);
        } else if (!firstErr) {
          firstErr =
            err instanceof Error ? err.message : 'Erro ao excluir item.';
        }
      }
    }

    setBatchDeleteOpen(false);
    setSelectedPaths(new Set());
    if (focusedEntryPath && deletedPaths.has(focusedEntryPath)) {
      setFocusedEntryPath(null);
    }

    setFavorites((prev) => {
      const next = prev.filter((p) => !deletedPaths.has(p));
      void saveFavorites(next);
      return next;
    });
    setRecents((prev) => {
      const next = prev.filter((r) => !deletedPaths.has(r.path));
      void saveRecents(next);
      return next;
    });

    if (mode === 'trash' && trashedItems.length > 0) {
      pushUndo({
        id: `undo-${Date.now()}`,
        type: 'trash',
        label:
          trashedItems.length === 1
            ? `"${trashedItems[0].originalName}" movido para a Lixeira`
            : `${trashedItems.length} itens movidos para a Lixeira`,
        items: trashedItems,
      });
      void refreshTrashItems(rootHandle);
    }

    await loadDirectoryContents(currentPath);
    void refreshRecursiveIndex(rootHandle);

    if (deletedCount > 0) {
      addToast({
        type: firstErr ? 'warning' : 'success',
        title:
          mode === 'trash'
            ? `${deletedCount} ${deletedCount === 1 ? 'item movido' : 'itens movidos'} para a Lixeira`
            : `${deletedCount} ${deletedCount === 1 ? 'item excluído' : 'itens excluídos'} do HD local`,
        description: firstErr ? `Alguns itens falharam: ${firstErr}` : undefined,
      });
    } else if (firstErr) {
      addToast({
        type: 'error',
        title: 'Falha ao excluir itens selecionados',
        description: firstErr,
      });
    }
  };

  const handleRestoreTrashItem = useCallback(
    async (item: TrashItemMeta) => {
      if (!rootHandle) return;
      try {
        const restored = await restoreTrashEntry(rootHandle, item);
        recordFileActivity(restored.path, 'restored', 'Restaurado da Lixeira');
        await refreshTrashItems(rootHandle);
        await loadDirectoryContents(currentPathRef.current);
        void refreshRecursiveIndex(rootHandle);
        addToast({
          type: 'success',
          title: 'Item restaurado',
          description: `"${restored.name}" foi restaurado no HD.`,
        });
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Falha ao restaurar item',
          description:
            err instanceof Error ? err.message : 'Erro ao restaurar arquivo.',
        });
      }
    },
    [
      addToast,
      loadDirectoryContents,
      recordFileActivity,
      refreshRecursiveIndex,
      refreshTrashItems,
      rootHandle,
    ]
  );

  const handlePermanentDeleteTrashItem = useCallback(
    async (item: TrashItemMeta) => {
      if (!rootHandle) return;
      try {
        await permanentlyDeleteTrashEntry(rootHandle, item.id);
        await refreshTrashItems(rootHandle);
        addToast({
          type: 'success',
          title: 'Excluído permanentemente',
          description: `"${item.originalName}" foi removido definitivamente.`,
        });
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Falha ao remover da Lixeira',
          description:
            err instanceof Error ? err.message : 'Erro ao remover item.',
        });
      }
    },
    [addToast, refreshTrashItems, rootHandle]
  );

  const handleEmptyTrash = useCallback(async () => {
    if (!rootHandle) return;
    try {
      await emptyTrashDirectory(rootHandle);
      setTrashItems([]);
      addToast({
        type: 'success',
        title: 'Lixeira esvaziada',
        description: 'Todos os itens da Lixeira foram removidos do disco.',
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Falha ao esvaziar Lixeira',
        description:
          err instanceof Error ? err.message : 'Erro ao limpar Lixeira.',
      });
    }
  }, [addToast, rootHandle]);

  const handleExecuteUndo = useCallback(async () => {
    if (!rootHandle || !undoOp || undoBusy) return;
    setUndoBusy(true);
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    try {
      if (undoOp.type === 'trash') {
        for (const item of undoOp.items) {
          await restoreTrashEntry(rootHandle, item);
        }
        await refreshTrashItems(rootHandle);
      } else if (undoOp.type === 'rename') {
        const parentDir = await resolveDirectoryByPath(
          rootHandle,
          undoOp.entry.parentPath
        );
        await renameEntryInDirectory(parentDir, undoOp.entry, undoOp.oldName);
      } else if (undoOp.type === 'move') {
        for (const moved of undoOp.movedEntries) {
          await moveOrCopyEntryToDirectory(
            rootHandle,
            moved.entry,
            moved.originalParentPath,
            'move'
          );
        }
      }
      setUndoOp(null);
      await loadDirectoryContents(currentPathRef.current);
      void refreshRecursiveIndex(rootHandle);
      addToast({
        type: 'success',
        title: 'Ação desfeita',
        description: undoOp.label,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Não foi possível desfazer',
        description:
          err instanceof Error ? err.message : 'Operação não pôde ser revertida.',
      });
    } finally {
      setUndoBusy(false);
    }
  }, [
    addToast,
    loadDirectoryContents,
    refreshRecursiveIndex,
    refreshTrashItems,
    rootHandle,
    undoBusy,
    undoOp,
  ]);

  const rootName = rootHandle?.name ?? fallbackTree?.rootName ?? null;
  const workspaceKey = activeWorkspaceId || fallbackTree?.rootName || 'default';
  workspaceKeyRef.current = workspaceKey;

  // Hydrate per-workspace tags, local notes & activity history whenever workspaceKey changes
  useEffect(() => {
    let cancelled = false;
    void loadWorkspaceAnnotations(workspaceKey).then((map) => {
      if (!cancelled) setAnnotationsMap(map);
    });
    void loadWorkspaceActivity(workspaceKey).then((map) => {
      if (!cancelled) setActivityMap(map);
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceKey]);

  const handleToggleTagOnEntry = useCallback(
    (entryPath: string, tagId: string) => {
      const tagLabel =
        customTags.find((t) => t.id === tagId)?.name ?? 'Etiqueta';
      const alreadyHas =
        annotationsMap[entryPath]?.tags?.includes(tagId) ?? false;
      setAnnotationsMap((prev) => {
        const curr = prev[entryPath] ?? {
          tags: [],
          note: '',
          updatedAt: Date.now(),
        };
        const has = curr.tags.includes(tagId);
        const nextTags = has
          ? curr.tags.filter((id) => id !== tagId)
          : [...curr.tags, tagId];
        const nextMap = {
          ...prev,
          [entryPath]: { ...curr, tags: nextTags, updatedAt: Date.now() },
        };
        void saveWorkspaceAnnotations(workspaceKey, nextMap);
        return nextMap;
      });
      recordFileActivity(
        entryPath,
        'tagged',
        alreadyHas
          ? `Etiqueta "${tagLabel}" removida`
          : `Etiqueta "${tagLabel}" adicionada`
      );
    },
    [annotationsMap, customTags, recordFileActivity, workspaceKey]
  );

  const handleCreateCustomTag = useCallback((name: string, color: string) => {
    const newTag: FileTag = {
      id: `tag-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name,
      color,
    };
    setCustomTags((prev) => {
      const next = [...prev, newTag];
      void saveCustomTags(next);
      return next;
    });
  }, []);

  const handleUpdateNoteOnEntry = useCallback(
    (entryPath: string, note: string) => {
      setAnnotationsMap((prev) => {
        const curr = prev[entryPath] ?? {
          tags: [],
          note: '',
          updatedAt: Date.now(),
        };
        const nextMap = {
          ...prev,
          [entryPath]: { ...curr, note, updatedAt: Date.now() },
        };
        void saveWorkspaceAnnotations(workspaceKey, nextMap);
        return nextMap;
      });
      recordFileActivity(
        entryPath,
        'note',
        note.trim() ? 'Nota local atualizada' : 'Nota local removida'
      );
    },
    [recordFileActivity, workspaceKey]
  );

  // Count how many indexed items have each tag
  const tagCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const [path, meta] of Object.entries(annotationsMap)) {
      if (!indexedByPath.has(path)) continue;
      for (const tid of meta.tags) {
        counts[tid] = (counts[tid] ?? 0) + 1;
      }
    }
    return counts;
  }, [annotationsMap, indexedByPath]);

  const activeTagObj = useMemo(
    () => customTags.find((t) => t.id === activeTagId) ?? null,
    [activeTagId, customTags]
  );

  // Determine whether current 2 selected files can be side-by-side compared
  const comparablePair = useMemo<[LocalEntry, LocalEntry] | null>(() => {
    if (selectedEntries.length !== 2) return null;
    const [a, b] = selectedEntries;
    const isTextLike = (e: LocalEntry) =>
      e.kind === 'file' &&
      (e.editorKind === 'text' || e.extension.toLowerCase() === 'csv');
    return isTextLike(a) && isTextLike(b) ? [a, b] : null;
  }, [selectedEntries]);

  // Save companion/derived files (DOCX->PDF, PDF split, PDF->PNG, Image convert, Vault .ldenc)
  const handleSaveCompanionFile = useCallback(
    async (
      fileName: string,
      data: Blob | Uint8Array,
      mimeType: string,
      parentPathOverride?: string
    ) => {
      const targetParentPath =
        parentPathOverride !== undefined
          ? parentPathOverride
          : openEntry?.parentPath ?? currentPath;

      if (rootHandle && permissionMode === 'granted') {
        const targetDir = await resolveDirectoryByPath(
          rootHandle,
          targetParentPath
        );
        const created = await writeNewBinaryFileInDirectory(
          targetDir,
          targetParentPath,
          fileName,
          data
        );
        recordFileActivity(
          created.path,
          'created',
          `Gerado em "${targetParentPath || rootHandle.name}"`
        );
        await loadDirectoryContents(currentPath);
        setSplitRefreshSignal((n) => n + 1);
        void refreshRecursiveIndex(rootHandle);
        addToast({
          type: 'success',
          title: 'Arquivo salvo no HD local',
          description: `"${created.name}" gravado em "${targetParentPath || rootHandle.name}".`,
        });
      } else {
        downloadBlobAsFile(data, fileName, mimeType);
        addToast({
          type: 'info',
          title: 'Arquivo exportado via download',
          description: `"${fileName}" salvo na sua pasta de downloads.`,
        });
      }
    },
    [
      addToast,
      currentPath,
      loadDirectoryContents,
      openEntry?.parentPath,
      permissionMode,
      recordFileActivity,
      refreshRecursiveIndex,
      rootHandle,
    ]
  );

  // Selected PDFs & Images checks for batch actions
  const selectedPdfEntries = useMemo(
    () =>
      selectedEntries.filter(
        (e) => e.kind === 'file' && e.extension.toLowerCase() === 'pdf'
      ),
    [selectedEntries]
  );

  const selectedImageEntries = useMemo(
    () =>
      selectedEntries.filter(
        (e) => e.kind === 'file' && isImageExtension(e.extension)
      ),
    [selectedEntries]
  );

  // Extract ZIP files into a new subfolder on connected local HD
  const handleExtractZipFiles = useCallback(
    async (
      archiveName: string,
      items: { relativePath: string; data: Uint8Array }[],
      parentPathOverride?: string
    ) => {
      if (!rootHandle || permissionMode !== 'granted') {
        addToast({
          type: 'warning',
          title: 'Extração direta requer pasta local conectada',
          description: 'Conecte uma pasta local com permissão de gravação para extrair direto no HD.',
        });
        return;
      }
      if (items.length === 0) return;

      const folderBase =
        archiveName
          .replace(/\.zip$/i, '')
          .replace(/[<>:"/\\|?*]+/g, '_')
          .trim() || 'Extraido_ZIP';
      const targetParentPath =
        parentPathOverride !== undefined ? parentPathOverride : currentPath;
      const { taskId, signal } = createTask(`Extraindo ${archiveName}`, true);

      try {
        const parentDir = await resolveDirectoryByPath(
          rootHandle,
          targetParentPath
        );
        const destDir = await parentDir.getDirectoryHandle(folderBase, {
          create: true,
        });

        let extracted = 0;
        for (let i = 0; i < items.length; i++) {
          if (signal.aborted) break;
          const item = items[i];
          const rawSegments = item.relativePath
            .replace(/\\/g, '/')
            .split('/')
            .filter((seg) => seg && seg !== '.' && seg !== '..');
          if (rawSegments.length === 0) continue;

          const fileName = rawSegments.pop()!;
          let dirHandle = destDir;
          for (const seg of rawSegments) {
            dirHandle = await dirHandle.getDirectoryHandle(seg, {
              create: true,
            });
          }

          const fileHandle = await dirHandle.getFileHandle(fileName, {
            create: true,
          });
          const writable = await fileHandle.createWritable();
          const copy = new Uint8Array(item.data.byteLength);
          copy.set(item.data);
          await writable.write(copy);
          await writable.close();

          extracted += 1;
          updateTask(taskId, {
            progress: Math.round(((i + 1) / items.length) * 100),
            detail: `${extracted}/${items.length}: ${fileName}`,
          });
        }

        await loadDirectoryContents(currentPath);
        setSplitRefreshSignal((n) => n + 1);
        void refreshRecursiveIndex(rootHandle);

        if (!signal.aborted) {
          updateTask(taskId, {
            status: 'done',
            progress: 100,
            detail: `${extracted} arquivo(s) em "${folderBase}"`,
          });
          addToast({
            type: 'success',
            title: 'Arquivo ZIP extraído no HD',
            description: `${extracted} arquivo(s) salvo(s) na pasta "${folderBase}".`,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao extrair ZIP.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Falha ao extrair arquivo ZIP',
          description: msg,
        });
      }
    },
    [
      addToast,
      createTask,
      currentPath,
      loadDirectoryContents,
      permissionMode,
      refreshRecursiveIndex,
      rootHandle,
      updateTask,
    ]
  );

  const handleExtractZipEntry = useCallback(
    async (entry: LocalEntry) => {
      try {
        const file = await readEntryFile(entry);
        const JSZip = (await import('jszip')).default;
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const items: { relativePath: string; data: Uint8Array }[] = [];
        for (const [relPath, zObj] of Object.entries(zip.files)) {
          if (zObj.dir) continue;
          const data = await zObj.async('uint8array');
          items.push({ relativePath: relPath, data });
        }
        await handleExtractZipFiles(entry.name, items, entry.parentPath);
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Não foi possível ler o arquivo ZIP',
          description:
            err instanceof Error ? err.message : 'Arquivo corrompido ou inválido.',
        });
      }
    },
    [addToast, handleExtractZipFiles]
  );

  // Server-side conversion via streaming multipart job + SSE progress
  const handleConvertEntry = useCallback(
    async (entry: LocalEntry, targetExt: string) => {
      const { taskId, signal } = createTask(
        `Convertendo ${entry.name} → .${targetExt.toUpperCase()}`,
        true
      );
      try {
        const file = await readEntryFile(entry);
        const result = await runServerConvertJob({
          file,
          fileName: entry.name,
          targetFormat: targetExt,
          signal,
          onProgress: (progress, stage) => {
            updateTask(taskId, { progress, detail: stage });
          },
        });
        await handleSaveCompanionFile(
          result.fileName,
          result.blob,
          result.mimeType,
          entry.parentPath
        );
        recordFileActivity(
          entry.path,
          'converted',
          `Convertido para .${targetExt.toUpperCase()} (${result.fileName})`
        );
        updateTask(taskId, {
          status: 'done',
          progress: 100,
          detail: result.fileName,
        });
      } catch (err) {
        if (signal.aborted) return;
        const msg =
          err instanceof Error ? err.message : 'Erro durante a conversão.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Falha ao converter arquivo',
          description: msg,
        });
      }
    },
    [addToast, createTask, handleSaveCompanionFile, recordFileActivity, updateTask]
  );

  // Server-side image / PDF compression & optimization
  const handleOptimizeEntry = useCallback(
    async (entry: LocalEntry) => {
      const { taskId, signal } = createTask(`Otimizando ${entry.name}`, true);
      updateTask(taskId, { progress: 30, detail: 'Comprimindo no servidor...' });
      try {
        const file = await readEntryFile(entry);
        const result = await optimizeFileOnServer({
          file,
          fileName: entry.name,
          quality: 82,
          signal,
        });
        await handleSaveCompanionFile(
          result.fileName,
          result.blob,
          result.mimeType,
          entry.parentPath
        );
        const savedPct =
          result.originalSize > 0
            ? Math.round(
                ((result.originalSize - result.optimizedSize) /
                  result.originalSize) *
                  100
              )
            : 0;
        const summary = `${formatBytes(result.originalSize)} → ${formatBytes(result.optimizedSize)}${savedPct > 0 ? ` (-${savedPct}%)` : ''}`;
        recordFileActivity(entry.path, 'optimized', `${result.fileName}: ${summary}`);
        updateTask(taskId, {
          status: 'done',
          progress: 100,
          detail: summary,
        });
        addToast({
          type: 'success',
          title: 'Arquivo otimizado com sucesso',
          description: `${result.fileName}: ${summary}`,
        });
      } catch (err) {
        if (signal.aborted) return;
        const msg =
          err instanceof Error ? err.message : 'Erro ao otimizar arquivo.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Falha ao otimizar arquivo',
          description: msg,
        });
      }
    },
    [addToast, createTask, handleSaveCompanionFile, recordFileActivity, updateTask]
  );

  // Merge 2+ selected PDFs into a single PDF directly in active folder
  const handleBatchMergePdfs = useCallback(async () => {
    if (selectedPdfEntries.length < 2) return;
    const { taskId, signal } = createTask(
      `Unindo ${selectedPdfEntries.length} PDFs`,
      true
    );
    try {
      const { PDFDocument } = await import('pdf-lib');
      const mergedPdf = await PDFDocument.create();
      for (let i = 0; i < selectedPdfEntries.length; i++) {
        if (signal.aborted) return;
        const pdfEntry = selectedPdfEntries[i];
        updateTask(taskId, {
          progress: Math.round((i / selectedPdfEntries.length) * 90),
          detail: `Mesclando ${pdfEntry.name}...`,
        });
        const file = await readEntryFile(pdfEntry);
        const srcDoc = await PDFDocument.load(await file.arrayBuffer());
        const copiedPages = await mergedPdf.copyPages(
          srcDoc,
          srcDoc.getPageIndices()
        );
        for (const page of copiedPages) {
          mergedPdf.addPage(page);
        }
      }
      if (signal.aborted) return;
      updateTask(taskId, { progress: 95, detail: 'Gravando PDF final...' });
      const mergedBytes = await mergedPdf.save({ useObjectStreams: true });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const outName = `PDF_Unido_${stamp}.pdf`;
      await handleSaveCompanionFile(
        outName,
        mergedBytes,
        'application/pdf',
        currentPath
      );
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        detail: `${outName} (${formatBytes(mergedBytes.byteLength)})`,
      });
      setSelectedPaths(new Set());
    } catch (err) {
      if (signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Erro ao unir PDFs.';
      updateTask(taskId, { status: 'error', detail: msg });
      addToast({
        type: 'error',
        title: 'Falha ao unir PDFs',
        description: msg,
      });
    }
  }, [
    addToast,
    createTask,
    currentPath,
    handleSaveCompanionFile,
    selectedPdfEntries,
    updateTask,
  ]);

  // Batch convert / resize images modal execution
  const handleBatchImageProcess = useCallback(
    async (options: BatchImageOptions) => {
      if (batchImageEntries.length === 0) return;
      const targets = [...batchImageEntries];
      const { taskId, signal } = createTask(
        `Convertendo ${targets.length} ${targets.length === 1 ? 'imagem' : 'imagens'} para ${options.targetFormat.toUpperCase()}`,
        true
      );
      let okCount = 0;
      let lastErr = '';
      for (let i = 0; i < targets.length; i++) {
        if (signal.aborted) break;
        const imgEntry = targets[i];
        updateTask(taskId, {
          progress: Math.round((i / targets.length) * 100),
          detail: `${i + 1}/${targets.length}: ${imgEntry.name}`,
        });
        try {
          const file = await readEntryFile(imgEntry);
          const result = await optimizeFileOnServer({
            file,
            fileName: imgEntry.name,
            targetFormat: options.targetFormat,
            quality: options.quality,
            maxWidth: options.maxWidth,
            maxHeight: options.maxHeight,
            signal,
          });
          await handleSaveCompanionFile(
            result.fileName,
            result.blob,
            result.mimeType,
            imgEntry.parentPath
          );
          okCount += 1;
        } catch (err) {
          if (signal.aborted) break;
          lastErr = err instanceof Error ? err.message : 'Erro na conversão.';
        }
      }
      if (!signal.aborted) {
        updateTask(taskId, {
          status: okCount > 0 ? 'done' : 'error',
          progress: 100,
          detail:
            okCount > 0
              ? `${okCount}/${targets.length} imagem(ns) convertida(s)`
              : lastErr || 'Nenhuma imagem convertida',
        });
        if (okCount > 0) {
          setSelectedPaths(new Set());
        }
      }
    },
    [batchImageEntries, createTask, handleSaveCompanionFile, updateTask]
  );

  // Smart Folders handlers
  const handleSaveSmartFolder = useCallback(
    (name: string) => {
      const folder: SmartFolder = {
        id: `smart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        query: searchQuery,
        category: activeFilter,
        filters: {
          ...advancedFilters,
          tagIds: [...advancedFilters.tagIds],
          tagMatchMode: advancedFilters.tagMatchMode ?? 'all',
        },
        createdAt: Date.now(),
      };
      setSmartFolders((prev) => {
        const next = [folder, ...prev];
        void saveSmartFolders(next);
        return next;
      });
      setActiveSmartFolderId(folder.id);
      addToast({
        type: 'success',
        title: 'Pasta Inteligente salva',
        description: `"${name}" foi fixada na barra lateral.`,
      });
    },
    [activeFilter, addToast, advancedFilters, searchQuery]
  );

  const handleSelectSmartFolder = useCallback((folder: SmartFolder) => {
    setActiveSection('drive');
    setActiveTagId(null);
    setSearchQuery(folder.query || '');
    setActiveFilter(folder.category);
    setAdvancedFilters({
      ...folder.filters,
      tagIds: [...folder.filters.tagIds],
      tagMatchMode: folder.filters.tagMatchMode ?? 'all',
    });
    setActiveSmartFolderId(folder.id);
    setSelectedPaths(new Set());
  }, []);

  const handleDeleteSmartFolder = useCallback(
    (folderId: string) => {
      setSmartFolders((prev) => {
        const next = prev.filter((f) => f.id !== folderId);
        void saveSmartFolders(next);
        return next;
      });
      if (activeSmartFolderId === folderId) {
        setActiveSmartFolderId(null);
      }
    },
    [activeSmartFolderId]
  );

  // Listen for drag-and-drop events from SplitPaneExplorer
  useEffect(() => {
    const onPaneDrop = (ev: Event) => {
      const custom = ev as CustomEvent<{
        paths: string[];
        targetDirPath: string;
        operation: 'copy' | 'move';
      }>;
      const detail = custom.detail;
      if (!detail || !Array.isArray(detail.paths) || detail.paths.length === 0) {
        return;
      }
      const matchedEntries = detail.paths
        .map((p) => indexedByPath.get(p))
        .filter((e): e is LocalEntry => Boolean(e));
      if (matchedEntries.length > 0) {
        void handleMoveOrCopyEntries(
          matchedEntries,
          detail.targetDirPath,
          detail.operation
        );
      }
    };
    window.addEventListener('localdrive:pane-drop', onPaneDrop);
    return () => window.removeEventListener('localdrive:pane-drop', onPaneDrop);
  }, [handleMoveOrCopyEntries, indexedByPath]);

  // Batch Rename handler
  const handleBatchRename = useCallback(
    async (plans: { entry: LocalEntry; newName: string }[]) => {
      if (!rootHandle || permissionMode !== 'granted') return;
      let renamed = 0;
      let firstError: string | null = null;

      for (const plan of plans) {
        try {
          const parentDir = await resolveDirectoryByPath(
            rootHandle,
            plan.entry.parentPath
          );
          const updated = await renameEntryInDirectory(
            parentDir,
            plan.entry,
            plan.newName
          );
          remapActivityPaths([
            {
              oldPath: plan.entry.path,
              newPath: updated.path,
              isDir: plan.entry.kind === 'directory',
            },
          ]);
          recordFileActivity(
            updated.path,
            'renamed',
            `De "${plan.entry.name}" para "${updated.name}"`
          );
          renamed += 1;
        } catch (err) {
          if (!firstError) {
            firstError =
              err instanceof Error ? err.message : 'Erro ao renomear item.';
          }
        }
      }

      setBatchRenameOpen(false);
      setSelectedPaths(new Set());
      await loadDirectoryContents(currentPath);
      void refreshRecursiveIndex(rootHandle);

      if (renamed > 0) {
        addToast({
          type: firstError ? 'warning' : 'success',
          title: `${renamed} ${renamed === 1 ? 'item renomeado' : 'itens renomeados'} no HD`,
          description: firstError
            ? `Alguns itens falharam: ${firstError}`
            : undefined,
        });
      } else if (firstError) {
        addToast({
          type: 'error',
          title: 'Falha na renomeação em lote',
          description: firstError,
        });
      }
    },
    [
      addToast,
      currentPath,
      loadDirectoryContents,
      permissionMode,
      recordFileActivity,
      refreshRecursiveIndex,
      remapActivityPaths,
      rootHandle,
    ]
  );

  // Delete arbitrary list of entries (used by StorageAnalyzerModal)
  // Prunes deleted paths immediately from state without triggering a full HD re-scan
  // until the analyzer modal is closed and reopened.
  const handleDeleteArbitraryEntries = useCallback(
    async (entriesToDelete: LocalEntry[]) => {
      if (!rootHandle || entriesToDelete.length === 0) return;
      let deletedCount = 0;
      const deletedPaths = new Set<string>();
      for (const entry of entriesToDelete) {
        try {
          const parentDir = await resolveDirectoryByPath(
            rootHandle,
            entry.parentPath
          );
          await deleteEntryFromDirectory(parentDir, entry);
          deletedCount += 1;
          deletedPaths.add(entry.path);
          contentSearchRef.current?.removePath(entry.path);
        } catch {
          // continue deleting remaining entries
        }
      }
      if (deletedCount > 0) {
        analyzerDirtyRef.current = true;
        setCurrentEntries((prev) =>
          prev.filter((e) => !deletedPaths.has(e.path))
        );
        setIndexedEntries((prev) =>
          prev.filter((e) => !deletedPaths.has(e.path))
        );
        setSelectedPaths((prev) => {
          let changed = false;
          for (const p of deletedPaths) {
            if (prev.has(p)) {
              changed = true;
              break;
            }
          }
          if (!changed) return prev;
          const next = new Set(prev);
          for (const p of deletedPaths) next.delete(p);
          return next;
        });
        setFocusedEntryPath((prev) =>
          prev && deletedPaths.has(prev) ? null : prev
        );
        setFavorites((prev) => {
          const next = prev.filter((p) => !deletedPaths.has(p));
          void saveFavorites(next);
          return next;
        });
        setRecents((prev) => {
          const next = prev.filter((r) => !deletedPaths.has(r.path));
          void saveRecents(next);
          return next;
        });
        addToast({
          type: 'success',
          title: `${deletedCount} ${deletedCount === 1 ? 'arquivo removido' : 'arquivos removidos'} do HD`,
          description: 'Espaço liberado diretamente no disco local.',
        });
      }
    },
    [addToast, rootHandle]
  );

  // Track navigation history whenever section, path, filter, or tag changes
  useEffect(() => {
    if (permissionMode !== 'granted' && permissionMode !== 'fallback') return;

    const pending = pendingStepTargetRef.current;
    if (pending) {
      if (
        pending.section === activeSection &&
        pending.path === currentPath &&
        pending.filter === activeFilter &&
        pending.tagId === activeTagId
      ) {
        pendingStepTargetRef.current = null;
      }
      return;
    }

    const curr = navHistoryRef.current[navIdxRef.current];
    if (
      curr &&
      curr.section === activeSection &&
      curr.path === currentPath &&
      curr.filter === activeFilter &&
      curr.tagId === activeTagId
    ) {
      return;
    }

    const nextStack = navHistoryRef.current.slice(0, navIdxRef.current + 1);
    nextStack.push({
      section: activeSection,
      path: currentPath,
      filter: activeFilter,
      tagId: activeTagId,
    });
    if (nextStack.length > 60) {
      nextStack.shift();
    }
    navHistoryRef.current = nextStack;
    navIdxRef.current = nextStack.length - 1;
    syncNavFlags();
  }, [
    activeFilter,
    activeSection,
    activeTagId,
    currentPath,
    permissionMode,
    syncNavFlags,
  ]);

  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;
  const activeSectionRef = useRef(activeSection);
  activeSectionRef.current = activeSection;
  const activeFilterRef = useRef(activeFilter);
  activeFilterRef.current = activeFilter;
  const activeTagIdRef = useRef(activeTagId);
  activeTagIdRef.current = activeTagId;

  const applyNavLocation = useCallback(
    async (loc: NavLocation) => {
      pendingStepTargetRef.current = loc;
      setSearchQuery('');
      setActiveSection(loc.section);
      setActiveFilter(loc.filter);
      setActiveTagId(loc.tagId);
      setSelectedPaths(new Set());
      setFocusedEntryPath(null);
      syncNavFlags();

      if (loc.path !== currentPathRef.current) {
        await loadDirectoryContents(loc.path);
        if (currentPathRef.current !== loc.path) {
          pendingStepTargetRef.current = null;
        }
      }
    },
    [loadDirectoryContents, syncNavFlags]
  );

  const handleGoBack = useCallback(async () => {
    if (searchQueryRef.current.trim().length > 0) {
      setSearchQuery('');
      return;
    }
    if (navIdxRef.current <= 0) return;
    navIdxRef.current -= 1;
    const target = navHistoryRef.current[navIdxRef.current];
    if (target) {
      await applyNavLocation(target);
    }
  }, [applyNavLocation]);

  const handleGoForward = useCallback(async () => {
    if (navIdxRef.current >= navHistoryRef.current.length - 1) return;
    navIdxRef.current += 1;
    const target = navHistoryRef.current[navIdxRef.current];
    if (target) {
      await applyNavLocation(target);
    }
  }, [applyNavLocation]);

  const handleJumpToHistory = useCallback(
    async (idx: number) => {
      if (idx < 0 || idx >= navHistoryRef.current.length) return;
      navIdxRef.current = idx;
      const target = navHistoryRef.current[idx];
      if (target) {
        await applyNavLocation(target);
      }
    },
    [applyNavLocation]
  );

  // Keep active tab synced with current location & history
  const computeTabTitle = useCallback(
    (loc: NavLocation) => {
      if (loc.section === 'recent') return 'Recentes';
      if (loc.section === 'favorites') return 'Favoritos';
      if (loc.section === 'trash') return 'Lixeira';
      if (loc.tagId) {
        return customTags.find((t) => t.id === loc.tagId)?.name ?? 'Etiqueta';
      }
      if (loc.filter !== 'all') {
        const labels: Record<FilterCategory, string> = {
          all: 'Arquivos',
          document: 'Word',
          spreadsheet: 'Planilhas',
          pdf: 'PDFs',
          text: 'Texto',
          media: 'Mídia',
        };
        return labels[loc.filter];
      }
      if (!loc.path) return rootName || 'Raiz';
      const parts = loc.path.split('/').filter(Boolean);
      return parts[parts.length - 1] || loc.path;
    },
    [customTags, rootName]
  );

  useEffect(() => {
    const loc: NavLocation = {
      section: activeSection,
      path: currentPath,
      filter: activeFilter,
      tagId: activeTagId,
    };
    const title = computeTabTitle(loc);
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeTabId
          ? {
              ...tab,
              title,
              path: currentPath,
              section: activeSection,
              filter: activeFilter,
              tagId: activeTagId,
              history: [...navHistoryRef.current],
              historyIdx: navIdxRef.current,
            }
          : tab
      )
    );
  }, [
    activeFilter,
    activeSection,
    activeTabId,
    activeTagId,
    computeTabTitle,
    currentPath,
    navHistoryIdxState,
    navHistoryState,
  ]);

  const handleSelectTab = useCallback(
    (tabId: string) => {
      if (tabId === activeTabId) return;
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return;
      setActiveTabId(tabId);
      const tabHistory =
        target.history.length > 0
          ? target.history.map((h) => ({ ...h }))
          : [
              {
                section: target.section,
                path: target.path,
                filter: target.filter,
                tagId: target.tagId,
              },
            ];
      const tabIdx = Math.min(
        Math.max(0, target.historyIdx),
        tabHistory.length - 1
      );
      navHistoryRef.current = tabHistory;
      navIdxRef.current = tabIdx;
      void applyNavLocation({
        section: target.section,
        path: target.path,
        filter: target.filter,
        tagId: target.tagId,
      });
    },
    [activeTabId, applyNavLocation, tabs]
  );

  const handleAddTab = useCallback(
    (initialPath?: string) => {
      const targetPath = initialPath !== undefined ? initialPath : currentPath;
      const newLoc: NavLocation = {
        section: 'drive',
        path: targetPath,
        filter: 'all',
        tagId: null,
      };
      const newId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const newTab: ExplorerTab = {
        id: newId,
        title: computeTabTitle(newLoc),
        path: targetPath,
        section: 'drive',
        filter: 'all',
        tagId: null,
        history: [newLoc],
        historyIdx: 0,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newId);
      navHistoryRef.current = [newLoc];
      navIdxRef.current = 0;
      void applyNavLocation(newLoc);
    },
    [applyNavLocation, computeTabTitle, currentPath]
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx === -1) return prev;
        const nextTabs = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId) {
          const fallback = nextTabs[Math.max(0, idx - 1)] ?? nextTabs[0];
          if (fallback) {
            setActiveTabId(fallback.id);
            const h =
              fallback.history.length > 0
                ? fallback.history.map((x) => ({ ...x }))
                : [
                    {
                      section: fallback.section,
                      path: fallback.path,
                      filter: fallback.filter,
                      tagId: fallback.tagId,
                    },
                  ];
            navHistoryRef.current = h;
            navIdxRef.current = Math.min(
              Math.max(0, fallback.historyIdx),
              h.length - 1
            );
            void applyNavLocation({
              section: fallback.section,
              path: fallback.path,
              filter: fallback.filter,
              tagId: fallback.tagId,
            });
          }
        }
        return nextTabs;
      });
    },
    [activeTabId, applyNavLocation]
  );

  const handleGoUp = useCallback(() => {
    if (searchQueryRef.current.trim().length > 0) {
      setSearchQuery('');
      return;
    }
    if (
      activeSectionRef.current !== 'drive' ||
      activeFilterRef.current !== 'all' ||
      activeTagIdRef.current !== null ||
      hasAdvancedFilters
    ) {
      setActiveSection('drive');
      setActiveFilter('all');
      setActiveTagId(null);
      setAdvancedFilters(DEFAULT_ADVANCED_FILTERS);
      setActiveSmartFolderId(null);
      setSelectedPaths(new Set());
      return;
    }
    const curr = currentPathRef.current;
    if (!curr) return;
    const parts = curr.split('/').filter(Boolean);
    parts.pop();
    void loadDirectoryContents(parts.join('/'));
  }, [hasAdvancedFilters, loadDirectoryContents]);

  const canGoBack = hasHistoryBack || searchQuery.trim().length > 0;
  const canGoForward = hasHistoryForward;
  const canGoUp =
    searchQuery.trim().length > 0 ||
    activeSection !== 'drive' ||
    activeFilter !== 'all' ||
    activeTagId !== null ||
    hasAdvancedFilters ||
    currentPath !== '';

  // Global keyboard shortcuts: Ctrl+K Command Palette, Alt+C chords, Alt+Left/Right/Up, Backspace, F2 Rename, Ctrl+V Paste, Space Details, Arrows/Enter/Delete
  useEffect(() => {
    const anyModalOpen = Boolean(
      openEntry ||
        creatingFolder ||
        creatingProject ||
        creatingFileType ||
        renamingEntry ||
        deletingEntry ||
        singleMoveEntry ||
        batchDeleteOpen ||
        batchMoveOpen ||
        batchRenameOpen ||
        storageAnalyzerOpen ||
        vaultModalState ||
        compareEntries
    );

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+K / Cmd+K toggles Command Palette
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!openEntry) {
          setCommandPaletteOpen((o) => !o);
        }
        return;
      }

      if (commandPaletteOpen || anyModalOpen) return;

      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable)
      ) {
        return;
      }

      // Alt+C chord prefix (Drive-style: Alt+C then F = Nova pasta, U = Carregar arquivo, I = Carregar pasta)
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        altCChordRef.current = Date.now();
        return;
      }

      if (
        altCChordRef.current > 0 &&
        Date.now() - altCChordRef.current <= 1500 &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        const chordKey = e.key.toLowerCase();
        if (chordKey === 'f' || chordKey === 'u' || chordKey === 'i') {
          e.preventDefault();
          altCChordRef.current = 0;
          if (chordKey === 'f' && permissionMode === 'granted') {
            setActiveSection('drive');
            setCreatingFolder(true);
          } else if (
            chordKey === 'u' &&
            (permissionMode === 'granted' || permissionMode === 'fallback')
          ) {
            uploadFilesInputRef.current?.click();
          } else if (
            chordKey === 'i' &&
            (permissionMode === 'granted' || permissionMode === 'fallback')
          ) {
            uploadFolderInputRef.current?.click();
          }
          return;
        }
      }

      // Ctrl+V / Cmd+V pastes internal clipboard into active directory
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'v' &&
        permissionMode === 'granted' &&
        clipboard &&
        clipboard.entries.length > 0
      ) {
        e.preventDefault();
        void handlePasteClipboard();
        return;
      }

      // Press '/' to jump directly into the top search bar
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      // Folder & view navigation shortcuts: Alt+Left (Back), Alt+Right (Forward), Alt+Up (Up), Backspace (Back)
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        void handleGoBack();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowRight') {
        e.preventDefault();
        void handleGoForward();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowUp') {
        e.preventDefault();
        handleGoUp();
        return;
      }
      if (
        e.key === 'Backspace' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        void handleGoBack();
        return;
      }

      if (displayedEntries.length === 0) return;

      // F2 renames focused entry
      if (
        e.key === 'F2' &&
        permissionMode === 'granted' &&
        focusedEntryPath
      ) {
        const target = displayedEntries.find(
          (item) => item.path === focusedEntryPath
        );
        if (target) {
          e.preventDefault();
          setRenamingEntry(target);
        }
        return;
      }

      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (!detailsOpen) {
          if (!focusedEntryPath) {
            setFocusedEntryPath(
              selectedEntries[0]?.path ?? displayedEntries[0].path
            );
          }
          setDetailsOpen(true);
        } else {
          setDetailsOpen(false);
        }
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const currIdx = focusedEntryPath
          ? displayedEntries.findIndex((item) => item.path === focusedEntryPath)
          : -1;
        const nextIdx =
          e.key === 'ArrowDown'
            ? Math.min(displayedEntries.length - 1, currIdx + 1)
            : Math.max(0, currIdx <= 0 ? 0 : currIdx - 1);
        const target = displayedEntries[nextIdx];
        if (target) {
          setFocusedEntryPath(target.path);
        }
        return;
      }

      if (e.key === 'Enter' && focusedEntryPath) {
        const target = displayedEntries.find(
          (item) => item.path === focusedEntryPath
        );
        if (target) {
          e.preventDefault();
          void handleOpenEntry(target);
        }
        return;
      }

      if (
        e.key === 'Delete' &&
        permissionMode === 'granted' &&
        focusedEntryPath
      ) {
        const target = displayedEntries.find(
          (item) => item.path === focusedEntryPath
        );
        if (target) {
          e.preventDefault();
          setDeletingEntry(target);
        }
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (commandPaletteOpen || anyModalOpen) return;
      if (e.button === 3) {
        e.preventDefault();
        void handleGoBack();
      } else if (e.button === 4) {
        e.preventDefault();
        void handleGoForward();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [
    batchDeleteOpen,
    batchMoveOpen,
    batchRenameOpen,
    clipboard,
    commandPaletteOpen,
    compareEntries,
    creatingFileType,
    creatingFolder,
    creatingProject,
    deletingEntry,
    detailsOpen,
    displayedEntries,
    focusedEntryPath,
    handleGoBack,
    handleGoForward,
    handleGoUp,
    handleOpenEntry,
    handlePasteClipboard,
    openEntry,
    permissionMode,
    renamingEntry,
    selectedEntries,
    singleMoveEntry,
    storageAnalyzerOpen,
    vaultModalState,
  ]);

  const focusedEntry = useMemo(() => {
    if (focusedEntryPath) {
      return indexedByPath.get(focusedEntryPath) ?? null;
    }
    return selectedEntries[0] ?? null;
  }, [focusedEntryPath, indexedByPath, selectedEntries]);

  // Stable refs & memoized callbacks so React.memo(FileExplorer/Sidebar) skip unrelated re-renders
  const latestActionsRef = useRef({
    handleConnectLocalFolder,
    handleSelectWorkspace,
    handleReauthorize,
    handleBatchDownloadZip,
    handleBatchFavorite,
    handleDownloadEntry,
    comparablePair,
    detailsOpen,
    focusedEntryPath,
    displayedEntries,
    selectedEntries,
    sortField,
    sortDirection,
    sidebarCollapsed,
    persistPrefs,
  });
  latestActionsRef.current = {
    handleConnectLocalFolder,
    handleSelectWorkspace,
    handleReauthorize,
    handleBatchDownloadZip,
    handleBatchFavorite,
    handleDownloadEntry,
    comparablePair,
    detailsOpen,
    focusedEntryPath,
    displayedEntries,
    selectedEntries,
    sortField,
    sortDirection,
    sidebarCollapsed,
    persistPrefs,
  };

  const handleClearSelection = useCallback(() => {
    setSelectedPaths(new Set());
  }, []);

  const handleBatchDownloadZipStable = useCallback(() => {
    void latestActionsRef.current.handleBatchDownloadZip();
  }, []);

  const handleOpenBatchMove = useCallback(() => setBatchMoveOpen(true), []);
  const handleOpenBatchRename = useCallback(() => setBatchRenameOpen(true), []);
  const handleOpenBatchDelete = useCallback(() => setBatchDeleteOpen(true), []);

  const handleCompareSelectedStable = useCallback(() => {
    const pair = latestActionsRef.current.comparablePair;
    if (pair) setCompareEntries(pair);
  }, []);

  const handleBatchFavoriteStable = useCallback(() => {
    latestActionsRef.current.handleBatchFavorite();
  }, []);

  const handleToggleDetailsStable = useCallback(() => {
    const {
      detailsOpen: isOpen,
      focusedEntryPath: focusedPath,
      displayedEntries: list,
      selectedEntries: sel,
    } = latestActionsRef.current;
    if (!isOpen && !focusedPath && list.length > 0) {
      setFocusedEntryPath(sel[0]?.path ?? list[0].path);
    }
    setDetailsOpen((o) => !o);
  }, []);

  const handleFocusEntryStable = useCallback(
    (entry: LocalEntry, openPanel?: boolean) => {
      setFocusedEntryPath(entry.path);
      if (openPanel) setDetailsOpen(true);
    },
    []
  );

  const handleNavigatePathStable = useCallback(
    (path: string) => {
      void loadDirectoryContents(path);
    },
    [loadDirectoryContents]
  );

  const handleOpenEntryStable = useCallback(
    (entry: LocalEntry) => {
      void handleOpenEntry(entry);
    },
    [handleOpenEntry]
  );

  const handleRenameEntryRequest = useCallback((entry: LocalEntry) => {
    setRenamingEntry(entry);
  }, []);

  const handleDeleteEntryRequest = useCallback((entry: LocalEntry) => {
    setDeletingEntry(entry);
  }, []);

  const handleDownloadEntryStable = useCallback((entry: LocalEntry) => {
    void latestActionsRef.current.handleDownloadEntry(entry);
  }, []);

  const handleEncryptOrDecryptStable = useCallback((entry: LocalEntry) => {
    setVaultModalState({
      entry,
      mode: entry.extension.toLowerCase() === 'ldenc' ? 'decrypt' : 'encrypt',
    });
  }, []);

  const handleChangeViewModeStable = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    latestActionsRef.current.persistPrefs({ viewMode: mode });
  }, []);

  const handleChangeDensityStable = useCallback((next: ListDensity) => {
    setDensity(next);
    latestActionsRef.current.persistPrefs({ density: next });
  }, []);

  const handleToggleSidebarCollapse = useCallback(() => {
    const next = !latestActionsRef.current.sidebarCollapsed;
    setSidebarCollapsed(next);
    latestActionsRef.current.persistPrefs({ sidebarCollapsed: next });
  }, []);

  const handleChangeSortFieldStable = useCallback((field: SortField) => {
    setSortField(field);
    latestActionsRef.current.persistPrefs({ sortField: field });
  }, []);

  const handleToggleSortDirectionStable = useCallback(() => {
    const next: SortDirection =
      latestActionsRef.current.sortDirection === 'asc' ? 'desc' : 'asc';
    setSortDirection(next);
    latestActionsRef.current.persistPrefs({ sortDirection: next });
  }, []);

  const handleColumnSortStable = useCallback((field: SortField) => {
    if (latestActionsRef.current.sortField === field) {
      const nextDir: SortDirection =
        latestActionsRef.current.sortDirection === 'asc' ? 'desc' : 'asc';
      setSortDirection(nextDir);
      latestActionsRef.current.persistPrefs({ sortDirection: nextDir });
    } else {
      setSortField(field);
      setSortDirection('asc');
      latestActionsRef.current.persistPrefs({
        sortField: field,
        sortDirection: 'asc',
      });
    }
  }, []);

  const handleRefreshStable = useCallback(() => {
    void loadDirectoryContents(currentPathRef.current);
    if (rootHandleRef.current) {
      void refreshRecursiveIndex(rootHandleRef.current);
      void refreshTrashItems(rootHandleRef.current);
    }
  }, [loadDirectoryContents, refreshRecursiveIndex, refreshTrashItems]);

  const handleConnectFolderStable = useCallback(() => {
    void latestActionsRef.current.handleConnectLocalFolder();
  }, []);

  const handleSelectWorkspaceStable = useCallback((ws: WorkspaceRecord) => {
    void latestActionsRef.current.handleSelectWorkspace(ws);
  }, []);

  const handleFallbackFolderStable = useCallback(() => {
    fallbackDirInputRef.current?.click();
  }, []);

  const handleFallbackFilesStable = useCallback(() => {
    fallbackFilesInputRef.current?.click();
  }, []);

  const handleReauthorizeStable = useCallback(() => {
    void latestActionsRef.current.handleReauthorize();
  }, []);

  const handleClearSearchAndFilterStable = useCallback(() => {
    setSearchQuery('');
    setActiveFilter('all');
    setActiveTagId(null);
    setAdvancedFilters(DEFAULT_ADVANCED_FILTERS);
    setActiveSmartFolderId(null);
    setActiveSection('drive');
  }, []);

  const handleOpenEntryHistoryStable = useCallback((entry: LocalEntry) => {
    setOpenHistoryOnMount(true);
    setOpenEntry(entry);
  }, []);

  const handleOpenBatchImageModalStable = useCallback(() => {
    if (selectedImageEntries.length > 0) {
      setBatchImageEntries(selectedImageEntries);
    }
  }, [selectedImageEntries]);

  const clipboardInfo = useMemo(
    () =>
      clipboard && clipboard.entries.length > 0
        ? { count: clipboard.entries.length, mode: clipboard.mode }
        : null,
    [clipboard]
  );

  const handleRequestNewFolderStable = useCallback(() => {
    setActiveSection('drive');
    setCreatingFolder(true);
  }, []);

  const handleRequestNewProjectStable = useCallback(() => {
    setActiveSection('drive');
    setCreatingProject(true);
  }, []);

  const handleRequestNewFileStable = useCallback(
    (type: NewFileType, template: FileTemplateKind = 'blank') => {
      setActiveSection('drive');
      setCreatingFileTemplate(template);
      setCreatingFileType(type);
    },
    []
  );

  const handleRequestUploadFilesStable = useCallback(() => {
    uploadFilesInputRef.current?.click();
  }, []);

  const handleRequestUploadFolderStable = useCallback(() => {
    uploadFolderInputRef.current?.click();
  }, []);

  const handleDuplicateEntryStable = useCallback(
    (entry: LocalEntry) => {
      void handleDuplicateEntry(entry);
    },
    [handleDuplicateEntry]
  );

  const handlePasteClipboardStable = useCallback(() => {
    void handlePasteClipboard();
  }, [handlePasteClipboard]);

  const handleMoveSingleEntryStable = useCallback((entry: LocalEntry) => {
    setSingleMoveEntry(entry);
  }, []);

  const handleZipEntryStable = useCallback(
    (entry: LocalEntry) => {
      void handleZipSingleEntry(entry);
    },
    [handleZipSingleEntry]
  );

  const handleOpenStorageAnalyzerStable = useCallback(() => {
    setStorageAnalyzerOpen(true);
  }, []);

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Hidden fallback file inputs */}
      <input
        ref={fallbackDirInputRef}
        type="file"
        multiple
        webkitdirectory=""
        onChange={handleFallbackInputChange}
        className="hidden"
      />
      <input
        ref={fallbackFilesInputRef}
        type="file"
        multiple
        onChange={handleFallbackInputChange}
        className="hidden"
      />
      {/* Hidden upload inputs for active directory (Carregar arquivo / Carregar pasta) */}
      <input
        ref={uploadFilesInputRef}
        type="file"
        multiple
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (files.length > 0) {
            void handleImportExternalFiles(files);
          }
        }}
        className="hidden"
      />
      <input
        ref={uploadFolderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (files.length > 0) {
            void handleImportExternalFolder(files);
          }
        }}
        className="hidden"
      />

      {/* Left Sidebar */}
      <Sidebar
        rootName={rootName}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        activeSection={activeSection}
        activeFilter={activeFilter}
        activeTagId={activeTagId}
        tags={customTags}
        tagCounts={tagCounts}
        permissionMode={permissionMode}
        categoryCounts={categoryCounts}
        indexedEntries={indexedEntries}
        indexing={indexingTree}
        recentCount={recents.filter((r) => indexedByPath.has(r.path)).length}
        favoritesCount={favorites.filter((p) => indexedByPath.has(p)).length}
        trashCount={trashItems.length}
        isOpenMobile={mobileMenuOpen}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleSidebarCollapse}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectWorkspace={handleSelectWorkspaceStable}
        onRemoveWorkspace={(id) => void handleRemoveWorkspace(id)}
        onSelectSection={(sec) => {
          setActiveSection(sec);
          setActiveSmartFolderId(null);
          setSelectedPaths(new Set());
          if (sec === 'drive') {
            setActiveFilter('all');
            setAdvancedFilters(DEFAULT_ADVANCED_FILTERS);
          }
        }}
        onSelectFilter={(filter) => {
          setActiveFilter(filter);
          setActiveSmartFolderId(null);
          setSelectedPaths(new Set());
          if (activeSection !== 'drive') {
            setActiveSection('drive');
          }
        }}
        onSelectTag={(tagId) => {
          setActiveTagId(tagId);
          setActiveSmartFolderId(null);
          setSelectedPaths(new Set());
          if (tagId && activeSection !== 'drive') {
            setActiveSection('drive');
          }
        }}
        smartFolders={smartFolders}
        activeSmartFolderId={activeSmartFolderId}
        onSelectSmartFolder={handleSelectSmartFolder}
        onDeleteSmartFolder={handleDeleteSmartFolder}
        onOpenStorageAnalyzer={() => setStorageAnalyzerOpen(true)}
        onConnectFolder={() => void handleConnectLocalFolder()}
        onFallbackFolder={() => fallbackDirInputRef.current?.click()}
        onReauthorize={() => void handleReauthorize()}
      />

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <TopBar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchMode={searchMode}
          onSearchModeChange={setSearchMode}
          contentIndexing={contentIndexing}
          indexedContentCount={indexedContentCount}
          searchInputRef={searchInputRef}
          theme={theme}
          onToggleTheme={() => {
            const next = theme === 'dark' ? 'light' : 'dark';
            setTheme(next);
            persistPrefs({ theme: next });
          }}
          canCreateInActiveDir={permissionMode === 'granted'}
          onRequestNewFolder={() => {
            setActiveSection('drive');
            setCreatingFolder(true);
          }}
          onRequestNewFile={(type) => {
            setActiveSection('drive');
            setCreatingFileType(type);
          }}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
          <FileExplorer
            rootName={rootName}
            currentPath={currentPath}
            entries={displayedEntries}
            loading={loadingDir}
            indexing={indexingTree}
            activeSection={activeSection}
            activeFilter={activeFilter}
            activeTag={activeTagObj}
            tags={customTags}
            annotationsMap={annotationsMap}
            searchQuery={searchQuery}
            searchMode={searchMode}
            contentHitMap={contentHitMap}
            permissionMode={permissionMode}
            fsApiSupported={fsApiSupported}
            viewMode={viewMode}
            density={density}
            sortField={sortField}
            sortDirection={sortDirection}
            workspaces={workspaces}
            favorites={favoritesSet}
            selectedPaths={selectedPaths}
            focusedEntryPath={focusedEntryPath}
            detailsOpen={detailsOpen}
            exportingZip={exportingZip}
            canCompareSelected={Boolean(comparablePair)}
            onToggleSelectEntry={handleToggleSelectEntry}
            onToggleSelectAll={handleToggleSelectAll}
            onClearSelection={handleClearSelection}
            onBatchDownloadZip={handleBatchDownloadZipStable}
            onBatchMoveCopy={handleOpenBatchMove}
            onBatchRename={handleOpenBatchRename}
            onCompareSelected={handleCompareSelectedStable}
            onBatchFavorite={handleBatchFavoriteStable}
            onBatchDelete={handleOpenBatchDelete}
            onToggleDetails={handleToggleDetailsStable}
            onFocusEntry={handleFocusEntryStable}
            onNavigatePath={handleNavigatePathStable}
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            canGoUp={canGoUp}
            onGoBack={() => void handleGoBack()}
            onGoForward={() => void handleGoForward()}
            onGoUp={handleGoUp}
            onOpenEntry={handleOpenEntryStable}
            onToggleFavorite={handleToggleFavorite}
            onRenameEntry={handleRenameEntryRequest}
            onDeleteEntry={handleDeleteEntryRequest}
            onDownloadEntry={handleDownloadEntryStable}
            onEncryptOrDecryptEntry={handleEncryptOrDecryptStable}
            onMoveOrCopyEntries={handleMoveOrCopyEntries}
            onImportExternalFiles={handleImportExternalFiles}
            transferringPath={transferringPath}
            onChangeViewMode={handleChangeViewModeStable}
            onChangeDensity={handleChangeDensityStable}
            onChangeSortField={handleChangeSortFieldStable}
            onToggleSortDirection={handleToggleSortDirectionStable}
            onColumnSort={handleColumnSortStable}
            onRefresh={handleRefreshStable}
            onConnectFolder={handleConnectFolderStable}
            onSelectWorkspace={handleSelectWorkspaceStable}
            onFallbackFolder={handleFallbackFolderStable}
            onFallbackFiles={handleFallbackFilesStable}
            onReauthorize={handleReauthorizeStable}
            onClearSearchAndFilter={handleClearSearchAndFilterStable}
            clipboardInfo={clipboardInfo}
            onRequestNewFolder={handleRequestNewFolderStable}
            onRequestNewProject={handleRequestNewProjectStable}
            onRequestNewFile={handleRequestNewFileStable}
            onRequestUploadFiles={handleRequestUploadFilesStable}
            onRequestUploadFolder={handleRequestUploadFolderStable}
            onDuplicateEntry={handleDuplicateEntryStable}
            onCopyOrCutEntry={handleCopyOrCutEntry}
            onPasteClipboard={handlePasteClipboardStable}
            onMoveSingleEntry={handleMoveSingleEntryStable}
            onZipEntry={handleZipEntryStable}
            onOpenStorageAnalyzer={handleOpenStorageAnalyzerStable}
            onMarqueeSelectPaths={handleMarqueeSelectPaths}
            trashItems={trashItems}
            onRestoreTrashItem={(item) => void handleRestoreTrashItem(item)}
            onPermanentDeleteTrashItem={(item) => void handlePermanentDeleteTrashItem(item)}
            onEmptyTrash={() => void handleEmptyTrash()}
            tabs={rootName ? tabs : []}
            activeTabId={activeTabId}
            onSelectTab={handleSelectTab}
            onAddTab={handleAddTab}
            onCloseTab={handleCloseTab}
            splitViewOpen={splitViewOpen}
            onToggleSplitView={() => {
              setSplitViewOpen((prev) => {
                const next = !prev;
                if (next) {
                  setSplitPanePath(currentPath);
                  setDetailsOpen(false);
                }
                return next;
              });
            }}
            navHistory={navHistoryState}
            navHistoryIdx={navHistoryIdxState}
            onJumpToHistory={(idx) => void handleJumpToHistory(idx)}
            availableDirectoryPaths={allFolderPaths}
            advancedFilters={advancedFilters}
            onChangeAdvancedFilters={(next) => {
              setAdvancedFilters(next);
              setActiveSmartFolderId(null);
            }}
            onSaveSmartFolder={handleSaveSmartFolder}
            serverCaps={serverCaps}
            canMergePdfs={selectedPdfEntries.length >= 2}
            canBatchProcessImages={selectedImageEntries.length >= 1}
            onBatchMergePdfs={() => void handleBatchMergePdfs()}
            onOpenBatchImageModal={handleOpenBatchImageModalStable}
            onConvertEntry={(entry, targetExt) =>
              void handleConvertEntry(entry, targetExt)
            }
            onOptimizeEntry={(entry) => void handleOptimizeEntry(entry)}
            onExtractZipEntry={(entry) => void handleExtractZipEntry(entry)}
            onOpenEntryHistory={handleOpenEntryHistoryStable}
          />

          {/* Secondary Split View Folder Pane */}
          {splitViewOpen && rootName && (
            <SplitPaneExplorer
              rootName={rootName}
              rootHandle={rootHandle}
              fallbackTree={fallbackTree}
              permissionMode={permissionMode}
              panePath={splitPanePath}
              mainPath={currentPath}
              refreshSignal={splitRefreshSignal}
              onChangePanePath={setSplitPanePath}
              onOpenEntry={(entry) => void handleOpenEntry(entry)}
              onTransferEntries={handleMoveOrCopyEntries}
              onClose={() => setSplitViewOpen(false)}
            />
          )}

          {/* Right Quick Preview, Tags, Notes & Metadata Details Panel */}
          {detailsOpen && focusedEntry && (
            <DetailsPanel
              entry={focusedEntry}
              workspaceKey={workspaceKey}
              isFavorite={favoritesSet.has(focusedEntry.path)}
              canMutate={permissionMode === 'granted'}
              availableTags={customTags}
              entryMeta={annotationsMap[focusedEntry.path]}
              activityEvents={activityMap[focusedEntry.path] ?? []}
              onClearActivity={handleClearFileActivity}
              onOpenVersionHistory={(entry) => {
                setOpenHistoryOnMount(true);
                void handleOpenEntry(entry);
              }}
              onClose={() => setDetailsOpen(false)}
              onOpenEditor={(entry) => void handleOpenEntry(entry)}
              onToggleFavorite={handleToggleFavorite}
              onDownload={(entry) => void handleDownloadEntry(entry)}
              onRename={(entry) => setRenamingEntry(entry)}
              onDelete={(entry) => setDeletingEntry(entry)}
              onToggleTag={handleToggleTagOnEntry}
              onCreateTag={handleCreateCustomTag}
              onUpdateNote={handleUpdateNoteOnEntry}
              onEncryptOrDecrypt={(entry) =>
                setVaultModalState({
                  entry,
                  mode:
                    entry.extension.toLowerCase() === 'ldenc'
                      ? 'decrypt'
                      : 'encrypt',
                })
              }
            />
          )}
        </div>
      </div>

      {/* Integrated Document/Media Editor Modal */}
      {openEntry && (
        <EditorModal
          entry={openEntry}
          siblings={displayedEntries.filter((e) => e.kind === 'file')}
          initialShowHistory={openHistoryOnMount}
          onNavigateEntry={(next) => {
            setOpenHistoryOnMount(false);
            void handleOpenEntry(next);
          }}
          workspaceKey={workspaceKey}
          permissionMode={permissionMode}
          onClose={() => {
            setOpenHistoryOnMount(false);
            setOpenEntry(null);
          }}
          onSaved={handleFileSaved}
          onSaveCompanionFile={(name, data, mime) =>
            handleSaveCompanionFile(name, data, mime, openEntry.parentPath)
          }
          onExtractZipFiles={(archiveName, items) =>
            handleExtractZipFiles(archiveName, items, openEntry.parentPath)
          }
          onNotify={addToast}
        />
      )}

      {/* Batch Image Convert / Resize Modal */}
      {batchImageEntries.length > 0 && (
        <BatchImageModal
          entries={batchImageEntries}
          onClose={() => setBatchImageEntries([])}
          onRun={handleBatchImageProcess}
        />
      )}

      {/* Command Palette Modal (Ctrl+K) */}
      {commandPaletteOpen && (
        <CommandPaletteModal
          entries={indexedEntries.length > 0 ? indexedEntries : currentEntries}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          canMutate={permissionMode === 'granted'}
          theme={theme}
          viewMode={viewMode}
          onClose={() => setCommandPaletteOpen(false)}
          onOpenEntry={(entry) => void handleOpenEntry(entry)}
          onSelectWorkspace={(ws) => void handleSelectWorkspace(ws)}
          onConnectFolder={() => void handleConnectLocalFolder()}
          onCreateFolder={() => {
            setActiveSection('drive');
            setCreatingFolder(true);
          }}
          onCreateFile={(type) => {
            setActiveSection('drive');
            setCreatingFileType(type);
          }}
          onOpenStorageAnalyzer={() => setStorageAnalyzerOpen(true)}
          onToggleTheme={() => {
            const next = theme === 'dark' ? 'light' : 'dark';
            setTheme(next);
            persistPrefs({ theme: next });
          }}
          onToggleViewMode={() => {
            const next = viewMode === 'list' ? 'grid' : 'list';
            setViewMode(next);
            persistPrefs({ viewMode: next });
          }}
          onToggleDetails={() => setDetailsOpen((o) => !o)}
        />
      )}

      {/* Batch Rename Modal */}
      {batchRenameOpen && selectedEntries.length >= 2 && (
        <BatchRenameModal
          entries={selectedEntries}
          onConfirm={handleBatchRename}
          onCancel={() => setBatchRenameOpen(false)}
        />
      )}

      {/* Storage Analyzer & Duplicate Detector Modal */}
      {storageAnalyzerOpen && (
        <Suspense fallback={null}>
          <StorageAnalyzerModal
            entries={indexedEntries.length > 0 ? indexedEntries : currentEntries}
            workspaceKey={workspaceKey}
            canMutate={permissionMode === 'granted'}
            onClose={() => {
              setStorageAnalyzerOpen(false);
              if (analyzerDirtyRef.current) {
                analyzerDirtyRef.current = false;
                void loadDirectoryContents(currentPathRef.current);
                if (rootHandleRef.current) {
                  void refreshRecursiveIndex(rootHandleRef.current);
                }
              }
            }}
            onOpenEntry={(entry) => {
              setStorageAnalyzerOpen(false);
              if (analyzerDirtyRef.current) {
                analyzerDirtyRef.current = false;
                void loadDirectoryContents(currentPathRef.current);
                if (rootHandleRef.current) {
                  void refreshRecursiveIndex(rootHandleRef.current);
                }
              }
              void handleOpenEntry(entry);
            }}
            onDeleteEntries={handleDeleteArbitraryEntries}
          />
        </Suspense>
      )}

      {/* AES-256-GCM Local Vault Encrypt / Decrypt Modal */}
      {vaultModalState && (
        <VaultCryptoModal
          entry={vaultModalState.entry}
          mode={vaultModalState.mode}
          canWriteDirect={permissionMode === 'granted'}
          onSaveOutput={async (fileName, data, mimeType, parentPath) => {
            await handleSaveCompanionFile(fileName, data, mimeType, parentPath);
            recordFileActivity(
              vaultModalState.entry.path,
              vaultModalState.mode === 'encrypt' ? 'encrypted' : 'decrypted',
              `Saída: ${fileName}`
            );
            setVaultModalState(null);
          }}
          onCancel={() => setVaultModalState(null)}
        />
      )}

      {/* Side-by-Side 2-File Diff Compare Modal */}
      {compareEntries && (
        <Suspense fallback={null}>
          <FileCompareModal
            leftEntry={compareEntries[0]}
            rightEntry={compareEntries[1]}
            onClose={() => setCompareEntries(null)}
          />
        </Suspense>
      )}

      {/* Create New Folder Dialog */}
      {creatingFolder && (
        <NamePromptDialog
          title="Nova pasta no HD local"
          description={`Será criada dentro de "${currentPath || rootName}".`}
          placeholder="Nome da pasta"
          confirmLabel="Criar pasta"
          onConfirm={handleCreateFolder}
          onCancel={() => setCreatingFolder(false)}
        />
      )}

      {/* Create New Project Dialog */}
      {creatingProject && (
        <NamePromptDialog
          title="Novo projeto estruturado no HD"
          description={`Cria pasta com README.md, Documentos (Word), Planilhas (Excel) e Midia dentro de "${currentPath || rootName}".`}
          placeholder="Ex.: Projeto_2025"
          confirmLabel="Criar projeto"
          onConfirm={handleCreateProject}
          onCancel={() => setCreatingProject(false)}
        />
      )}

      {/* Create New File Dialog */}
      {creatingFileType && (
        <NamePromptDialog
          title={
            creatingFileTemplate === 'report'
              ? 'Novo Relatório Word'
              : creatingFileTemplate === 'meeting'
                ? 'Nova Ata de Reunião Word'
                : creatingFileTemplate === 'budget'
                  ? 'Nova Planilha de Controle Financeiro'
                  : NEW_FILE_LABELS[creatingFileType].title
          }
          description={`Será criado diretamente em "${currentPath || rootName}" e aberto para edição.`}
          placeholder={
            creatingFileTemplate === 'meeting'
              ? 'Ata_Reuniao'
              : creatingFileTemplate === 'budget'
                ? 'Controle_Financeiro'
                : NEW_FILE_LABELS[creatingFileType].placeholder
          }
          suffix={`.${creatingFileType}`}
          confirmLabel="Criar arquivo"
          onConfirm={handleCreateFile}
          onCancel={() => {
            setCreatingFileType(null);
            setCreatingFileTemplate('blank');
          }}
        />
      )}

      {/* Rename Dialog */}
      {renamingEntry && (
        <NamePromptDialog
          title={`Renomear ${renamingEntry.kind === 'directory' ? 'pasta' : 'arquivo'}`}
          description="Informe o novo nome para o item no seu HD local."
          placeholder="Novo nome"
          initialValue={renamingEntry.name}
          confirmLabel="Renomear"
          onConfirm={handleRenameEntry}
          onCancel={() => setRenamingEntry(null)}
        />
      )}

      {/* Confirm Single Delete Dialog */}
      {deletingEntry && (
        <ConfirmDeleteDialog
          entryName={deletingEntry.name}
          isFolder={deletingEntry.kind === 'directory'}
          canMoveToTrash={Boolean(rootHandle && permissionMode === 'granted')}
          onConfirm={(mode) => void handleDeleteEntry(mode)}
          onCancel={() => setDeletingEntry(null)}
        />
      )}

      {/* Confirm Batch Delete Dialog */}
      {batchDeleteOpen && selectedEntries.length > 0 && (
        <ConfirmBatchDeleteDialog
          count={selectedEntries.length}
          canMoveToTrash={Boolean(rootHandle && permissionMode === 'granted')}
          onConfirm={(mode) => void handleBatchDelete(mode)}
          onCancel={() => setBatchDeleteOpen(false)}
        />
      )}

      {/* Batch Move / Copy Folder Picker Dialog */}
      {batchMoveOpen && selectedEntries.length > 0 && rootName && (
        <FolderPickerDialog
          rootName={rootName}
          folderPaths={allFolderPaths}
          selectedCount={selectedEntries.length}
          onConfirm={async (targetDirPath, operation) => {
            setBatchMoveOpen(false);
            await handleMoveOrCopyEntries(
              selectedEntries,
              targetDirPath,
              operation
            );
          }}
          onCancel={() => setBatchMoveOpen(false)}
        />
      )}

      {/* Single Item Move / Copy Folder Picker Dialog (from Right-Click Menu) */}
      {singleMoveEntry && rootName && (
        <FolderPickerDialog
          rootName={rootName}
          folderPaths={allFolderPaths}
          selectedCount={1}
          onConfirm={async (targetDirPath, operation) => {
            const target = singleMoveEntry;
            setSingleMoveEntry(null);
            await handleMoveOrCopyEntries([target], targetDirPath, operation);
          }}
          onCancel={() => setSingleMoveEntry(null)}
        />
      )}

      {/* Floating Undo Banner */}
      {undoOp && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white border border-slate-700 shadow-2xl text-xs">
          <span className="max-w-xs truncate">{undoOp.label}</span>
          <button
            type="button"
            disabled={undoBusy}
            onClick={() => void handleExecuteUndo()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>{undoBusy ? 'Desfazendo...' : 'Desfazer'}</span>
          </button>
          <button
            type="button"
            onClick={() => setUndoOp(null)}
            className="text-slate-400 hover:text-white px-1"
            aria-label="Dispensar desfazer"
          >
            ×
          </button>
        </div>
      )}

      {/* Floating Background Task Center */}
      <TaskCenter
        tasks={tasks}
        onCancelTask={handleCancelTask}
        onDismissTask={handleDismissTask}
        onClearFinished={handleClearFinishedTasks}
      />

      {/* Offline PWA Status Indicator */}
      <OfflineIndicator />

      {/* Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
