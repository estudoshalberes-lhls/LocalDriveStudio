import { getDesktopSettingsApi, getUpdateApi, isDesktopApp, nativeExtractArchiveToFolder, nativeFolderMetadata, copyWithNativeFs, moveFolderWithNativeFs, openInSystem, setMediaRoot, pullSharedProgress, pushSharedProgress } from './services/desktopBridge';
import { requestOpenCard, useOrganizerReminders } from './services/organizerBackground';
import { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SelectionDetailsPanel } from './components/SelectionDetailsPanel';
import { ErrorBoundary, SafeSuspense } from './components/ErrorBoundary';
import {
  CalendarDays,
  Cloud,
  Columns2,
  Edit3,
  FileStack,
  FolderPlus,
  FolderSync,
  FolderTree,
  Image as ImageIcon,
  Images,
  Keyboard,
  LayoutDashboard,
  Map as MapIcon,
  Music2,
  Network,
  PanelLeft,
  Clapperboard,
  PenTool,
  Replace,
  ScanSearch,
  ScanText,
  ShieldCheck,
  ShieldOff,
  StickyNote,
  Smartphone,
  RefreshCw,
  Download,
  Loader2,
  Undo2,
  X,
} from 'lucide-react';
import type { ToolsHubItem } from './components/ToolsHubModal';
import { FileTypeIcon } from './components/FileTypeIcon';
import { BrandMark } from './components/BrandMark';
import { MobileBottomNav } from './components/MobileBottomNav';
import { lazyNamed, PanelLoadingFallback } from './utils/lazyComponent';
import { preloadEditorsWhenIdle } from './utils/preloadEditors';
import type { BatchImageOptions } from './components/BatchImageModal';
import {
  loadCustomShortcuts,
  matchesShortcutCombo,
  saveCustomShortcuts,
  type AppShortcutId,
  type ShortcutMap,
} from './utils/appShortcuts';
import {
  advanceTypeAheadBuffer,
  findTypeAheadMatch,
} from './utils/typeAhead';
import {
  FileConflictModal,
  type ConflictResolutionAction,
  type FileConflictPrompt,
} from './components/FileConflictModal';
import {
  ConfirmBatchDeleteDialog,
  ConfirmDeleteDialog,
  CreateFoldersDialog,
  FolderPickerDialog,
  NamePromptDialog,
  PasswordPromptDialog,
  type FolderPickerExternalTarget,
} from './components/Dialogs';
import {
  FolderLockModal,
  type FolderLockModalMode,
} from './components/FolderLockModal';
import { FileExplorer } from './components/FileExplorer';
import { OfflineIndicator } from './components/PWAControls';
import {
  FloatingMediaPip,
  MusicDock,
  usePersistentMusicPlayer,
  type VideoPipState,
} from './components/PersistentMediaPlayer';
import { Sidebar } from './components/Sidebar';
import {
  GoogleDriveUploadModal,
  type DriveBackgroundUploadJob,
} from './components/GoogleDriveUploadModal';
import { GoogleDriveSessionExpiryModal } from './components/GoogleDriveSessionExpiryModal';
import { TaskCenter } from './components/TaskCenter';
import { ToastContainer } from './components/ToastContainer';
import {
  DriveApiError,
  DriveAuthError,
  createDriveFolder,
  moveDriveFile,
  renameDriveFile,
  trashDriveFile,
  updateDriveFileContent,
  uploadDriveFile,
  uploadDriveFileWithPath,
  type DriveFile,
} from './services/googleDriveApi';
import { GoogleDriveFolderPickerModal } from './components/GoogleDriveFolderPickerModal';
import {
  collectUploadItemsFromExternalDrop,
  collectUploadItemsFromLocalEntries,
  downloadDriveFilesToLocalDirectory,
  isDriveLocalEntryPath,
  listDriveFolderMediaScope,
  materializeDriveFileAsLocalEntry,
  type DriveMediaSubfolder,
} from './services/googleDriveBridge';
import {
  GoogleDriveSessionProvider,
  useGoogleDriveSession,
  type DriveOriginRecord,
} from './services/googleDriveSession';
import { TopBar } from './components/TopBar';
import { ContentSearchController } from './services/contentSearch';
import { setVideoWatched } from './services/videoWatched';
import { nativePlayerAvailable, nativePlayerEnabled, onNativePlayerProgress, playInNativePlayer } from './services/nativePlayer';
import { playbackUpdate } from './utils/playbackProgress';
import { useWatchedVideos } from './hooks/useWatchedVideos';
import { buildVideoItem, parseEpisodeInfo, seriesEpisodesFor } from './utils/videoLibrary';
import {
  createStudyNoteMarkdownBlob,
  deleteStudyNoteFromDisk,
  loadStudyNotesFromDisk,
  loadStudyNotesFromFallbackTree,
  saveStudyNoteToDisk,
  STUDY_NOTES_DIR_NAME,
} from './services/studyNotesFs';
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
  entryExistsInDirectory,
  estimateEntryBytes,
  getCachedDirectoryEntries,
  importExternalFilesToDirectory,
  importExternalFolderToDirectory,
  indexDirectoryRecursive,
  invalidateDirectoryCache,
  isFileSystemAccessSupported,
  listDirectoryEntries,
  setNativeFileCopier,
  setNativeDirectoryMover,
  listTrashEntries,
  moveEntryToTrash,
  moveOrCopyEntryBetweenRoots,
  moveOrCopyEntryToDirectory,
  listNewFiles,
  patchIndexedEntriesForDirectory,
  permanentlyDeleteTrashEntry,
  pickLocalDirectory,
  prefetchDirectoryEntries,
  readEntryAsText,
  readEntryFile,
  renameEntryInDirectory,
  requestHandlePermission,
  resolveDirectoryByPath,
  resolveFileByPath,
  restoreTrashEntry,
  setCachedDirectoryEntries,
  writeEntryToDisk,
  writeNewBinaryFileInDirectory,
  type FileTemplateKind,
  type FileTransferProgress,
} from './services/fileSystem';
import {
  doesEventTouchDirectory,
  isMatchingWorkspace,
  isPathAffectedByDeletes,
  publishFsSyncEvent,
  remapPathForMoves,
  remapPathForRenames,
  subscribeFsSync,
  type DeletedSyncItem,
  type RenamedSyncItem,
} from './services/fsSyncBus';
import {
  startOsDirectoryWatcher,
  type OsDirectoryWatcherController,
  type OsExternalChangeItem,
  type OsWatcherMode,
} from './services/osFileWatcher';
import {
  buildImagesToPdf,
  tryLocalConvert,
} from './services/localConverter';
import {
  fetchServerCapabilities,
  optimizeFileOnServer,
  recoverExternalTempFile,
  runServerConvertJob,
} from './services/serverApi';
import {
  captureExternalDropPayload,
  resolveExternalDropPayload,
  waitForHeldDrops,
  type HeldEmptyDrop,
  type CapturedExternalDrop,
} from './utils/externalDrop';
import {
  DEFAULT_TAGS,
  deduplicateSavedWorkspaces,
  loadActiveSessionState,
  loadActiveWorkspaceId,
  loadCustomTags,
  loadFallbackStudyNotes,
  loadFavorites,
  loadFolderLocks,
  loadMediaResumeMap,
  loadOperationHistory,
  loadPinnedFolders,
  loadPreferences,
  loadQuickAccessFolders,
  loadRecents,
  loadRootDirectoryHandle,
  loadSavedSessionProfiles,
  loadSmartFolders,
  loadWorkspaceActivity,
  loadWorkspaceAnnotations,
  loadWorkspaceIndexCache,
  loadWorkspaces,
  removeWorkspace,
  resolveWorkspaceOverlap,
  saveActiveSessionState,
  saveActiveWorkspaceId,
  saveCustomTags,
  saveFallbackStudyNotes,
  saveFavorites,
  saveFileSnapshot,
  saveFolderLocks,
  saveMediaResumePosition,
  saveOperationHistory,
  savePinnedFolders,
  savePreferences,
  saveQuickAccessFolders,
  saveRecents,
  saveRootDirectoryHandle,
  saveSavedSessionProfiles,
  saveSmartFolders,
  saveWorkspaceActivity,
  saveWorkspaceAnnotations,
  saveWorkspaceIndexCache,
  upsertWorkspace,
} from './services/storage';
import { useClickRipple } from './hooks/useClickRipple';
import { useTabKeyboardShortcuts } from './hooks/useTabKeyboardShortcuts';
import { normalizeThemeMode, useThemeClasses } from './hooks/useThemeClasses';
import { useToasts } from './hooks/useToasts';
import {
  applyAppearancePrefs,
  loadAppearancePrefs,
  saveAppearancePrefs,
  type AppearancePrefs,
} from './utils/appearancePrefs';
import { formatOrganizeModesLabel } from './services/folderOrganizer';
import {
  createFolderLockRecord,
  findActiveProtectedAncestor,
  findBlockingLockedAncestor,
  normalizeFolderPath,
  readDiskFolderLockMarkerFromHandle,
  remapFolderLocksOnRename,
  removeDiskFolderLockMarker,
  removeFolderLocksUnderPath,
  verifyFolderPassword,
  writeDiskFolderLockMarker,
  type FolderLockMap,
} from './services/folderLock';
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
  MediaResumeRecord,
  NavLocation,
  NewFileType,
  OperationHistoryItem,
  PermissionMode,
  PersistedTabRecord,
  PinnedFolderShortcut,
  QuickAccessFolder,
  RecentFileMeta,
  SavedSessionProfile,
  SearchMode,
  ServerCapabilities,
  SidebarSection,
  SmartFolder,
  SortDirection,
  SortField,
  StudyNote,
  ThemeMode,
  ToastItem,
  TrashItemMeta,
  UiProfileMode,
  UndoOperation,
  ViewMode,
  WorkspaceRecord,
  WorkspaceSessionState,
  OrganizeHistoryMove,
  OrganizeHistoryRecord,
} from './types/files';
import type { BatchMacroConfig } from './components/BatchMacroModal';
import type {
  OrganizeExecutionOptions,
  OrganizeFolderPlanGroup,
} from './components/FolderOrganizerModal';
import type { SyncDiffEntry } from './components/FolderSyncModal';
import { buildSearchRegex } from './utils/searchRegex';
import { tabsAfterLeavingViewer, tabsAfterStepping, upsertEditorTab } from './utils/editorTabs';
import { deduplicateFolderTabs, findFolderTab, normalizeTabPath } from './utils/folderTabs';
import { isDossierCompatibleEntry } from './utils/dossier';
import {
  collectFolderPaths,
  computeCategoryCounts,
  computeDisplayedEntries,
  hasActiveAdvancedFilters,
  defaultSortDirection
} from './utils/entryFilters';
import { AppSplashIntro } from './components/AppSplashIntro';
import { FileShelfDrawer } from './components/FileShelfDrawer';
import {
  appendOrganizeHistory,
  markOrganizeHistoryReverted,
} from './services/organizeHistory';
import {
  createTransferProgressTracker,
  DirectoryNameReservation,
  runAdaptiveTransferPool,
  setOneFileAtATime,
  TransferPauseController,
} from './services/transferEngine';
import {
  countMediaEntriesByFolder,
  filterEntriesByPinnedFolder,
  loadDedicatedMediaDirHandle,
  loadLinkedDriveMediaFolder,
  loadPinnedMediaFolder,
  saveDedicatedMediaDirHandle,
  saveLinkedDriveMediaFolder,
  savePinnedMediaFolder,
  type LinkedDriveMediaFolder,
} from './services/mediaFolderPrefs';
import {
  buildWatchedRuleGroups,
  pickWatchedCandidates,
  loadWatchedFolderRules,
  saveWatchedFolderRules,
  type WatchedFolderRule,
} from './services/watchedFolders';
import { entriesInSubtree } from './services/universalDuplicates';
import {
  buildSmartFolderDraftFromQuery,
  parseSmartSearchQuery,
} from './utils/smartSearchParser';
import {
  classifyFile,
  formatBytes,
  getExtension,
  guessMimeType,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from './utils/fileHelpers';
import { compareNames } from './utils/compareNames';
import { favoriteFolders, toggleFavoritePath } from './utils/favoriteFolders';

const lazyFallback = <PanelLoadingFallback />;
const EditorModal = lazyNamed(() => import('./components/editors/EditorModal'), 'EditorModal');
const QuickLookModal = lazyNamed(() => import('./components/QuickLookModal'), 'QuickLookModal');
const DetailsPanel = lazyNamed(() => import('./components/DetailsPanel'), 'DetailsPanel');
const DashboardPanel = lazyNamed(
  () => import('./components/DashboardPanel'),
  'DashboardPanel',
  lazyFallback
);
const StudyKeepBoard = lazyNamed(
  () => import('./components/StudyKeepBoard'),
  'StudyKeepBoard',
  lazyFallback
);
const SplitPaneExplorer = lazyNamed(
  () => import('./components/SplitPaneExplorer'),
  'SplitPaneExplorer',
  lazyFallback
);
const BatchImageModal = lazyNamed(() => import('./components/BatchImageModal'), 'BatchImageModal');
const BatchVideoModal = lazyNamed(() => import('./components/BatchVideoModal'), 'BatchVideoModal');
const BatchRenameModal = lazyNamed(() => import('./components/BatchRenameModal'), 'BatchRenameModal');
const CommandPaletteModal = lazyNamed(
  () => import('./components/CommandPaletteModal'),
  'CommandPaletteModal'
);
const AppShortcutsModal = lazyNamed(
  () => import('./components/AppShortcutsModal'),
  'AppShortcutsModal'
);
const LanTransferModal = lazyNamed(() => import('./components/LanTransferModal'), 'LanTransferModal');
const RemoteAccessModal = lazyNamed(() => import('./components/RemoteAccessModal'), 'RemoteAccessModal');
const UpdateModal = lazyNamed(() => import('./components/UpdateModal'), 'UpdateModal');
const UpdateStatusIndicator = lazyNamed(
  () => import('./components/UpdateStatusIndicator'),
  'UpdateStatusIndicator'
);
const OrganizerView = lazyNamed(() => import('./components/OrganizerView'), 'OrganizerView');
const GoogleDriveView = lazyNamed(() => import('./components/GoogleDriveView'), 'GoogleDriveView');
const NetworkHdView = lazyNamed(() => import('./components/NetworkHdView'), 'NetworkHdView', lazyFallback);
const ToolsHubModal = lazyNamed(() => import('./components/ToolsHubModal'), 'ToolsHubModal');
const MusicLibrary = lazyNamed(() => import('./components/MusicLibrary'), 'MusicLibrary');
const NowPlayingView = lazyNamed(() => import('./components/NowPlayingView'), 'NowPlayingView');
const VideoLibrary = lazyNamed(() => import('./components/VideoLibrary'), 'VideoLibrary');
const PhotoLibrary = lazyNamed(() => import('./components/PhotoLibrary'), 'PhotoLibrary');
const VaultCryptoModal = lazyNamed(() => import('./components/VaultCryptoModal'), 'VaultCryptoModal');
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
const FolderOrganizerModal = lazy(() =>
  import('./components/FolderOrganizerModal').then((m) => ({
    default: m.FolderOrganizerModal,
  }))
);
const BatchMacroModal = lazy(() =>
  import('./components/BatchMacroModal').then((m) => ({
    default: m.BatchMacroModal,
  }))
);
const IntegrityCheckerModal = lazy(() =>
  import('./components/IntegrityCheckerModal').then((m) => ({
    default: m.IntegrityCheckerModal,
  }))
);
const FolderSyncModal = lazy(() =>
  import('./components/FolderSyncModal').then((m) => ({
    default: m.FolderSyncModal,
  }))
);
const BatchFindReplaceModal = lazy(() =>
  import('./components/BatchFindReplaceModal').then((m) => ({
    default: m.BatchFindReplaceModal,
  }))
);
const PdfDossierModal = lazy(() =>
  import('./components/PdfDossierModal').then((m) => ({
    default: m.PdfDossierModal,
  }))
);
const OcrModal = lazy(() =>
  import('./components/OcrModal').then((m) => ({
    default: m.OcrModal,
  }))
);
const VectorWhiteboardModal = lazy(() =>
  import('./components/VectorWhiteboardModal').then((m) => ({
    default: m.VectorWhiteboardModal,
  }))
);
const CalendarTimelineModal = lazy(() =>
  import('./components/CalendarTimelineModal').then((m) => ({
    default: m.CalendarTimelineModal,
  }))
);
const SpatialCanvasModal = lazy(() =>
  import('./components/SpatialCanvasModal').then((m) => ({
    default: m.SpatialCanvasModal,
  }))
);
const DiskTreemapModal = lazy(() =>
  import('./components/DiskTreemapModal').then((m) => ({
    default: m.DiskTreemapModal,
  }))
);
const BatchPdfModal = lazy(() =>
  import('./components/BatchPdfModal').then((m) => ({
    default: m.BatchPdfModal,
  }))
);
const BatchAudioTagsModal = lazy(() =>
  import('./components/BatchAudioTagsModal').then((m) => ({
    default: m.BatchAudioTagsModal,
  }))
);
const PhotoGalleryLightboxModal = lazy(() =>
  import('./components/PhotoGalleryLightboxModal').then((m) => ({
    default: m.PhotoGalleryLightboxModal,
  }))
);
const PrivacySanitizerModal = lazy(() =>
  import('./components/PrivacySanitizerModal').then((m) => ({
    default: m.PrivacySanitizerModal,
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
  const { toasts, addToast, dismissToast } = useToasts();
  return (
    <GoogleDriveSessionProvider onNotify={addToast}>
      <AppContent
        toasts={toasts}
        addToast={addToast}
        dismissToast={dismissToast}
      />
    </GoogleDriveSessionProvider>
  );
}

function AppContent({
  toasts,
  addToast,
  dismissToast,
}: {
  toasts: ToastItem[];
  addToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}) {
  const gdrive = useGoogleDriveSession();
  const gdriveTokenRef = useRef<string | null>(gdrive.accessToken);
  gdriveTokenRef.current = gdrive.accessToken;
  // Preferences & UI state
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [appearancePrefs, setAppearancePrefs] = useState<AppearancePrefs>(() =>
    loadAppearancePrefs()
  );
  const [uiProfile, setUiProfile] = useState<UiProfileMode>('studio');

  useClickRipple();

  useEffect(() => {
    applyAppearancePrefs(appearancePrefs);
    saveAppearancePrefs(appearancePrefs);
  }, [appearancePrefs]);
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [density, setDensity] = useState<ListDensity>('comfortable');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Full-width bar slots (mockup structure): the explorer portals its tab,
  // command, address and status bars into these header/footer rows so the
  // logo+tabs, commands+search and address rows span the whole window,
  // above the sidebar / grid / details columns.
  const [tabsSlot, setTabsSlot] = useState<HTMLDivElement | null>(null);
  const [commandsSlot, setCommandsSlot] = useState<HTMLDivElement | null>(null);
  const [addressSlot, setAddressSlot] = useState<HTMLDivElement | null>(null);
  const [statusSlot, setStatusSlot] = useState<HTMLDivElement | null>(null);
  const [detailsHeaderSlot, setDetailsHeaderSlot] =
    useState<HTMLDivElement | null>(null);
  const [isLgViewport, setIsLgViewport] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(min-width: 1024px)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsLgViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const [shelfOpenSignal, setShelfOpenSignal] = useState(0);
  // Prateleira on/off from the top bar (after "..."): persisted, on by
  // default so the tray is there to drop files on while moving them.
  const [shelfEnabled, setShelfEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('localdrive_shelf_enabled') !== '0';
    } catch {
      return true;
    }
  });
  const handleToggleShelf = useCallback(() => {
    setShelfEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('localdrive_shelf_enabled', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      if (next) setShelfOpenSignal((n) => n + 1);
      return next;
    });
  }, []);
  const [focusMode, setFocusMode] = useState(false);
  const focusPrevLayoutRef = useRef<{
    sidebarCollapsed: boolean;
    detailsOpen: boolean;
  } | null>(null);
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
  const workspaceKey = activeWorkspaceId || fallbackTree?.rootName || 'default';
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
  const activeWorkspaceIdRef = useRef<string | null>(null);
  const activeTabIdRef = useRef('tab-1');
  const dirLoadSeqRef = useRef(0);
  const dirLoadAbortRef = useRef<AbortController | null>(null);
  const unlockedDiskProbeCacheRef = useRef(
    new WeakMap<ExtendedFileSystemDirectoryHandle, Set<string>>()
  );
  const indexSeqRef = useRef(0);
  const loadingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasHydratedRef = useRef(false);

  rootHandleRef.current = rootHandle;
  setMediaRoot(rootHandle);
  fallbackTreeRef.current = fallbackTree;
  currentPathRef.current = currentPath;
  activeWorkspaceIdRef.current = activeWorkspaceId;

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
  const tabsRef = useRef<ExplorerTab[]>(tabs);
  tabsRef.current = tabs;
  const [activeTabId, setActiveTabId] = useState('tab-1');
  activeTabIdRef.current = activeTabId;
  const [splitViewOpen, setSplitViewOpen] = useState(false);
  const [splitPaneSource, setSplitPaneSource] = useState<'local' | 'google-drive'>(
    'local'
  );
  const [splitPaneWorkspaceId, setSplitPaneWorkspaceId] = useState<string | null>(
    null
  );
  const [splitPanePath, setSplitPanePath] = useState('');
  const [splitRefreshSignal, setSplitRefreshSignal] = useState(0);
  const [sessionProfiles, setSessionProfiles] = useState<SavedSessionProfile[]>(
    []
  );
  const sessionRestoredRef = useRef(false);

  // Real OS File Sync state (Bloco 2)
  const [osLiveSyncEnabled, setOsLiveSyncEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('localdrive_os_sync_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [osNotifyExternal, setOsNotifyExternal] = useState<boolean>(() => {
    try {
      return localStorage.getItem('localdrive_os_sync_notify') !== 'false';
    } catch {
      return true;
    }
  });
  const [osWatcherMode, setOsWatcherMode] =
    useState<OsWatcherMode>('poll-focus');
  const [osRecentExternalChanges, setOsRecentExternalChanges] = useState<
    OsExternalChangeItem[]
  >([]);
  const osWatcherRef = useRef<OsDirectoryWatcherController | null>(null);
  const lastInternalMutationAtRef = useRef<number>(0);
  const osNotifyExternalRef = useRef<boolean>(osNotifyExternal);
  osNotifyExternalRef.current = osNotifyExternal;

  const [advancedFilters, setAdvancedFilters] = useState<AdvancedFilterState>(
    DEFAULT_ADVANCED_FILTERS
  );
  const [smartFolders, setSmartFolders] = useState<SmartFolder[]>([]);
  const [activeSmartFolderId, setActiveSmartFolderId] = useState<string | null>(
    null
  );
  const [serverCaps, setServerCaps] = useState<ServerCapabilities | null>(null);
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const tasksRef = useRef<BackgroundTask[]>([]);
  tasksRef.current = tasks;
  const [operationHistory, setOperationHistory] = useState<
    OperationHistoryItem[]
  >([]);
  const archivedTaskIdsRef = useRef<Set<string>>(new Set());
  const taskAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const taskPauseMapRef = useRef<Map<string, TransferPauseController>>(new Map());
  const [verifyTransfersIntegrity, setVerifyTransfersIntegrity] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('ld_verify_transfers_sha256') === '1';
    } catch {
      return false;
    }
  });
  const handleToggleVerifyIntegrity = useCallback(() => {
    setVerifyTransfersIntegrity((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('ld_verify_transfers_sha256', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [oneFileAtATimeOn, setOneFileAtATimeOn] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('ld_one_file_at_a_time') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    setOneFileAtATime(oneFileAtATimeOn);
    try {
      window.localStorage.setItem('ld_one_file_at_a_time', oneFileAtATimeOn ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [oneFileAtATimeOn]);
  useEffect(() => {
    setNativeFileCopier(isDesktopApp() ? copyWithNativeFs : null);
    setNativeDirectoryMover(isDesktopApp() ? moveFolderWithNativeFs : null);
  }, []);
  const taskThrottleMapRef = useRef<Map<string, number>>(new Map());
  const [openHistoryOnMount, setOpenHistoryOnMount] = useState(false);
  const [batchImageEntries, setBatchImageEntries] = useState<LocalEntry[]>([]);
  const [showSplashIntro, setShowSplashIntro] = useState(true);
  const [watchedRules, setWatchedRules] = useState<WatchedFolderRule[]>([]);
  const watchedRulesRef = useRef<WatchedFolderRule[]>([]);
  watchedRulesRef.current = watchedRules;
  const runningWatchedRulesRef = useRef<boolean>(false);
  const runWatchedRulesRef = useRef<(() => Promise<void>) | null>(null);
  const watchedSizesRef = useRef(new Map<string, Map<string, number>>());
  const [shelfPaths, setShelfPaths] = useState<string[]>([]);
  const [batchPdfEntries, setBatchPdfEntries] = useState<LocalEntry[]>([]);
  const [batchAudioEntries, setBatchAudioEntries] = useState<LocalEntry[]>([]);
  const [photoGalleryState, setPhotoGalleryState] = useState<{
    images: LocalEntry[];
    initialPath?: string;
  } | null>(null);
  const [privacySanitizerEntries, setPrivacySanitizerEntries] = useState<
    LocalEntry[]
  >([]);

  useEffect(() => {
    setWatchedRules(loadWatchedFolderRules(workspaceKey));
  }, [workspaceKey]);

  const archiveTaskToHistory = useCallback(
    (
      task: BackgroundTask,
      status: 'done' | 'error' | 'cancelled',
      detailOverride?: string
    ) => {
      if (archivedTaskIdsRef.current.has(task.id)) return;
      archivedTaskIdsRef.current.add(task.id);
      const entry: OperationHistoryItem = {
        id: task.id,
        title: task.title,
        status,
        detail: detailOverride ?? task.detail,
        totalBytes: task.totalBytes,
        totalItems: task.totalItems,
        createdAt: task.createdAt,
        finishedAt: Date.now(),
      };
      setOperationHistory((prev) => {
        const next = [entry, ...prev.filter((item) => item.id !== entry.id)].slice(
          0,
          100
        );
        void saveOperationHistory(next);
        return next;
      });
    },
    []
  );

  const handleClearOperationHistory = useCallback(() => {
    setOperationHistory([]);
    void saveOperationHistory([]);
  }, []);

  const createTask = useCallback(
    (title: string, cancellable = true, pausable = false) => {
      const id = `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const controller = new AbortController();
      const pauseController = pausable ? new TransferPauseController() : undefined;
      if (cancellable) {
        taskAbortMapRef.current.set(id, controller);
      }
      if (pauseController) {
        taskPauseMapRef.current.set(id, pauseController);
      }
      const created: BackgroundTask = {
        id,
        title,
        status: 'running',
        progress: 0,
        cancellable,
        pausable,
        createdAt: Date.now(),
      };
      tasksRef.current = [created, ...tasksRef.current.slice(0, 14)];
      setTasks((prev) => [created, ...prev.slice(0, 14)]);
      return { taskId: id, signal: controller.signal, pauseController };
    },
    []
  );

  const updateTask = useCallback(
    (taskId: string, patch: Partial<BackgroundTask>) => {
      const isTerminal =
        patch.status === 'done' ||
        patch.status === 'error' ||
        patch.status === 'cancelled';

      if (isTerminal) {
        taskAbortMapRef.current.delete(taskId);
        taskPauseMapRef.current.delete(taskId);
        taskThrottleMapRef.current.delete(taskId);
        const existing = tasksRef.current.find((t) => t.id === taskId);
        if (existing && patch.status) {
          const merged: BackgroundTask = { ...existing, ...patch };
          archiveTaskToHistory(
            merged,
            patch.status as 'done' | 'error' | 'cancelled',
            merged.detail
          );
        }
      }

      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t))
      );
    },
    [archiveTaskToHistory]
  );

  const updateTaskThrottled = useCallback(
    (taskId: string, patch: Partial<BackgroundTask>, force = false) => {
      const now = performance.now();
      const last = taskThrottleMapRef.current.get(taskId) ?? 0;
      if (!force && now - last < 65) return;
      taskThrottleMapRef.current.set(taskId, now);
      updateTask(taskId, patch);
    },
    [updateTask]
  );

  const handleTogglePauseTask = useCallback((taskId: string) => {
    const pauseCtrl = taskPauseMapRef.current.get(taskId);
    if (!pauseCtrl) return;
    const paused = pauseCtrl.toggle();
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId && (t.status === 'running' || t.status === 'paused')
          ? { ...t, status: paused ? 'paused' : 'running' }
          : t
      )
    );
  }, []);

  const handlePrioritizeTask = useCallback((taskId: string) => {
    setTasks((prev) => {
      const idx = prev.findIndex((t) => t.id === taskId);
      if (idx <= 0) return prev;
      const target = { ...prev[idx], priority: (prev[idx].priority ?? 0) + 1 };
      const rest = prev.filter((t) => t.id !== taskId);
      return [target, ...rest];
    });
  }, []);

  const handleCancelTask = useCallback(
    (taskId: string) => {
      const pauseCtrl = taskPauseMapRef.current.get(taskId);
      if (pauseCtrl) {
        pauseCtrl.resume();
        taskPauseMapRef.current.delete(taskId);
      }
      const controller = taskAbortMapRef.current.get(taskId);
      if (controller) {
        controller.abort();
        taskAbortMapRef.current.delete(taskId);
      }
      taskThrottleMapRef.current.delete(taskId);
      const existing = tasksRef.current.find((t) => t.id === taskId);
      if (existing) {
        archiveTaskToHistory(
          { ...existing, status: 'cancelled', detail: 'Cancelado pelo usuário' },
          'cancelled',
          'Cancelado pelo usuário'
        );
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
    },
    [archiveTaskToHistory]
  );

  const handleDismissTask = useCallback((taskId: string) => {
    taskAbortMapRef.current.delete(taskId);
    taskPauseMapRef.current.delete(taskId);
    taskThrottleMapRef.current.delete(taskId);
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
  }, []);

  const handleClearFinishedTasks = useCallback(() => {
    setTasks((prev) =>
      prev.filter(
        (t) =>
          t.status === 'running' ||
          t.status === 'queued' ||
          t.status === 'paused'
      )
    );
  }, []);

  // One tab per folder (see utils/folderTabs): duplicates restored from a
  // previous session collapse here instead of stacking up in the strip.
  const deduplicateAndOrderTabs = useCallback(
    (list: ExplorerTab[]): ExplorerTab[] =>
      deduplicateFolderTabs(list, activeTabIdRef.current),
    []
  );

  const syncNavFlags = useCallback(() => {
    setHasHistoryBack(navIdxRef.current > 0);
    setHasHistoryForward(navIdxRef.current < navHistoryRef.current.length - 1);
    setNavHistoryState([...navHistoryRef.current]);
    setNavHistoryIdxState(navIdxRef.current);
  }, []);

  const resetOnlyNavStack = useCallback((initialPath = '') => {
    const initial: NavLocation[] = [
      { ...INITIAL_NAV_LOCATION, path: normalizeFolderPath(initialPath) },
    ];
    navHistoryRef.current = initial;
    navIdxRef.current = 0;
    pendingStepTargetRef.current = null;
    setHasHistoryBack(false);
    setHasHistoryForward(false);
    setNavHistoryState(initial);
    setNavHistoryIdxState(0);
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
  const [detailsOpen, setDetailsOpen] = useState(true);
  // On phones the details panel is a full-screen overlay. It must only
  // appear when details are explicitly requested (info button / Detalhes
  // toggle): summoning it on every focus covered the folder the tap had
  // just opened, so tapping a folder seemed not to navigate.
  const [mobileDetailsOverlay, setMobileDetailsOverlay] = useState(false);
  const [focusedEntryPath, setFocusedEntryPath] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [forcePermanentDelete, setForcePermanentDelete] = useState(false);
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
  const [studyNotes, setStudyNotes] = useState<StudyNote[]>([]);
  const [loadingStudyNotes, setLoadingStudyNotes] = useState(false);
  const [savingStudyNoteIds, setSavingStudyNoteIds] = useState<Set<string>>(
    () => new Set()
  );
  const [hasUnsyncedStudyDrafts, setHasUnsyncedStudyDrafts] = useState(false);
  const [selectedStudyNoteId, setSelectedStudyNoteId] = useState<string | null>(
    null
  );
  const workspaceKeyRef = useRef<string>('default');
  workspaceKeyRef.current = workspaceKey;

  // Folder Password Lock System (PBKDF2 hashes persisted in IndexedDB + .localdrive-folder-lock.json on disk)
  const [folderLocks, setFolderLocks] = useState<FolderLockMap>({});
  const folderLocksRef = useRef<FolderLockMap>({});
  folderLocksRef.current = folderLocks;
  const [unlockedFolderPaths, setUnlockedFolderPaths] = useState<Set<string>>(
    () => new Set()
  );
  const unlockedFolderPathsRef = useRef<Set<string>>(new Set());
  unlockedFolderPathsRef.current = unlockedFolderPaths;
  const [folderLockModal, setFolderLockModal] = useState<{
    mode: FolderLockModalMode;
    folderPath: string;
    folderName: string;
    onUnlocked?: () => void;
  } | null>(null);
  const [splitPaneMoveState, setSplitPaneMoveState] = useState<{
    entries: LocalEntry[];
    sourceHandle: ExtendedFileSystemDirectoryHandle | null;
    sourceWorkspaceId: string | null;
    sourceRootName: string | null;
  } | null>(null);
  const [driveToLocalTransferState, setDriveToLocalTransferState] = useState<{
    files: DriveFile[];
    targetRootHandle: ExtendedFileSystemDirectoryHandle | null;
    targetDirPath: string;
    targetWorkspaceId: string | null;
    targetRootName: string | null;
    defaultOp: 'copy' | 'move';
  } | null>(null);
  const [driveToLocalBusy, setDriveToLocalBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setUnlockedFolderPaths(new Set());
    if (!workspaceKey || workspaceKey === 'default') {
      setFolderLocks({});
      return;
    }
    void loadFolderLocks(workspaceKey).then((loaded) => {
      if (!cancelled) {
        setFolderLocks(loaded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceKey]);

  const persistFolderLocks = useCallback((nextLocks: FolderLockMap) => {
    folderLocksRef.current = nextLocks;
    setFolderLocks(nextLocks);
    const wsKey = workspaceKeyRef.current;
    if (wsKey && wsKey !== 'default') {
      void saveFolderLocks(wsKey, nextLocks);
    }
  }, []);

  const lockedFolderPathSet = useMemo(
    () => new Set(Object.keys(folderLocks)),
    [folderLocks]
  );

  const activeProtectedFolderPath = useMemo(
    () =>
      findActiveProtectedAncestor(currentPath, folderLocks)?.folderPath ?? null,
    [currentPath, folderLocks]
  );

  const requestUnlockIfLocked = useCallback(
    (
      targetPath: string,
      onUnlocked: () => void,
      locksOverride?: FolderLockMap
    ): boolean => {
      const locksMap = locksOverride ?? folderLocksRef.current;
      const blocking = findBlockingLockedAncestor(
        targetPath,
        locksMap,
        unlockedFolderPathsRef.current
      );
      if (!blocking) return false;
      const folderName =
        blocking.folderPath.split('/').pop() || blocking.folderPath;
      setFolderLockModal({
        mode: 'unlock',
        folderPath: blocking.folderPath,
        folderName,
        onUnlocked,
      });
      return true;
    },
    []
  );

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
  const [splitEditorEntry, setSplitEditorEntry] = useState<LocalEntry | null>(null);
  const [openSplitPickerOnMount, setOpenSplitPickerOnMount] = useState(false);
  const [openEditorTabs, setOpenEditorTabs] = useState<LocalEntry[]>([]);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [creatingFolderMode, setCreatingFolderMode] = useState<'single' | 'batch'>('single');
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
  const [toolsHubOpen, setToolsHubOpen] = useState(false);
  const [musicLibraryOpen, setMusicLibraryOpen] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [videoLibraryOpen, setVideoLibraryOpen] = useState(false);
  const [photoLibraryOpen, setPhotoLibraryOpen] = useState(false);
  const [remoteAccessOpen, setRemoteAccessOpen] = useState(false);
  const [networkHdPeersCount, setNetworkHdPeersCount] = useState(0);
  const [pendingWebHdPairCode, setPendingWebHdPairCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const code = new URL(window.location.href).searchParams.get('webhd');
      return code?.trim() || null;
    } catch {
      return null;
    }
  });
  const [updateOpen, setUpdateOpen] = useState(false);

  useEffect(() => {
    if (!pendingWebHdPairCode) return;
    setActiveSection('network-hd');
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('webhd')) {
        url.searchParams.delete('webhd');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // ignore
    }
  }, [pendingWebHdPairCode]);
  const [lanTransfer, setLanTransfer] = useState<{
    mode: 'send' | 'receive';
    entries: LocalEntry[];
  } | null>(null);
  const [batchRenameOpen, setBatchRenameOpen] = useState(false);
  const [storageAnalyzerOpen, setStorageAnalyzerOpen] = useState(false);
  const [vaultModalState, setVaultModalState] = useState<{
    entry: LocalEntry;
    mode: 'encrypt' | 'decrypt';
  } | null>(null);
  const [compareEntries, setCompareEntries] = useState<
    [LocalEntry, LocalEntry] | null
  >(null);
  const [folderOrganizerOpen, setFolderOrganizerOpen] = useState(false);
  const [folderOrganizerInitialTab, setFolderOrganizerInitialTab] =
    useState<'organize' | 'watched'>('organize');
  const [batchMacroEntries, setBatchMacroEntries] = useState<LocalEntry[]>([]);
  const [integrityModalEntries, setIntegrityModalEntries] = useState<
    LocalEntry[] | null
  >(null);
  const [folderSyncOpen, setFolderSyncOpen] = useState(false);
  const [batchFindReplaceOpen, setBatchFindReplaceOpen] = useState(false);
  const [pdfDossierEntries, setPdfDossierEntries] = useState<LocalEntry[] | null>(
    null
  );
  const [ocrTargetEntry, setOcrTargetEntry] = useState<
    LocalEntry | null | undefined
  >(undefined);
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [spatialBoardOpen, setSpatialBoardOpen] = useState(false);
  const [diskTreemapOpen, setDiskTreemapOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [appShortcuts, setAppShortcuts] = useState<ShortcutMap>(() =>
    loadCustomShortcuts()
  );
  const handleUpdateAppShortcuts = useCallback((next: ShortcutMap) => {
    setAppShortcuts(next);
    saveCustomShortcuts(next);
  }, []);
  const [pinnedFolders, setPinnedFolders] = useState<PinnedFolderShortcut[]>([]);
  const [quickAccessFolders, setQuickAccessFolders] = useState<
    QuickAccessFolder[]
  >([]);
  const quickAccessFoldersRef = useRef<QuickAccessFolder[]>([]);
  quickAccessFoldersRef.current = quickAccessFolders;
  const [activeQuickAccessId, setActiveQuickAccessId] = useState<string | null>(
    null
  );
  const [quickAccessPathSet, setQuickAccessPathSet] = useState<Set<string>>(
    () => new Set()
  );
  const [mediaResumeMap, setMediaResumeMap] = useState<
    Record<string, MediaResumeRecord>
  >({});

  // Local Trash & Multi-step Undo/Redo stacks (Ctrl+Z / Ctrl+Y)
  const [trashItems, setTrashItems] = useState<TrashItemMeta[]>([]);
  const [undoStack, setUndoStack] = useState<UndoOperation[]>([]);
  const [redoStack, setRedoStack] = useState<
    Array<
      | {
          id: string;
          type: 'rename';
          label: string;
          entry: LocalEntry;
          newName: string;
        }
      | {
          id: string;
          type: 'move';
          label: string;
          items: Array<{ entry: LocalEntry; targetParentPath: string }>;
        }
      | {
          id: string;
          type: 'trash';
          label: string;
          entries: LocalEntry[];
        }
    >
  >([]);
  const [undoOp, setUndoOp] = useState<UndoOperation | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [typeAheadQuery, setTypeAheadQuery] = useState('');
  const typeAheadStateRef = useRef<{ buffer: string; lastKeyAt: number }>({
    buffer: '',
    lastKeyAt: 0,
  });
  const typeAheadClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [batchVideoEntries, setBatchVideoEntries] = useState<LocalEntry[]>([]);
  const [quickLookEntry, setQuickLookEntry] = useState<LocalEntry | null>(null);
  const [activeConflict, setActiveConflict] =
    useState<FileConflictPrompt | null>(null);
  const conflictResolverRef = useRef<
    ((res: { action: ConflictResolutionAction; applyToAll: boolean }) => void) | null
  >(null);
  const currentEntriesRef = useRef<LocalEntry[]>([]);
  currentEntriesRef.current = currentEntries;

  // Optional Google Drive Studio integration state (save-back confirmation + Drive audio cache)
  const driveAudioEntriesRef = useRef<Map<string, LocalEntry>>(new Map());
  // Previous/next inside the viewer for Google Drive files: the folder's
  // files travel with the open, and stepping materializes the next one.
  const driveSiblingFilesRef = useRef<Map<string, DriveFile>>(new Map());
  const [driveViewerSiblings, setDriveViewerSiblings] = useState<LocalEntry[] | null>(null);
  const [pendingDriveSave, setPendingDriveSave] = useState<{
    entry: LocalEntry;
    payload: Blob | Uint8Array | string;
    origin: DriveOriginRecord;
    resolve: (saved: boolean) => void;
  } | null>(null);
  const [driveSaveBusy, setDriveSaveBusy] = useState(false);

  // Once a folder is open, get the viewers ready so the first file opens quickly.
  useEffect(() => {
    if (currentEntries.length > 0) preloadEditorsWhenIdle();
  }, [currentEntries.length]);

  // Organizer reminders (also while another screen is open or the app is in the tray).
  const openOrganizerCard = useCallback((cardId?: string) => {
    setActiveSection('organizer');
    if (cardId) requestOpenCard(cardId);
  }, []);
  useOrganizerReminders({
    onOpen: openOrganizerCard,
    onInApp: (r) =>
      addToast({
        type: 'info',
        title: `Lembrete: ${r.title}`,
        description: r.body,
        ...(r.cardId ? { action: { label: 'Abrir', onClick: () => openOrganizerCard(r.cardId) } } : {}),
      }),
    focusWindow: () => void getDesktopSettingsApi()?.focus?.(),
  });

  // Installed app: tell once when a new version is found by the automatic check.
  useEffect(() => {
    const up = getUpdateApi();
    if (!up) return;
    let told = '';
    return up.onState((st) => {
      // Automatic mode downloads by itself: only speak up once it is ready.
      const worthTelling = st.status === 'ready' || (st.status === 'available' && (st.portable || !st.autoCheck));
      if (worthTelling && st.version && told !== st.version + st.status) {
        told = st.version + st.status;
        addToast({
          type: 'info',
          title: st.status === 'ready' ? `Versão ${st.version} pronta para instalar` : `Nova versão disponível: ${st.version}`,
          description: st.status === 'ready' ? 'Será instalada ao sair do programa.' : 'Atualize sem precisar desinstalar.',
          action: { label: st.status === 'ready' ? 'Instalar agora' : 'Ver', onClick: () => setUpdateOpen(true) },
        });
      }
    });
  }, [addToast]);

  // Installed app: open an entry with the computer's own program / show it in Explorer.
  const handleOpenInSystem = useCallback(
    async (entry: LocalEntry, mode: 'open' | 'reveal') => {
      const root = rootHandleRef.current;
      if (!root) return;
      const { result, message } = await openInSystem(root, entry.path, mode);
      if (result === 'no-path') {
        addToast({
          type: 'info',
          title: 'Pasta não localizada',
          description: 'Escolha onde está a pasta conectada no computador para abrir arquivos com outros programas.',
        });
      } else if (result === 'error') {
        addToast({
          type: 'error',
          title: mode === 'open' ? 'Não foi possível abrir no programa do computador' : 'Não foi possível mostrar na pasta',
          description: message || 'O sistema não encontrou um programa para este tipo de arquivo.',
        });
      }
    },
    [addToast]
  );

  // Hidden fallback & direct upload inputs
  const fallbackDirInputRef = useRef<HTMLInputElement>(null);
  const fallbackOpenInNewTabRef = useRef(false);
  const fallbackFilesInputRef = useRef<HTMLInputElement>(null);
  const uploadFilesInputRef = useRef<HTMLInputElement>(null);
  const uploadFolderInputRef = useRef<HTMLInputElement>(null);
  const analyzerDirtyRef = useRef(false);
  const altCChordRef = useRef<number>(0);

  const fsApiSupported = useMemo(() => isFileSystemAccessSupported(), []);

  // Persistent Audio/Music Player & Video PiP state
  const handleOpenEntryRef = useRef<
    (
      entry: LocalEntry,
      opts?: { autoPlay?: boolean; seekTime?: number | null }
    ) => Promise<void> | void
  >(null);
  const displayedEntriesRef = useRef<LocalEntry[]>([]);
  const indexedEntriesRef = useRef<LocalEntry[]>([]);

  const [autoPlayNextVideo, setAutoPlayNextVideo] = useState<boolean>(() => {
    try {
      return localStorage.getItem('localdrive_autoplay_video') !== 'false';
    } catch {
      return true;
    }
  });
  const handleToggleAutoPlayNextVideo = useCallback(() => {
    setAutoPlayNextVideo((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('localdrive_autoplay_video', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const [mediaLaunchOpts, setMediaLaunchOpts] = useState<{
    autoPlay?: boolean;
    seekTime?: number | null;
  }>({});
  const [videoPip, setVideoPip] = useState<VideoPipState | null>(null);

  const handleSaveMediaResume = useCallback(
    (input: MediaResumeRecord | { path: string; remove: true }) => {
      void saveMediaResumePosition(workspaceKey, input).then((updated) => {
        setMediaResumeMap(updated);
      });
      // Installed app: the phone sees the same "continuar assistindo".
      const root = rootHandleRef.current;
      if (root && isDesktopApp()) {
        void pushSharedProgress(
          root,
          input.path,
          'remove' in input ? null : { position: input.position, duration: input.duration, updatedAt: input.updatedAt }
        ).catch(() => {});
      }
    },
    [workspaceKey]
  );

  // ---- Optional mpv player (opt-in in Ferramentas; viewer is the default) ----
  const [playerAvailable, setPlayerAvailable] = useState(false);
  useEffect(() => {
    void nativePlayerAvailable().then(setPlayerAvailable);
  }, []);
  const mediaResumeRef = useRef(mediaResumeMap);
  mediaResumeRef.current = mediaResumeMap;

  useEffect(
    () =>
      onNativePlayerProgress((video, position, duration, watchedKey) => {
        const { watched, resume } = playbackUpdate(position, duration);
        if (watched) setVideoWatched(watchedKey, video.path, true);
        if (resume === null) handleSaveMediaResume({ path: video.path, remove: true });
        else if (resume !== undefined) handleSaveMediaResume({ path: video.path, position: resume, duration, updatedAt: Date.now() });
      }),
    [handleSaveMediaResume]
  );

  /** Stops what plays inside the program (set below, where the music player is). */
  const silenceForPlayerRef = useRef<() => void>(() => {});
  /** Music the video paused: closing the viewer brings it back. */
  const musicPausedForVideoRef = useRef(false);
  const resumeMusicAfterVideoRef = useRef<() => void>(() => {});

  /** True when the video went to the opt-in mpv player; false leaves it to the viewer. */
  const playInPlayerWindow = useCallback(
    async (entry: LocalEntry, siblings: LocalEntry[], watchedKey: string, startAt?: number | null) => {
      if (!nativePlayerEnabled()) return false;
      const result = await playInNativePlayer(entry, siblings, watchedKey, (video) => {
        if (video.path === entry.path && startAt != null) return startAt;
        return mediaResumeRef.current?.[video.path]?.position ?? 0;
      });
      if (result.error) addToast({ type: 'error', title: 'Não foi possível abrir no player', description: result.error });
      if (result.opened) silenceForPlayerRef.current();
      return result.opened;
    },
    [addToast]
  );

  const resolveTrackByPath = useCallback(async (trackPath: string) => {
    const driveAudio = driveAudioEntriesRef.current.get(trackPath);
    if (driveAudio) return driveAudio;
    const cached =
      indexedEntriesRef.current.find((e) => e.path === trackPath) ??
      displayedEntriesRef.current.find((e) => e.path === trackPath);
    if (cached) return cached;
    if (rootHandleRef.current) {
      return await resolveFileByPath(rootHandleRef.current, trackPath);
    }
    return null;
  }, []);

  /** Reads "song.lrc" / "song.cue" next to an audio file (any letter case). */
  const loadMusicCompanionText = useCallback(
    async (track: LocalEntry, extension: 'lrc' | 'cue'): Promise<string | null> => {
      const base = track.path.replace(/\.[^./]+$/, '');
      const target = `${base}.${extension}`.toLowerCase();
      const pool = [...indexedEntriesRef.current, ...displayedEntriesRef.current];
      let found = pool.find((e) => e.kind === 'file' && e.path.toLowerCase() === target) ?? null;
      if (!found && rootHandleRef.current) {
        found = await resolveFileByPath(rootHandleRef.current, `${base}.${extension}`).catch(() => null);
      }
      if (!found) return null;
      try {
        return await (await readEntryFile(found)).text();
      } catch {
        return null;
      }
    },
    []
  );

  const { musicState, musicControls, audioElement } = usePersistentMusicPlayer({
    workspaceKey,
    mediaResumeMap,
    onSaveMediaResume: handleSaveMediaResume,
    resolveTrackByPath,
    onOpenTrackInEditor: (track) => {
      void handleOpenEntryRef.current?.(track);
    },
    onNotify: addToast,
  });
  silenceForPlayerRef.current = () => {
    if (musicState.isPlaying) {
      musicPausedForVideoRef.current = true;
      musicControls.togglePlay();
    }
    setVideoPip(null);
  };
  // If the person resumes the music by hand while the video is open, the
  // video no longer owns the pause: closing it must not toggle anything.
  // (An effect, not render: the pause the video asked for lands async.)
  useEffect(() => {
    if (musicState.isPlaying) {
      const id = window.setTimeout(() => {
        musicPausedForVideoRef.current = false;
      }, 1500);
      return () => window.clearTimeout(id);
    }
  }, [musicState.isPlaying]);
  resumeMusicAfterVideoRef.current = () => {
    if (!musicPausedForVideoRef.current) return;
    musicPausedForVideoRef.current = false;
    if (!musicState.isPlaying && musicState.activeTrack) musicControls.togglePlay();
  };

  const buildMediaQueue = useCallback(
    (entry: LocalEntry, kind: 'audio' | 'video'): LocalEntry[] => {
      const matcher = kind === 'audio' ? isAudioExtension : isVideoExtension;
      // Series episode: queue the whole series in season/episode order.
      if (kind === 'video' && parseEpisodeInfo(entry.path)) {
        const pool = (indexedEntriesRef.current.length > 0 ? indexedEntriesRef.current : displayedEntriesRef.current)
          .filter((item) => item.kind === 'file' && isVideoExtension(item.extension));
        const items = pool.map((e) => buildVideoItem(e, undefined, undefined));
        if (!items.some((i) => i.path === entry.path)) items.push(buildVideoItem(entry, undefined, undefined));
        const episodes = seriesEpisodesFor(items, entry.path);
        if (episodes.length > 1) {
          const byPath = new Map([...pool, entry].map((e) => [e.path, e]));
          return episodes.map((ep) => byPath.get(ep.path)).filter((e): e is LocalEntry => Boolean(e));
        }
      }
      const visibleMatches = displayedEntriesRef.current.filter(
        (item) => item.kind === 'file' && matcher(item.extension)
      );
      if (visibleMatches.length > 1) {
        return visibleMatches.some((item) => item.path === entry.path)
          ? visibleMatches
          : [entry, ...visibleMatches];
      }
      const workspaceMatches = indexedEntriesRef.current.filter(
        (item) => item.kind === 'file' && matcher(item.extension)
      );
      if (workspaceMatches.length > 0) {
        return workspaceMatches.some((item) => item.path === entry.path)
          ? workspaceMatches
          : [entry, ...workspaceMatches];
      }
      return [entry];
    },
    []
  );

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
    setUndoStack((prev) => [...prev.slice(-24), op]);
    setRedoStack([]);
    setUndoOp(op);
    undoTimerRef.current = setTimeout(() => {
      setUndoOp(null);
      undoTimerRef.current = null;
    }, 10000);
  }, []);

  const promptFileConflict = useCallback(
    (prompt: Omit<FileConflictPrompt, 'resolve'>) =>
      new Promise<{ action: ConflictResolutionAction; applyToAll: boolean }>(
        (resolve) => {
          const finish = (choice: {
            action: ConflictResolutionAction;
            applyToAll: boolean;
          }) => {
            conflictResolverRef.current = null;
            setActiveConflict(null);
            resolve(choice);
          };
          conflictResolverRef.current = finish;
          setActiveConflict({ ...prompt, resolve: finish });
        }
      ),
    []
  );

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
  useThemeClasses(theme);
  useEffect(() => {
    document.documentElement.setAttribute('data-ui-profile', uiProfile);
  }, [uiProfile]);

  // Persist preferences to IndexedDB
  const persistPrefs = useCallback(
    (next: {
      theme?: ThemeMode;
      uiProfile?: UiProfileMode;
      viewMode?: ViewMode;
      density?: ListDensity;
      sidebarCollapsed?: boolean;
      sortField?: SortField;
      sortDirection?: SortDirection;
    }) => {
      const merged = {
        theme: next.theme ?? theme,
        uiProfile: next.uiProfile ?? uiProfile,
        viewMode: next.viewMode ?? viewMode,
        density: next.density ?? density,
        sidebarCollapsed: next.sidebarCollapsed ?? sidebarCollapsed,
        sortField: next.sortField ?? sortField,
        sortDirection: next.sortDirection ?? sortDirection,
      };
      void savePreferences(merged);
    },
    [density, sidebarCollapsed, sortDirection, sortField, theme, uiProfile, viewMode]
  );

  const handleChangeUiProfile = useCallback(
    (nextProfile: UiProfileMode) => {
      setUiProfile(nextProfile);
      persistPrefs({ uiProfile: nextProfile });
      if (
        nextProfile === 'essential' &&
        (activeSection === 'dashboard' || activeSection === 'notes')
      ) {
        setActiveSection('drive');
      }
    },
    [activeSection, persistPrefs]
  );

  // Load current directory contents from real disk handle or fallback tree
  const loadDirectoryContents = useCallback(
    async (
      targetPath: string,
      handleOverride?: ExtendedFileSystemDirectoryHandle | null,
      fallbackOverride?: FallbackTree | null,
      opts?: {
        bypassLockCheck?: boolean;
        dirHandleOverride?: ExtendedFileSystemDirectoryHandle | null;
        skipCache?: boolean;
      }
    ) => {
      const activeHandle =
        handleOverride !== undefined ? handleOverride : rootHandleRef.current;
      const activeFallback =
        fallbackOverride !== undefined
          ? fallbackOverride
          : fallbackTreeRef.current;

      const normalizedTarget = normalizeFolderPath(targetPath);

      // Fast in-memory check against known locked ancestors before touching disk
      if (!opts?.bypassLockCheck && normalizedTarget) {
        const blocking = findBlockingLockedAncestor(
          normalizedTarget,
          folderLocksRef.current,
          unlockedFolderPathsRef.current
        );
        if (blocking) {
          const folderName =
            blocking.folderPath.split('/').pop() || blocking.folderPath;
          setFolderLockModal({
            mode: 'unlock',
            folderPath: blocking.folderPath,
            folderName,
            onUnlocked: () => {
              void loadDirectoryContents(
                targetPath,
                handleOverride,
                fallbackOverride,
                {
                  bypassLockCheck: true,
                  dirHandleOverride: opts?.dirHandleOverride,
                  skipCache: opts?.skipCache,
                }
              );
            },
          });
          return;
        }
      }

      // Cancel any previous in-flight directory listing immediately
      if (dirLoadAbortRef.current) {
        dirLoadAbortRef.current.abort();
        dirLoadAbortRef.current = null;
      }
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

      const ac = new AbortController();
      dirLoadAbortRef.current = ac;

      const isSameDirectory = targetPath === currentPathRef.current;
      const useCache = !isSameDirectory && !opts?.skipCache;
      const cached = useCache
        ? getCachedDirectoryEntries(activeHandle, targetPath)
        : null;

      // Instant 0ms paint from LRU directory cache while silently revalidating from disk
      if (cached) {
        setCurrentEntries(cached);
        setCurrentPath(targetPath);
        setLoadingDir(false);
      } else if (!isSameDirectory) {
        // Only show loading indicator if reading takes > 180ms (prevents rapid flashing)
        loadingTimerRef.current = setTimeout(() => {
          if (seq === dirLoadSeqRef.current) {
            setLoadingDir(true);
          }
        }, 180);
      }

      try {
        // Resolve the target directory handle ONCE (reuse direct handle from clicked folder when available)
        let dirHandle = opts?.dirHandleOverride ?? null;
        if (!dirHandle) {
          dirHandle = await resolveDirectoryByPath(activeHandle, targetPath);
        }
        if (seq !== dirLoadSeqRef.current || ac.signal.aborted) return;

        // Check on-disk lock marker only once per root+folder (uses already-resolved dirHandle)
        if (!opts?.bypassLockCheck && normalizedTarget) {
          let probedSet = unlockedDiskProbeCacheRef.current.get(activeHandle);
          if (!probedSet?.has(normalizedTarget)) {
            const diskRec = await readDiskFolderLockMarkerFromHandle(
              dirHandle,
              normalizedTarget
            );
            if (seq !== dirLoadSeqRef.current || ac.signal.aborted) return;
            if (diskRec) {
              const nextLocks = {
                ...folderLocksRef.current,
                [diskRec.folderPath]: diskRec,
              };
              persistFolderLocks(nextLocks);
              const blocking = findBlockingLockedAncestor(
                normalizedTarget,
                nextLocks,
                unlockedFolderPathsRef.current
              );
              if (blocking) {
                if (cached) {
                  setCurrentEntries([]);
                }
                const folderName =
                  blocking.folderPath.split('/').pop() || blocking.folderPath;
                setFolderLockModal({
                  mode: 'unlock',
                  folderPath: blocking.folderPath,
                  folderName,
                  onUnlocked: () => {
                    void loadDirectoryContents(
                      targetPath,
                      handleOverride,
                      fallbackOverride,
                      {
                        bypassLockCheck: true,
                        dirHandleOverride: dirHandle,
                        skipCache: true,
                      }
                    );
                  },
                });
                return;
              }
            } else {
              if (!probedSet) {
                probedSet = new Set<string>();
                unlockedDiskProbeCacheRef.current.set(activeHandle, probedSet);
              }
              probedSet.add(normalizedTarget);
            }
          }
        }

        const list = await listDirectoryEntries(dirHandle, targetPath, {
          signal: ac.signal,
          nativeMetadata: nativeFolderMetadata(activeHandle, targetPath),
          onPreliminaryEntries: cached
            ? undefined
            : (prelimEntries) => {
                if (seq !== dirLoadSeqRef.current || ac.signal.aborted) return;
                if (loadingTimerRef.current) {
                  clearTimeout(loadingTimerRef.current);
                  loadingTimerRef.current = null;
                }
                setLoadingDir(false);
                setCurrentEntries(prelimEntries);
                setCurrentPath(targetPath);
              },
        });
        if (seq !== dirLoadSeqRef.current || ac.signal.aborted) return;
        setCachedDirectoryEntries(activeHandle, targetPath, list);
        setCurrentEntries(list);
        setCurrentPath(targetPath);
        setIndexedEntries((prev) =>
          prev.length > 0
            ? patchIndexedEntriesForDirectory(prev, targetPath, list)
            : prev
        );
      } catch (err) {
        if (seq !== dirLoadSeqRef.current || ac.signal.aborted) return;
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
    [addToast, persistFolderLocks]
  );

  const contentIndexDirtyRef = useRef(false);

  // Background recursive index for global search, categories & lightweight Web Worker content indexing
  const refreshRecursiveIndex = useCallback(
    async (handle: ExtendedFileSystemDirectoryHandle) => {
      const seq = ++indexSeqRef.current;
      setIndexingTree(true);
      try {
        const all = await indexDirectoryRecursive(handle, {
          metadataFor: isDesktopApp() ? (dirPath) => nativeFolderMetadata(handle, dirPath) : undefined,
          shouldStop: () => seq !== indexSeqRef.current,
        });
        if (seq !== indexSeqRef.current) return;
        setIndexedEntries(all);
        if (workspaceKeyRef.current && workspaceKeyRef.current !== 'default') {
          void saveWorkspaceIndexCache(workspaceKeyRef.current, all);
        }
        if (all.length <= 150) {
          contentIndexDirtyRef.current = false;
          void contentSearchRef.current?.indexEntries(all, workspaceKeyRef.current);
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
      void contentSearchRef.current?.indexEntries(
        indexedEntries,
        workspaceKeyRef.current
      );
    }
  }, [contentIndexing, indexedEntries, searchMode]);

  // Hydrate preferences, favorites, recents, saved workspaces, and persisted session ONCE on startup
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
        savedSession,
        savedProfiles,
        savedOpHistory,
        savedQuickAccess,
      ] = await Promise.all([
        loadPreferences(),
        loadFavorites(),
        loadRecents(),
        deduplicateSavedWorkspaces(),
        loadActiveWorkspaceId(),
        loadRootDirectoryHandle(),
        loadCustomTags(),
        loadSmartFolders(),
        loadActiveSessionState(),
        loadSavedSessionProfiles(),
        loadOperationHistory(),
        loadQuickAccessFolders(),
      ]);

      if (cancelled) return;
      const hydratedUiProfile: UiProfileMode =
        prefs.uiProfile === 'essential' ? 'essential' : 'studio';
      // Mockup layout migration (one-time): the approved reference image is
      // dark + medium icons + details panel open. Saved preferences from the
      // old interface must not hide it on first open of this version; after
      // this runs once, the user's own choices win again.
      const mockupLayoutMigrated =
        window.localStorage.getItem('localdrive:layout-mockup:v2') === '1';
      if (!mockupLayoutMigrated) {
        window.localStorage.setItem('localdrive:layout-mockup:v2', '1');
        window.localStorage.setItem('localdrive:explorer-zoom-level:v1', '3');
        setTheme('dark');
        setViewMode('list');
        setSidebarCollapsed(false);
        setDetailsOpen(true);
        void savePreferences({
          ...prefs,
          theme: 'dark',
          viewMode: 'list',
          sidebarCollapsed: false,
        });
      } else {
        setTheme(normalizeThemeMode(prefs.theme));
        setViewMode(prefs.viewMode);
        setSidebarCollapsed(Boolean(prefs.sidebarCollapsed));
      }
      setUiProfile(hydratedUiProfile);
      setSortField(prefs.sortField);
      setSortDirection(prefs.sortDirection);
      setFavorites(savedFavs);
      setRecents(savedRecents);
      setCustomTags(savedTags);
      setSmartFolders(savedSmartFolders);
      setSessionProfiles(savedProfiles);
      setOperationHistory(savedOpHistory);
      setQuickAccessFolders(savedQuickAccess);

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

      // Reconstruct persisted tabs & split view layout if matching workspaces exist
      const wsById = new Map(wsList.map((w) => [w.id, w]));
      let restoredActiveTab: ExplorerTab | null = null;
      if (savedSession && Array.isArray(savedSession.tabs) && wsList.length > 0) {
        const rawTabs: ExplorerTab[] = [];
        for (const rec of savedSession.tabs) {
          const matchedWs = rec.workspaceId
            ? wsById.get(rec.workspaceId)
            : wsList[0];
          if (!matchedWs) continue;
          const loc: NavLocation = {
            section: rec.section || 'drive',
            path: normalizeFolderPath(rec.path || ''),
            filter: rec.filter || 'all',
            tagId: rec.tagId ?? null,
          };
          rawTabs.push({
            id: rec.id,
            title: rec.title || matchedWs.name,
            workspaceId: matchedWs.id,
            workspaceName: matchedWs.name,
            fallbackTree: null,
            path: loc.path,
            section: loc.section,
            filter: loc.filter,
            tagId: loc.tagId,
            history: [loc],
            historyIdx: 0,
            pinned: Boolean(rec.pinned),
          });
        }
        const validTabs = deduplicateAndOrderTabs(rawTabs);
        if (validTabs.length > 0) {
          restoredActiveTab =
            validTabs.find((t) => t.id === savedSession.activeTabId) ??
            validTabs[0];
          setTabs(validTabs);
          setActiveTabId(restoredActiveTab.id);
          navHistoryRef.current = [...restoredActiveTab.history];
          navIdxRef.current = 0;
          setNavHistoryState([...restoredActiveTab.history]);
          setNavHistoryIdxState(0);
          setActiveSection(restoredActiveTab.section);
          setActiveFilter(restoredActiveTab.filter);
          setActiveTagId(restoredActiveTab.tagId);
          setCurrentPath(restoredActiveTab.path);

          if (savedSession.splitViewOpen) {
            setSplitViewOpen(true);
            setSplitPaneSource(savedSession.splitPaneSource ?? 'local');
            const splitWs =
              savedSession.splitPaneWorkspaceId &&
              wsById.has(savedSession.splitPaneWorkspaceId)
                ? savedSession.splitPaneWorkspaceId
                : restoredActiveTab.workspaceId ?? null;
            setSplitPaneWorkspaceId(splitWs);
            setSplitPanePath(savedSession.splitPanePath || '');
          }
        }
      }

      const chosen =
        (restoredActiveTab?.workspaceId
          ? wsById.get(restoredActiveTab.workspaceId)
          : undefined) ??
        wsList.find((w) => w.id === savedActiveId) ??
        wsList[0] ??
        null;

      if (chosen) {
        const initialPath = restoredActiveTab?.path ?? '';
        setActiveWorkspaceId(chosen.id);
        setRootHandle(chosen.handle);
        const perm = await checkHandlePermission(chosen.handle, 'readwrite');
        if (cancelled) return;
        if (perm === 'granted') {
          setPermissionMode('granted');
          const cachedIndex = await loadWorkspaceIndexCache(chosen.id);
          if (!cancelled && cachedIndex.length > 0) {
            setIndexedEntries(cachedIndex);
          }
          await loadDirectoryContents(initialPath, chosen.handle, null);
          void refreshRecursiveIndex(chosen.handle);
          void refreshTrashItems(chosen.handle);
        } else {
          setPermissionMode(perm === 'denied' ? 'denied' : 'prompt');
        }
      }

      sessionRestoredRef.current = true;
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [loadDirectoryContents, refreshRecursiveIndex, refreshTrashItems]);

  // Auto-persist open tabs & split pane session to IndexedDB (Bloco 1)
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    const persistableTabs: PersistedTabRecord[] = tabs
      .filter((t) => !t.fallbackTree)
      .map((t) => {
        const slicedHistory =
          t.history && t.history.length > 0
            ? t.history.slice(-15)
            : [
                {
                  section: t.section,
                  path: t.path,
                  filter: t.filter,
                  tagId: t.tagId,
                },
              ];
        return {
          id: t.id,
          title: t.title || t.workspaceName || 'Raiz',
          workspaceId: t.workspaceId ?? activeWorkspaceIdRef.current ?? null,
          workspaceName: t.workspaceName ?? rootHandleRef.current?.name ?? null,
          path: t.path,
          section: t.section,
          filter: t.filter,
          tagId: t.tagId,
          history: slicedHistory,
          historyIdx: Math.min(
            Math.max(0, t.historyIdx),
            slicedHistory.length - 1
          ),
          pinned: Boolean(t.pinned),
        };
      });
    if (persistableTabs.length === 0) return;

    const timer = setTimeout(() => {
      const state: WorkspaceSessionState = {
        tabs: persistableTabs,
        activeTabId,
        splitViewOpen,
        splitPaneSource,
        splitPaneWorkspaceId,
        splitPanePath,
        updatedAt: Date.now(),
      };
      void saveActiveSessionState(state);
    }, 260);

    return () => clearTimeout(timer);
  }, [tabs, activeTabId, splitViewOpen, splitPaneSource, splitPaneWorkspaceId, splitPanePath]);

  // Real OS File Sync: FileSystemObserver (recursive/dir) + adaptive polling + focus/visibility (Bloco 2)
  useEffect(() => {
    osWatcherRef.current = null;
    if (
      !osLiveSyncEnabled ||
      !rootHandle ||
      permissionMode !== 'granted' ||
      fallbackTree
    ) {
      return;
    }

    const controller = startOsDirectoryWatcher({
      rootHandle,
      getCurrentPath: () => currentPathRef.current,
      getCurrentEntries: () => currentEntriesRef.current,
      isInternalMutationSuppressed: () =>
        Date.now() - lastInternalMutationAtRef.current < 1600,
      pollIntervalMs: 3000,
      onModeChange: (mode) => {
        setOsWatcherMode(mode);
      },
      onExternalChanges: async (diff, dirPath) => {
        setOsRecentExternalChanges((prev) =>
          [...diff.items, ...prev].slice(0, 20)
        );
        invalidateDirectoryCache(rootHandle, dirPath);
        await loadDirectoryContents(dirPath, rootHandle, null, {
          skipCache: true,
        });
        setSplitRefreshSignal((n) => n + 1);
        void refreshRecursiveIndex(rootHandle);
        void refreshTrashItems(rootHandle);

        publishFsSyncEvent({
          type: 'mutated',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          action: 'modified',
          affectedParentPaths: [dirPath],
        });

        if (osNotifyExternalRef.current && diff.items.length > 0) {
          const parts: string[] = [];
          if (diff.added.length > 0) {
            parts.push(
              `+${diff.added.length} adicionado${diff.added.length > 1 ? 's' : ''}`
            );
          }
          if (diff.modified.length > 0) {
            parts.push(
              `~${diff.modified.length} alterado${diff.modified.length > 1 ? 's' : ''}`
            );
          }
          if (diff.removed.length > 0) {
            parts.push(
              `−${diff.removed.length} removido${diff.removed.length > 1 ? 's' : ''}`
            );
          }
          const previewNames = diff.items
            .slice(0, 2)
            .map((i) => i.name)
            .join(', ');
          addToast({
            type: 'info',
            title: 'Sincronizado com o sistema operacional',
            description: `${parts.join(' · ')}${previewNames ? ` (${previewNames}${diff.items.length > 2 ? '…' : ''})` : ''}`,
          });
        }
      },
      onExternalSubtreeActivity: async (relativePaths) => {
        setSplitRefreshSignal((n) => n + 1);
        void refreshRecursiveIndex(rootHandle);
        void refreshTrashItems(rootHandle);
        const affectedParents = Array.from(
          new Set(
            relativePaths.map((p) => {
              const idx = p.lastIndexOf('/');
              return idx === -1 ? '' : p.slice(0, idx);
            })
          )
        );
        publishFsSyncEvent({
          type: 'mutated',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          action: 'modified',
          affectedParentPaths:
            affectedParents.length > 0 ? affectedParents : ['*'],
        });
      },
    });

    osWatcherRef.current = controller;
    return () => {
      controller.stop();
      if (osWatcherRef.current === controller) {
        osWatcherRef.current = null;
      }
    };
  }, [
    addToast,
    fallbackTree,
    loadDirectoryContents,
    osLiveSyncEnabled,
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

  // Helper: Focus an existing tab for (workspaceId, path) or open/reuse an unpinned tab without duplicating across HDs
  const focusOrOpenWorkspaceTab = useCallback(
    (
      wsId: string,
      wsName: string,
      targetPath = '',
      opts?: { preferNewTab?: boolean }
    ) => {
      const normPath = normalizeFolderPath(targetPath);
      const loc: NavLocation = {
        section: 'drive',
        path: normPath,
        filter: 'all',
        tagId: null,
      };
      const title = normPath
        ? normPath.split('/').filter(Boolean).pop() || normPath
        : wsName;

      const currentTabs = tabsRef.current;
      const exactMatch = currentTabs.find(
        (t) =>
          !t.fallbackTree &&
          t.workspaceId === wsId &&
          t.section === 'drive' &&
          normalizeFolderPath(t.path) === normPath
      );

      if (exactMatch) {
        setActiveTabId(exactMatch.id);
        resetOnlyNavStack(normPath);
        return exactMatch.id;
      }

      const activeTab = currentTabs.find((t) => t.id === activeTabIdRef.current);
      // Reuse active unpinned tab only when switching in-place (not explicitly opening in a new tab)
      // AND when the active tab has no workspace yet or belongs to the same workspace
      if (
        !opts?.preferNewTab &&
        activeTab &&
        !activeTab.pinned &&
        !activeTab.fallbackTree &&
        (!activeTab.workspaceId || activeTab.workspaceId === wsId)
      ) {
        setTabs((prev) =>
          deduplicateAndOrderTabs(
            prev.map((t) =>
              t.id === activeTab.id
                ? {
                    ...t,
                    title,
                    workspaceId: wsId,
                    workspaceName: wsName,
                    fallbackTree: null,
                    path: normPath,
                    section: 'drive',
                    filter: 'all',
                    tagId: null,
                    history: [loc],
                    historyIdx: 0,
                  }
                : t
            )
          )
        );
        resetOnlyNavStack(normPath);
        return activeTab.id;
      }

      const newId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const newTab: ExplorerTab = {
        id: newId,
        title,
        workspaceId: wsId,
        workspaceName: wsName,
        fallbackTree: null,
        path: normPath,
        section: 'drive',
        filter: 'all',
        tagId: null,
        history: [loc],
        historyIdx: 0,
      };
      setTabs((prev) => deduplicateAndOrderTabs([...prev, newTab]));
      setActiveTabId(newId);
      resetOnlyNavStack(normPath);
      return newId;
    },
    [deduplicateAndOrderTabs, resetOnlyNavStack]
  );

  // Connect local folder via File System Access API (deduplicated across HDs)
  const handleConnectLocalFolder = async () => {
    if (!fsApiSupported) {
      addToast({
        type: 'warning',
        title: 'API direta indisponível neste navegador',
        description:
          'Abrindo a pasta em modo cópia.',
      });
      fallbackDirInputRef.current?.click();
      return;
    }

    try {
      const { handle, permission } = await pickLocalDirectory();
      const existingWorkspaces = await deduplicateSavedWorkspaces();
      const overlap = await resolveWorkspaceOverlap(handle, existingWorkspaces);

      let targetWs: WorkspaceRecord;
      let targetPath = '';
      let noticeToast: { title: string; description: string } | null = null;

      if (overlap.kind === 'same') {
        targetWs = await upsertWorkspace(handle);
        noticeToast = {
          title: 'Pasta já conectada',
          description: `"${targetWs.name}" já estava conectada — alternando para ela sem duplicar HDs.`,
        };
      } else if (overlap.kind === 'child-of-existing') {
        targetWs = overlap.workspace;
        targetPath = normalizeFolderPath(overlap.relativePath);
        noticeToast = {
          title: 'Pasta já existe no HD conectado',
          description: `Abrindo "${targetPath}" dentro de "${targetWs.name}" para evitar pastas duplicadas entre HDs.`,
        };
      } else if (overlap.kind === 'parent-of-existing') {
        targetWs = await upsertWorkspace(handle);
        const childMap = new Map(
          overlap.children.map((c) => [c.workspace.id, c.relativePath])
        );
        for (const child of overlap.children) {
          await removeWorkspace(child.workspace.id);
        }
        // Remap any open tabs that pointed to child workspaces into the parent HD
        setTabs((prev) =>
          deduplicateAndOrderTabs(
            prev.map((tab) => {
              if (!tab.workspaceId || !childMap.has(tab.workspaceId)) return tab;
              const prefix = normalizeFolderPath(
                childMap.get(tab.workspaceId) || ''
              );
              const sub = normalizeFolderPath(tab.path);
              const combined = prefix && sub ? `${prefix}/${sub}` : prefix || sub;
              const leaf =
                combined.split('/').filter(Boolean).pop() || targetWs.name;
              return {
                ...tab,
                workspaceId: targetWs.id,
                workspaceName: targetWs.name,
                path: combined,
                title: leaf,
              };
            })
          )
        );
        noticeToast = {
          title: 'Pastas unificadas no HD principal',
          description: `"${targetWs.name}" incorporou ${overlap.children.length} ${overlap.children.length === 1 ? 'subpasta já conectada' : 'subpastas já conectadas'} sem duplicação.`,
        };
      } else {
        targetWs = await upsertWorkspace(handle);
      }

      const updatedWorkspaces = await deduplicateSavedWorkspaces();
      await saveActiveWorkspaceId(targetWs.id);
      await saveRootDirectoryHandle(targetWs.handle);

      setWorkspaces(updatedWorkspaces);
      const tabId = focusOrOpenWorkspaceTab(
        targetWs.id,
        targetWs.name,
        targetPath
      );
      publishFsSyncEvent({
        type: 'workspace-connected',
        sourceTabId: tabId,
        workspaceId: targetWs.id,
        workspaceName: targetWs.name,
      });
      setActiveWorkspaceId(targetWs.id);
      setFallbackTree(null);
      setRootHandle(targetWs.handle);
      setCurrentPath(targetPath);
      setActiveSection('drive');
      setActiveFilter('all');
      setActiveTagId(null);
      setSearchQuery('');
      setSelectedPaths(new Set());
      setFocusedEntryPath(null);

      let activePerm =
        overlap.kind === 'child-of-existing'
          ? await checkHandlePermission(targetWs.handle, 'readwrite')
          : permission;
      if (activePerm !== 'granted') {
        activePerm = await requestHandlePermission(targetWs.handle, 'readwrite');
      }

      if (activePerm === 'granted') {
        setPermissionMode('granted');
        await loadDirectoryContents(targetPath, targetWs.handle, null);
        void refreshRecursiveIndex(targetWs.handle);
        void refreshTrashItems(targetWs.handle);
        addToast({
          type: noticeToast ? 'info' : 'success',
          title: noticeToast ? noticeToast.title : 'Pasta local conectada',
          description: noticeToast
            ? noticeToast.description
            : `Operando diretamente em "${targetWs.name}" com leitura e escrita.`,
        });
      } else {
        setPermissionMode(activePerm === 'denied' ? 'denied' : 'prompt');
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
            'O navegador bloqueou o acesso direto à pasta nesta janela. Abra a pasta em modo cópia.',
          action: {
            label: 'Abrir em modo cópia',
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
            : 'Tente de novo ou abra a pasta em modo cópia.',
      });
    }
  };

  // Switch between saved local workspaces without duplicating tabs or wiping pinned tabs
  const handleSelectWorkspace = async (ws: WorkspaceRecord) => {
    const existingTab = tabsRef.current.find(
      (t) =>
        !t.fallbackTree &&
        t.workspaceId === ws.id &&
        t.section === 'drive' &&
        normalizeFolderPath(t.path) === ''
    );
    const anyTabForWs =
      existingTab ??
      tabsRef.current.find((t) => !t.fallbackTree && t.workspaceId === ws.id);

    const targetPath = anyTabForWs ? normalizeFolderPath(anyTabForWs.path) : '';
    if (anyTabForWs) {
      setActiveTabId(anyTabForWs.id);
      resetOnlyNavStack(targetPath);
    } else {
      focusOrOpenWorkspaceTab(ws.id, ws.name, '');
    }

    setFallbackTree(null);
    setActiveWorkspaceId(ws.id);
    setRootHandle(ws.handle);
    setCurrentPath(targetPath);
    setActiveSection(anyTabForWs?.section ?? 'drive');
    setActiveFilter(anyTabForWs?.filter ?? 'all');
    setActiveTagId(anyTabForWs?.tagId ?? null);
    setSearchQuery('');
    setSelectedPaths(new Set());
    setFocusedEntryPath(null);
    await saveActiveWorkspaceId(ws.id);
    await saveRootDirectoryHandle(ws.handle);
    await upsertWorkspace(ws.handle);
    setWorkspaces(await deduplicateSavedWorkspaces());

    let perm = await checkHandlePermission(ws.handle, 'readwrite');
    if (perm !== 'granted') {
      perm = await requestHandlePermission(ws.handle, 'readwrite');
    }
    if (perm === 'granted') {
      setPermissionMode('granted');
      const cachedIndex = await loadWorkspaceIndexCache(ws.id);
      if (cachedIndex.length > 0) {
        setIndexedEntries(cachedIndex);
      }
      await loadDirectoryContents(targetPath, ws.handle, null);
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
    setTabs((prev) => {
      const kept = prev.filter((t) => t.workspaceId !== workspaceId);
      return kept.length > 0 ? kept : prev;
    });

    if (activeWorkspaceId === workspaceId) {
      if (remaining.length > 0) {
        void handleSelectWorkspace(remaining[0]);
      } else {
        setActiveWorkspaceId(null);
        setRootHandle(null);
        setCurrentEntries([]);
        setIndexedEntries([]);
        setTrashItems([]);
        setUndoStack([]);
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
          'Conceda permissão quando solicitado pelo navegador ou abra a pasta em modo cópia.',
      });
    }
  };

  // Fallback <input type="file" webkitdirectory> handler
  const handleFallbackInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) {
      fallbackOpenInNewTabRef.current = false;
      return;
    }

    const openInNewTab = fallbackOpenInNewTabRef.current && Boolean(rootName);
    fallbackOpenInNewTabRef.current = false;

    const tree = buildFallbackTreeFromFiles(fileList);
    e.target.value = '';

    setRootHandle(null);
    setActiveWorkspaceId(null);
    setFallbackTree(tree);
    setTrashItems([]);
    setUndoStack([]);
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
    void contentSearchRef.current?.indexEntries(tree.allEntries, tree.rootName);

    if (openInNewTab) {
      const newId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const newLoc: NavLocation = {
        section: 'drive',
        path: '',
        filter: 'all',
        tagId: null,
      };
      const newTab: ExplorerTab = {
        id: newId,
        title: tree.rootName,
        workspaceId: null,
        workspaceName: tree.rootName,
        fallbackTree: tree,
        section: 'drive',
        path: '',
        filter: 'all',
        tagId: null,
        history: [newLoc],
        historyIdx: 0,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newId);
    }

    addToast({
      type: 'info',
      title: openInNewTab
        ? `Nova aba aberta: "${tree.rootName}"`
        : 'Pasta aberta em modo cópia',
      description: (() => {
        const n = tree.allEntries.filter((x) => x.kind === 'file').length;
        return `${n} ${n === 1 ? 'arquivo pronto' : 'arquivos prontos'}. Salvar baixa uma cópia com as alterações.`;
      })(),
    });
  };

  // Import external OS files dragged onto explorer
  const handleImportExternalFiles = useCallback(
    async (files: File[], targetDirPathOverride?: string) => {
      if (files.length === 0) return;

      const destPath = targetDirPathOverride ?? currentPath;
      const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
      const totalItems = files.length;
      const taskTitle =
        totalItems === 1
          ? `Importando ${files[0].name}`
          : `Importando ${totalItems} arquivos`;

      if (rootHandle && permissionMode === 'granted') {
        const { taskId, signal, pauseController } = createTask(taskTitle, true, true);
        updateTask(taskId, {
          progress: 0,
          bytesTransferred: 0,
          totalBytes,
          completedItems: 0,
          totalItems,
          currentItemName: files[0].name,
        });

        try {
          const targetDir = await resolveDirectoryByPath(rootHandle, destPath);
          const { imported, failed, aborted } =
            await importExternalFilesToDirectory(targetDir, destPath, files, {
              signal,
              pauseController,
              verifyIntegrity: verifyTransfersIntegrity,
              onProgress: (info: FileTransferProgress) => {
                const pct =
                  info.totalBytes > 0
                    ? Math.round((info.bytesTransferred / info.totalBytes) * 100)
                    : Math.round(
                        (info.completedItems / Math.max(1, info.totalItems)) * 100
                      );
                updateTaskThrottled(
                  taskId,
                  {
                    progress: Math.min(99, pct),
                    bytesTransferred: info.bytesTransferred,
                    totalBytes: info.totalBytes,
                    speedBps: info.speedBps,
                    etaSeconds: info.etaSeconds,
                    completedItems: info.completedItems,
                    totalItems: info.totalItems,
                    currentItemName: info.currentItemName,
                  },
                  info.completedItems === info.totalItems
                );
              },
            });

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
          }

          if (aborted) {
            updateTask(taskId, {
              status: 'cancelled',
              detail: `${imported.length}/${totalItems} transferido(s) antes do cancelamento`,
            });
            addToast({
              type: 'info',
              title: 'Importação cancelada',
              description:
                imported.length > 0
                  ? `${imported.length} arquivo(s) já gravado(s) foram mantidos.`
                  : 'Nenhum arquivo foi gravado.',
            });
            return;
          }

          if (imported.length > 0) {
            const actualBytes = imported.reduce((sum, imp) => sum + imp.size, 0);
            updateTask(taskId, {
              status: 'done',
              progress: 100,
              verified: verifyTransfersIntegrity && failed.length === 0,
              bytesTransferred: actualBytes,
              totalBytes: actualBytes,
              completedItems: imported.length,
              totalItems,
              currentItemName: undefined,
              detail:
                failed.length > 0
                  ? `${imported.length} gravado(s), ${failed.length} falha(s)`
                  : `${imported.length} ${imported.length === 1 ? 'arquivo gravado' : 'arquivos gravados'} (${formatBytes(actualBytes)})`,
            });
            addToast({
              type: failed.length > 0 ? 'warning' : 'success',
              title:
                imported.length === 1
                  ? 'Arquivo importado para o HD local'
                  : `${imported.length} arquivos importados para o HD local`,
              description:
                failed.length > 0
                  ? `${failed.length} falha(s) durante a importação.`
                  : `Gravados em "${destPath || rootHandle.name}".`,
            });
          } else if (failed.length > 0) {
            updateTask(taskId, {
              status: 'error',
              detail: failed[0].error,
            });
            addToast({
              type: 'error',
              title: 'Falha ao importar arquivos',
              description: failed[0].error,
            });
          }
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Permissão negada ou erro de disco.';
          updateTask(taskId, { status: 'error', detail: msg });
          addToast({
            type: 'error',
            title: 'Erro ao importar arquivos externos',
            description: msg,
          });
        }
        return;
      }

      if (fallbackTree && permissionMode === 'fallback') {
        const { taskId, signal } = createTask(taskTitle, true);
        const startedAt = performance.now();
        let bytesTransferred = 0;
        const nextDirs = new Map(fallbackTree.directories);
        const targetList = [...(nextDirs.get(destPath) ?? [])];
        const nextAll = [...fallbackTree.allEntries];
        const addedEntries: LocalEntry[] = [];

        for (let i = 0; i < files.length; i++) {
          if (signal.aborted) break;
          const file = files[i];
          const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
          updateTaskThrottled(
            taskId,
            {
              progress:
                totalBytes > 0
                  ? Math.round((bytesTransferred / totalBytes) * 100)
                  : Math.round((i / totalItems) * 100),
              bytesTransferred,
              totalBytes,
              speedBps: bytesTransferred / elapsedSec,
              completedItems: i,
              totalItems,
              currentItemName: file.name,
            },
            i === 0
          );

          const path = destPath ? `${destPath}/${file.name}` : file.name;
          const { category, editorKind } = classifyFile(file.name, 'file');
          const entry: LocalEntry = {
            path,
            parentPath: destPath,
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
          bytesTransferred += file.size;
          if (i < files.length - 1) {
            await new Promise<void>((r) => setTimeout(r, 0));
          }
        }

        if (addedEntries.length > 0) {
          nextDirs.set(destPath, targetList);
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
            recordFileActivity(
              entry.path,
              'created',
              `Adicionado à sessão (${formatBytes(entry.size)})`
            );
          }
        }

        if (signal.aborted) {
          updateTask(taskId, {
            status: 'cancelled',
            detail: `${addedEntries.length}/${totalItems} adicionado(s) antes do cancelamento`,
          });
          return;
        }

        updateTask(taskId, {
          status: 'done',
          progress: 100,
          bytesTransferred: totalBytes,
          totalBytes,
          completedItems: addedEntries.length,
          totalItems,
          currentItemName: undefined,
          detail: `${addedEntries.length} ${addedEntries.length === 1 ? 'arquivo adicionado' : 'arquivos adicionados'} (${formatBytes(totalBytes)})`,
        });

        addToast({
          type: 'info',
          title: `${addedEntries.length} ${addedEntries.length === 1 ? 'arquivo adicionado' : 'arquivos adicionados'} à sessão`,
          description: 'Modo cópia: salvar baixa um arquivo novo com as alterações.',
        });
      }
    },
    [
      addToast,
      createTask,
      currentPath,
      fallbackTree,
      loadDirectoryContents,
      permissionMode,
      recordFileActivity,
      refreshRecursiveIndex,
      rootHandle,
      updateTask,
      updateTaskThrottled,
    ]
  );

  // Import an external OS folder (preserving nested subfolders) into active directory
  const handleImportExternalFolder = useCallback(
    async (files: File[], targetDirPathOverride?: string) => {
      if (files.length === 0) return;

      const destPath = targetDirPathOverride ?? currentPath;
      const validFiles = files.filter(
        (f) => f.name !== '.DS_Store' && f.name !== 'Thumbs.db'
      );
      if (validFiles.length === 0) return;

      const firstRel =
        (validFiles[0] as File & { webkitRelativePath?: string })
          .webkitRelativePath || validFiles[0].name;
      const inferredFolderName = firstRel.includes('/')
        ? firstRel.split('/')[0]
        : 'Pasta externa';
      const totalBytes = validFiles.reduce((sum, f) => sum + f.size, 0);
      const totalItems = validFiles.length;

      if (rootHandle && permissionMode === 'granted') {
        const { taskId, signal, pauseController } = createTask(
          `Importando pasta "${inferredFolderName}"`,
          true,
          true
        );
        updateTask(taskId, {
          progress: 0,
          bytesTransferred: 0,
          totalBytes,
          completedItems: 0,
          totalItems,
          currentItemName: validFiles[0].name,
        });

        try {
          const targetDir = await resolveDirectoryByPath(rootHandle, destPath);
          const { importedCount, folderName, failed, aborted } =
            await importExternalFolderToDirectory(targetDir, destPath, files, {
              signal,
              pauseController,
              verifyIntegrity: verifyTransfersIntegrity,
              onProgress: (info: FileTransferProgress) => {
                const pct =
                  info.totalBytes > 0
                    ? Math.round((info.bytesTransferred / info.totalBytes) * 100)
                    : Math.round(
                        (info.completedItems / Math.max(1, info.totalItems)) * 100
                      );
                updateTaskThrottled(
                  taskId,
                  {
                    progress: Math.min(99, pct),
                    bytesTransferred: info.bytesTransferred,
                    totalBytes: info.totalBytes,
                    speedBps: info.speedBps,
                    etaSeconds: info.etaSeconds,
                    completedItems: info.completedItems,
                    totalItems: info.totalItems,
                    currentItemName: info.currentItemName,
                  },
                  info.completedItems === info.totalItems
                );
              },
            });

          await loadDirectoryContents(currentPath);
          void refreshRecursiveIndex(rootHandle);

          if (aborted) {
            updateTask(taskId, {
              status: 'cancelled',
              detail: `${importedCount}/${totalItems} arquivo(s) gravado(s) antes do cancelamento`,
            });
            addToast({
              type: 'info',
              title: 'Importação de pasta cancelada',
              description: `${importedCount} arquivo(s) gravado(s) antes da interrupção.`,
            });
            return;
          }

          if (importedCount > 0) {
            updateTask(taskId, {
              status: 'done',
              progress: 100,
              verified: verifyTransfersIntegrity && failed.length === 0,
              bytesTransferred: totalBytes,
              totalBytes,
              completedItems: importedCount,
              totalItems,
              currentItemName: undefined,
              detail:
                failed.length > 0
                  ? `${importedCount} arquivo(s), ${failed.length} falha(s)`
                  : `${importedCount} arquivo(s) em "${folderName}" (${formatBytes(totalBytes)})`,
            });
            addToast({
              type: failed.length > 0 ? 'warning' : 'success',
              title: `Pasta "${folderName}" carregada no HD local`,
              description:
                failed.length > 0
                  ? `${importedCount} arquivo(s) gravado(s), ${failed.length} falha(s).`
                  : `${importedCount} ${importedCount === 1 ? 'arquivo gravado' : 'arquivos gravados'} em "${destPath || rootHandle.name}".`,
            });
          } else if (failed.length > 0) {
            updateTask(taskId, { status: 'error', detail: failed[0].error });
            addToast({
              type: 'error',
              title: 'Falha ao carregar pasta',
              description: failed[0].error,
            });
          }
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Permissão negada ou erro ao gravar no disco.';
          updateTask(taskId, { status: 'error', detail: msg });
          addToast({
            type: 'error',
            title: 'Erro ao carregar pasta externa',
            description: msg,
          });
        }
        return;
      }

      if (fallbackTree && permissionMode === 'fallback') {
        const { taskId, signal } = createTask(
          `Importando pasta "${inferredFolderName}"`,
          true
        );
        const startedAt = performance.now();
        let bytesTransferred = 0;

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
          let running = destPath;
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

        for (let i = 0; i < validFiles.length; i++) {
          if (signal.aborted) break;
          const file = validFiles[i];
          const rel =
            (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
            file.name;
          const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
          updateTaskThrottled(
            taskId,
            {
              progress:
                totalBytes > 0
                  ? Math.round((bytesTransferred / totalBytes) * 100)
                  : Math.round((i / totalItems) * 100),
              bytesTransferred,
              totalBytes,
              speedBps: bytesTransferred / elapsedSec,
              completedItems: i,
              totalItems,
              currentItemName: rel,
            },
            i === 0
          );

          const parts = rel.split('/').filter(Boolean);
          const fileName = parts.pop() || file.name;
          const subDirRel = parts.join('/');
          if (subDirRel) {
            registerFallbackFolderChain(subDirRel);
          }
          const parent = subDirRel
            ? destPath
              ? `${destPath}/${subDirRel}`
              : subDirRel
            : destPath;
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
          bytesTransferred += file.size;
          if (i < validFiles.length - 1) {
            await new Promise<void>((r) => setTimeout(r, 0));
          }
        }

        if (addedEntries.length > 0) {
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
        }

        if (signal.aborted) {
          updateTask(taskId, {
            status: 'cancelled',
            detail: `${addedEntries.length}/${totalItems} adicionado(s) antes do cancelamento`,
          });
          return;
        }

        updateTask(taskId, {
          status: 'done',
          progress: 100,
          bytesTransferred: totalBytes,
          totalBytes,
          completedItems: addedEntries.length,
          totalItems,
          currentItemName: undefined,
          detail: `${addedEntries.length} arquivo(s) adicionados (${formatBytes(totalBytes)})`,
        });

        addToast({
          type: 'info',
          title: `Pasta adicionada à sessão (${addedEntries.length} arquivos)`,
          description: 'Modo cópia: salvar baixa um arquivo novo com as alterações.',
        });
      }
    },
    [
      addToast,
      createTask,
      currentPath,
      fallbackTree,
      loadDirectoryContents,
      permissionMode,
      refreshRecursiveIndex,
      rootHandle,
      updateTask,
      updateTaskThrottled,
    ]
  );

  // Dropped items that arrived empty: wait for the archive tool (it may be
  // asking for a password) instead of writing 0-byte files.
  const rootAtDropRef = useRef(rootHandle);
  rootAtDropRef.current = rootHandle;

  const followHeldDrops = useCallback(
    async (
      held: HeldEmptyDrop[],
      importRecovered: (files: File[], folderFiles: File[]) => Promise<void>
    ) => {
      if (held.length === 0) return;
      const rootAtDrop = rootAtDropRef.current;
      const label = held.length === 1 ? `"${held[0].name}"` : `${held.length} arquivos`;
      const creatable = held.filter((h) => h.emptyFile);
      const giveUp = new AbortController();

      const importSplit = async (items: { file: File; relativePath?: string }[]) => {
        if (rootAtDropRef.current !== rootAtDrop) {
          addToast({
            type: 'warning',
            title: 'A pasta aberta mudou',
            description: `Solte ${label} de novo: nada foi gravado.`,
          });
          return;
        }
        await importRecovered(
          items.filter((i) => !i.relativePath).map((i) => i.file),
          items.filter((i) => i.relativePath).map((i) => i.file)
        );
      };

      const createAction =
        creatable.length > 0
          ? {
              label: 'Criar vazio assim mesmo',
              onClick: () => {
                giveUp.abort();
                void importSplit(
                  creatable.map((h) => ({ file: h.emptyFile as File, relativePath: h.relativePath }))
                );
              },
            }
          : undefined;

      const warnEmpty = (description: string) =>
        addToast({
          type: 'warning',
          title: `${label} ${held.length === 1 ? 'chegou vazio' : 'chegaram vazios'}`,
          description,
          action: createAction,
          durationMs: 20_000,
        });

      if (!held.some((h) => h.canReread)) {
        warnEmpty('Nada foi gravado. Extraia o conteúdo para uma pasta antes de arrastar.');
        return;
      }

      const { taskId, signal } = createTask(`Aguardando o conteúdo de ${label}`, true);
      signal.addEventListener('abort', () => giveUp.abort());
      updateTask(taskId, {
        detail: 'Se o WinRAR ou o 7-Zip pedir a senha, digite-a.',
      });
      warnEmpty(
        'Ainda sem conteúdo. Se o WinRAR ou o 7-Zip pedir a senha, digite-a: o programa espera até 90 segundos.'
      );

      const { recovered, stillEmpty } = await waitForHeldDrops(held, { signal: giveUp.signal });
      if (giveUp.signal.aborted) {
        updateTask(taskId, { status: 'cancelled', detail: 'Espera encerrada.' });
        return;
      }
      if (recovered.length > 0) await importSplit(recovered);
      if (stillEmpty.length === 0) {
        updateTask(taskId, { status: 'done', progress: 100, detail: 'Conteúdo recebido.' });
        return;
      }
      updateTask(taskId, {
        status: 'error',
        detail: `${stillEmpty.length} continuou sem conteúdo; nada foi gravado para ele.`,
      });
      warnEmpty(
        'O compactador não entregou o conteúdo. Para arquivo com senha, abra o .zip/.rar dentro do programa e use "Extrair com senha".'
      );
    },
    [addToast, createTask, updateTask]
  );

  // Resolve and import external OS drag-and-drop payloads (supports WinRAR/7-Zip delayed
  // extraction, local %TEMP% recovery, dragged folders, and prevents silent 0-byte ghost files)
  const handleImportExternalDrop = useCallback(
    async (payload: CapturedExternalDrop, targetDirPathOverride?: string) => {
      if (payload.items.length === 0) return;
      // Fixed now: the user may browse elsewhere while we wait for content.
      const destPath = targetDirPathOverride ?? currentPath;

      const resolved = await resolveExternalDropPayload(payload, {
        recoverTempFile: recoverExternalTempFile,
      });

      if (resolved.files.length > 0) {
        await importHandlersRef.current.files(resolved.files, destPath);
      }

      if (resolved.folderFiles.length > 0) {
        await importHandlersRef.current.folder(resolved.folderFiles, destPath);
      }

      await followHeldDrops(resolved.held, async (files, folderFiles) => {
        if (files.length > 0) await importHandlersRef.current.files(files, destPath);
        if (folderFiles.length > 0) await importHandlersRef.current.folder(folderFiles, destPath);
      });
    },
    [currentPath, followHeldDrops]
  );
  const importHandlersRef = useRef({
    files: handleImportExternalFiles,
    folder: handleImportExternalFolder,
  });
  importHandlersRef.current = {
    files: handleImportExternalFiles,
    folder: handleImportExternalFolder,
  };

  // Open folder or file
  const rememberRecent = useCallback((resolvedEntry: LocalEntry) => {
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
  }, []);

  const handleOpenEntry = useCallback(
    async (
      entry: LocalEntry,
      opts?: { autoPlay?: boolean; seekTime?: number | null; inViewer?: boolean }
    ) => {
      if (
        requestUnlockIfLocked(entry.path, () => {
          void handleOpenEntry(entry, opts);
        })
      ) {
        return;
      }

      if (entry.kind === 'directory') {
        setActiveSection('drive');
        setActiveFilter('all');
        setSearchQuery('');
        const dirHandleOverride =
          entry.handle && entry.handle.kind === 'directory'
            ? (entry.handle as ExtendedFileSystemDirectoryHandle)
            : undefined;
        await loadDirectoryContents(entry.path, undefined, undefined, {
          dirHandleOverride,
        });
        return;
      }

      let resolvedEntry = entry;
      if (
        !entry.handle &&
        !entry.fallbackFile &&
        entry.path.startsWith('gdrive://') &&
        gdriveTokenRef.current
      ) {
        const driveFile = driveSiblingFilesRef.current.get(entry.path);
        if (driveFile) {
          try {
            const mat = await materializeDriveFileAsLocalEntry(
              gdriveTokenRef.current,
              driveFile,
              'Google Drive'
            );
            resolvedEntry = mat.entry;
            gdrive.registerDriveOrigin(mat.entry.path, {
              driveFile,
              exportedFromWorkspace: mat.exportedFromWorkspace,
              parentFolderId: driveFile.parents?.[0] || 'root',
            });
          } catch {
            addToast({
              type: 'error',
              title: 'Não foi possível abrir o arquivo do Google Drive',
            });
            return;
          }
        }
      }
      if (!resolvedEntry.handle && !resolvedEntry.fallbackFile && rootHandle && !resolvedEntry.path.startsWith('gdrive://')) {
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

      if (isVideoExtension(resolvedEntry.extension) && !opts?.inViewer) {
        // The same queue as the viewer's: a series goes on season after season.
        const queue = buildMediaQueue(resolvedEntry, 'video');
        if (await playInPlayerWindow(resolvedEntry, queue, workspaceKey, opts?.seekTime)) {
          rememberRecent(resolvedEntry);
          return;
        }
      }

      if (isVideoExtension(resolvedEntry.extension)) {
        // The video plays inside the program: the music gives way, exactly
        // as it did when the player window opened.
        silenceForPlayerRef.current();
        // Opening a video means watching it: play on load unless the caller
        // explicitly asked for a paused viewer. (The grid double-click passes
        // no opts, and the viewer only plays when autoPlay is set.)
        setMediaLaunchOpts({ autoPlay: true, ...opts });
      } else if (isAudioExtension(resolvedEntry.extension)) {
        const audioQueue = buildMediaQueue(resolvedEntry, 'audio');
        musicControls.playTrack(resolvedEntry, audioQueue, {
          autoPlay: opts?.autoPlay ?? true,
        });
        setMediaLaunchOpts(opts ?? {});
      } else {
        setMediaLaunchOpts({});
      }

      setOpenEntry(resolvedEntry);
      setOpenEditorTabs((prev) => upsertEditorTab(prev, resolvedEntry));

      rememberRecent(resolvedEntry);
    },
    [
      addToast,
      buildMediaQueue,
      loadDirectoryContents,
      musicControls,
      playInPlayerWindow,
      rememberRecent,
      requestUnlockIfLocked,
      rootHandle,
      workspaceKey,
    ]
  );

  handleOpenEntryRef.current = handleOpenEntry;

  const handleOpenSideBySide = useCallback(
    async (left: LocalEntry, right: LocalEntry) => {
      if (left.kind !== 'file' || right.kind !== 'file') return;
      setOpenHistoryOnMount(false);
      setOpenSplitPickerOnMount(false);
      setMediaLaunchOpts({});
      setSplitEditorEntry(right);
      setOpenEditorTabs((prev) => {
        const next = [...prev];
        for (const item of [left, right]) {
          const idx = next.findIndex((t) => t.path === item.path);
          if (idx >= 0) next[idx] = item;
          else next.push(item);
        }
        return next.slice(-12);
      });
      await handleOpenEntry(left);
    },
    [handleOpenEntry]
  );

  const handleOpenEntrySideBySide = useCallback(
    async (entry: LocalEntry) => {
      if (entry.kind !== 'file') return;
      const otherTab = openEditorTabs.find(
        (t) => t.kind === 'file' && t.path !== entry.path
      );
      if (otherTab) {
        await handleOpenSideBySide(otherTab, entry);
        return;
      }
      setOpenHistoryOnMount(false);
      setSplitEditorEntry(null);
      setOpenSplitPickerOnMount(true);
      await handleOpenEntry(entry);
    },
    [handleOpenEntry, handleOpenSideBySide, openEditorTabs]
  );

  const handleSwapSplitEntries = useCallback(() => {
    if (!openEntry || !splitEditorEntry) return;
    const prevLeft = openEntry;
    const prevRight = splitEditorEntry;
    setOpenEntry(prevRight);
    setSplitEditorEntry(prevLeft);
  }, [openEntry, splitEditorEntry]);

  // Toggle favorite
  const handleToggleFavorite = useCallback(
    (entry: LocalEntry) => {
      const existed = favorites.includes(entry.path);
      setFavorites((prev) => {
        const next = toggleFavoritePath(prev, entry.path);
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
    const { taskId } = createTask(`Criando pasta "${folderName}"`, false);
    updateTask(taskId, { progress: 35, currentItemName: folderName });
    try {
      const targetDir = await resolveDirectoryByPath(rootHandle, currentPath);
      const created = await createFolderInDirectory(
        targetDir,
        currentPath,
        folderName
      );
      recordFileActivity(created.path, 'created', 'Pasta criada no HD local');
      setCreatingFolder(false);
      await loadDirectoryContents(currentPath);
      void refreshRecursiveIndex(rootHandle);
      publishFsSyncEvent({
        type: 'mutated',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        action: 'created',
        affectedParentPaths: [currentPath],
      });
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        currentItemName: undefined,
        detail: `Criada em "${currentPath || rootHandle.name}"`,
      });
      addToast({
        type: 'success',
        title: 'Pasta criada no HD local',
        description: `A pasta "${folderName}" foi criada.`,
      });
    } catch (err) {
      updateTask(taskId, {
        status: 'error',
        detail: err instanceof Error ? err.message : 'Falha ao criar pasta.',
      });
      throw err;
    }
  };

  // Create multiple (and nested) folders at once in active local HD directory
  const handleCreateFoldersBatch = async (folderPaths: string[]) => {
    if (!rootHandle || permissionMode !== 'granted' || folderPaths.length === 0) return;
    const { taskId } = createTask(
      `Criando ${folderPaths.length} ${folderPaths.length === 1 ? 'pasta' : 'pastas'}`,
      false
    );
    try {
      const baseDir = await resolveDirectoryByPath(rootHandle, currentPath);
      let createdCount = 0;
      for (let i = 0; i < folderPaths.length; i++) {
        const relPath = folderPaths[i];
        updateTask(taskId, {
          progress: Math.round(((i + 1) / folderPaths.length) * 90),
          currentItemName: relPath,
        });
        const segments = relPath.split('/').filter(Boolean);
        let curDir = baseDir;
        let curRel = currentPath;
        for (const seg of segments) {
          curDir = await curDir.getDirectoryHandle(seg, { create: true });
          curRel = curRel ? `${curRel}/${seg}` : seg;
        }
        recordFileActivity(curRel, 'created', 'Pasta criada em lote no HD local');
        createdCount += 1;
      }
      setCreatingFolder(false);
      await loadDirectoryContents(currentPath);
      void refreshRecursiveIndex(rootHandle);
      publishFsSyncEvent({
        type: 'mutated',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        action: 'created',
        affectedParentPaths: [currentPath],
      });
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        currentItemName: undefined,
        detail: `${createdCount} ${createdCount === 1 ? 'pasta criada' : 'pastas criadas'} em "${currentPath || rootHandle.name}"`,
      });
      addToast({
        type: 'success',
        title: `${createdCount} ${createdCount === 1 ? 'pasta criada' : 'pastas criadas'} no HD local`,
        description: `Adicionadas em "${currentPath || rootHandle.name}".`,
      });
    } catch (err) {
      updateTask(taskId, {
        status: 'error',
        detail: err instanceof Error ? err.message : 'Falha ao criar pastas.',
      });
      throw err;
    }
  };

  // Create new file in active directory and open in editor
  const handleCreateFile = async (rawName: string) => {
    if (!rootHandle || permissionMode !== 'granted' || !creatingFileType) return;
    const fileType = creatingFileType;
    const template = creatingFileTemplate;
    const { taskId } = createTask(`Criando arquivo .${fileType.toUpperCase()}`, false);
    updateTask(taskId, { progress: 35, currentItemName: `${rawName}.${fileType}` });
    try {
      const targetDir = await resolveDirectoryByPath(rootHandle, currentPath);
      const created = await createFileInDirectory(
        targetDir,
        currentPath,
        rawName,
        fileType,
        template
      );
      recordFileActivity(
        created.path,
        'created',
        `Arquivo .${fileType.toUpperCase()} criado no HD`
      );
      setCreatingFileType(null);
      setCreatingFileTemplate('blank');
      await loadDirectoryContents(currentPath);
      void refreshRecursiveIndex(rootHandle);
      publishFsSyncEvent({
        type: 'mutated',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        action: 'created',
        affectedParentPaths: [currentPath],
      });
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        currentItemName: undefined,
        detail: `${created.name} (${formatBytes(created.size)})`,
      });
      addToast({
        type: 'success',
        title: 'Arquivo criado no HD local',
        description: `"${created.name}" pronto para edição.`,
      });
      void handleOpenEntry(created);
    } catch (err) {
      updateTask(taskId, {
        status: 'error',
        detail: err instanceof Error ? err.message : 'Falha ao criar arquivo.',
      });
      throw err;
    }
  };

  // Create structured project directory directly on local HD
  const handleCreateProject = async (projectName: string) => {
    if (!rootHandle || permissionMode !== 'granted') return;
    const { taskId } = createTask(`Criando projeto "${projectName}"`, false);
    updateTask(taskId, {
      progress: 30,
      currentItemName: 'Gerando pastas e modelos...',
    });
    try {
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
      publishFsSyncEvent({
        type: 'mutated',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        action: 'created',
        affectedParentPaths: [currentPath, created.path],
      });
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        currentItemName: undefined,
        detail: `${created.name} (README, Documentos, Planilhas, Midia)`,
      });
      addToast({
        type: 'success',
        title: `Projeto "${created.name}" criado no HD`,
        description:
          'Estrutura criada com README.md, Documentos, Planilhas e Midia.',
      });
    } catch (err) {
      updateTask(taskId, {
        status: 'error',
        detail: err instanceof Error ? err.message : 'Falha ao criar projeto.',
      });
      throw err;
    }
  };

  // Rename file or folder
  const handleRenameEntry = async (newName: string) => {
    if (!rootHandle || !renamingEntry) return;
    const oldName = renamingEntry.name;
    const oldPath = renamingEntry.path;
    const isDir = renamingEntry.kind === 'directory';
    const { taskId } = createTask(`Renomeando "${oldName}"`, false);
    updateTask(taskId, { progress: 40, currentItemName: `→ ${newName}` });
    try {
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
      if (isDir) {
        const remappedLocks = remapFolderLocksOnRename(
          folderLocksRef.current,
          oldPath,
          updated.path
        );
        if (remappedLocks !== folderLocksRef.current) {
          persistFolderLocks(remappedLocks);
          setUnlockedFolderPaths((prev) => {
            if (!prev.has(oldPath)) return prev;
            const next = new Set(prev);
            next.delete(oldPath);
            next.add(updated.path);
            return next;
          });
        }
      }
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
      publishFsSyncEvent({
        type: 'renamed',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        items: [
          {
            oldPath,
            newPath: updated.path,
            oldName,
            newName: updated.name,
            parentPath: renamingEntry.parentPath,
            kind: isDir ? 'directory' : 'file',
          },
        ],
      });
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        currentItemName: undefined,
        detail: `${oldName} → ${updated.name}`,
      });
      addToast({
        type: 'success',
        title: 'Item renomeado no HD',
        description: `Renomeado para "${updated.name}".`,
      });
    } catch (err) {
      updateTask(taskId, {
        status: 'error',
        detail: err instanceof Error ? err.message : 'Falha ao renomear.',
      });
      throw err;
    }
  };

  // Delete single file or folder (move to local .localdrive_trash or permanent)
  const handleDeleteEntry = async (mode: 'trash' | 'permanent' = 'trash') => {
    if (!rootHandle || !deletingEntry) return;
    const target = deletingEntry;
    const deletedPath = target.path;
    const deletedName = target.name;
    const { taskId } = createTask(
      mode === 'trash'
        ? `Movendo "${deletedName}" para a Lixeira`
        : `Excluindo "${deletedName}"`,
      false
    );
    const totalBytes = await estimateEntryBytes(rootHandle, target);
    const startedAt = performance.now();
    let bytesTransferred = 0;
    updateTask(taskId, {
      progress: 15,
      bytesTransferred: 0,
      totalBytes,
      currentItemName: deletedName,
    });

    const finalizeRemovedPath = async () => {
      setDeletingEntry(null);
      contentSearchRef.current?.removePath(deletedPath);
      if (focusedEntryPath === deletedPath) {
        setFocusedEntryPath(null);
      }
      musicControls.removeTrackByPath(deletedPath);
      setVideoPip((prev) => (prev?.entry.path === deletedPath ? null : prev));
      setOpenEditorTabs((prev) => prev.filter((t) => t.path !== deletedPath));
      if (openEntry?.path === deletedPath) {
        const fileSiblings = displayedEntries.filter((e) => e.kind === 'file');
        const idx = fileSiblings.findIndex((e) => e.path === deletedPath);
        const remaining = fileSiblings.filter((e) => e.path !== deletedPath);
        const nextSibling =
          remaining.length > 0
            ? remaining[Math.min(Math.max(0, idx), remaining.length - 1)] ?? null
            : null;
        setOpenHistoryOnMount(false);
        setMediaLaunchOpts({});
        setOpenEntry(nextSibling);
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
      if (target.kind === 'directory') {
        const cleanedLocks = removeFolderLocksUnderPath(
          folderLocksRef.current,
          deletedPath
        );
        if (cleanedLocks !== folderLocksRef.current) {
          persistFolderLocks(cleanedLocks);
        }
      }
      await loadDirectoryContents(currentPath);
      void refreshRecursiveIndex(rootHandle);
      publishFsSyncEvent({
        type: 'deleted',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        mode,
        items: [
          {
            path: deletedPath,
            name: deletedName,
            parentPath: target.parentPath,
            kind: target.kind,
          },
        ],
      });
    };

    try {
      if (mode === 'trash') {
        const trashMeta = await moveEntryToTrash(rootHandle, target, {
          onBytesDelta: (delta, fileName) => {
            bytesTransferred += delta;
            const elapsed = Math.max(0.05, (performance.now() - startedAt) / 1000);
            updateTaskThrottled(taskId, {
              progress:
                totalBytes > 0
                  ? Math.min(95, Math.round((bytesTransferred / totalBytes) * 100))
                  : 60,
              bytesTransferred,
              totalBytes,
              speedBps: bytesTransferred / elapsed,
              currentItemName: fileName,
            });
          },
        });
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
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        bytesTransferred: totalBytes,
        totalBytes,
        currentItemName: undefined,
        detail:
          mode === 'trash'
            ? `"${deletedName}" na Lixeira`
            : `"${deletedName}" removido permanentemente`,
      });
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
        updateTask(taskId, {
          status: 'done',
          progress: 100,
          currentItemName: undefined,
          detail: 'Lista sincronizada',
        });
        addToast({
          type: 'info',
          title: 'Lista atualizada',
          description: `"${deletedName}" já não estava mais no disco local.`,
        });
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Verifique se o item não está aberto em outro programa.';
      updateTask(taskId, { status: 'error', detail: msg });
      addToast({
        type: 'error',
        title: 'Falha ao excluir item',
        description: msg,
      });
    }
  };

  // Move or copy 1 or multiple entries directly on local HD handles (supports both same-root and cross-workspace transfers)
  const handleMoveOrCopyEntries = useCallback(
    async (
      entriesToProcess: LocalEntry[],
      targetDirPath: string,
      operation: 'move' | 'copy',
      transferCtx?: {
        sourceRootHandle?: ExtendedFileSystemDirectoryHandle | null;
        destRootHandle?: ExtendedFileSystemDirectoryHandle | null;
        sourceWorkspaceId?: string | null;
        destWorkspaceId?: string | null;
        destLabelOverride?: string;
      }
    ) => {
      const srcRoot = transferCtx?.sourceRootHandle ?? rootHandle;
      const dstRoot = transferCtx?.destRootHandle ?? rootHandle;
      if (!srcRoot || !dstRoot || entriesToProcess.length === 0) {
        return;
      }
      if (!transferCtx && permissionMode !== 'granted') {
        return;
      }

      let isSameRootPhysical = srcRoot === dstRoot;
      if (!isSameRootPhysical) {
        try {
          isSameRootPhysical = await srcRoot.isSameEntry(dstRoot);
        } catch {
          isSameRootPhysical = false;
        }
      }
      const isCrossRoot = !isSameRootPhysical;
      const srcWorkspaceId =
        transferCtx?.sourceWorkspaceId !== undefined
          ? transferCtx.sourceWorkspaceId
          : activeWorkspaceIdRef.current;
      const dstWorkspaceId =
        transferCtx?.destWorkspaceId !== undefined
          ? transferCtx.destWorkspaceId
          : activeWorkspaceIdRef.current;

      // Ensure readwrite permission on both handles when transferring across different workspaces
      if (isCrossRoot) {
        let srcPerm = await checkHandlePermission(
          srcRoot,
          operation === 'move' ? 'readwrite' : 'read'
        );
        if (srcPerm !== 'granted') {
          srcPerm = await requestHandlePermission(
            srcRoot,
            operation === 'move' ? 'readwrite' : 'read'
          );
        }
        let dstPerm = await checkHandlePermission(dstRoot, 'readwrite');
        if (dstPerm !== 'granted') {
          dstPerm = await requestHandlePermission(dstRoot, 'readwrite');
        }
        if (srcPerm !== 'granted' || dstPerm !== 'granted') {
          addToast({
            type: 'warning',
            title: 'Permissão necessária',
            description:
              'Autorize leitura e gravação nas duas pastas para concluir a transferência entre pastas.',
          });
          return;
        }
      }

      lastInternalMutationAtRef.current = Date.now();

      const totalItems = entriesToProcess.length;
      const taskCtx = createTask(
        operation === 'copy'
          ? totalItems === 1
            ? `Copiando "${entriesToProcess[0].name}"`
            : `Copiando ${totalItems} itens`
          : totalItems === 1
            ? `Movendo "${entriesToProcess[0].name}"`
            : `Movendo ${totalItems} itens`,
        true
      );

      const byteEstimates = await Promise.all(
        entriesToProcess.map((e) => estimateEntryBytes(srcRoot, e))
      );
      const totalBytes = byteEstimates.reduce((sum, n) => sum + n, 0);

      updateTask(taskCtx.taskId, {
        progress: 0,
        bytesTransferred: 0,
        totalBytes,
        completedItems: 0,
        totalItems,
        currentItemName: entriesToProcess[0].name,
      });

      let succeeded = 0;
      let firstError: string | null = null;
      const movedRemaps: { oldPath: string; newPath: string; isDir: boolean }[] =
        [];
      const movedTrackEntries: { oldPath: string; newEntry: LocalEntry }[] = [];
      const movedUndoItems: { entry: LocalEntry; originalParentPath: string }[] =
        [];
      let applyAllConflictAction: ConflictResolutionAction | null = null;
      const normalizedDestPath = targetDirPath.replace(/^\/+|\/+$/g, '');
      let resolvedDestDirForCheck: ExtendedFileSystemDirectoryHandle | null = null;
      try {
        resolvedDestDirForCheck = await resolveDirectoryByPath(
          dstRoot,
          normalizedDestPath
        );
      } catch {
        resolvedDestDirForCheck = null;
      }

      // Cache resolved source parent directory handles & destination existing names once for the entire batch
      const sourceParentCache = new Map<
        string,
        Promise<ExtendedFileSystemDirectoryHandle>
      >();
      const getSourceParentHandle = (parentPath: string) => {
        let p = sourceParentCache.get(parentPath);
        if (!p) {
          p = resolveDirectoryByPath(srcRoot, parentPath);
          sourceParentCache.set(parentPath, p);
        }
        return p;
      };

      const destNames = resolvedDestDirForCheck
        ? await DirectoryNameReservation.fromDirectory(resolvedDestDirForCheck)
        : null;

      // Phase 1: Validate nesting guards & resolve any interactive name conflicts upfront
      const plannedTransfers: Array<{
        entry: LocalEntry;
        estimate: number;
        conflictResolution: 'replace' | 'keep-both' | undefined;
        sourceParentDirHandle?: ExtendedFileSystemDirectoryHandle;
      }> = [];

      for (let i = 0; i < entriesToProcess.length; i++) {
        if (taskCtx.signal.aborted) break;
        const entry = entriesToProcess[i];
        try {
          if (resolvedDestDirForCheck && entry.kind === 'directory') {
            try {
              const sourceDirHandle = await resolveDirectoryByPath(
                srcRoot,
                entry.path
              );
              const isSelfDir = await sourceDirHandle.isSameEntry(
                resolvedDestDirForCheck
              );
              let isDescendantDir = false;
              if (!isSelfDir && typeof sourceDirHandle.resolve === 'function') {
                const rel = await sourceDirHandle.resolve(
                  resolvedDestDirForCheck
                );
                isDescendantDir = Array.isArray(rel) && rel.length > 0;
              }
              if (isSelfDir || isDescendantDir) {
                firstError =
                  firstError ??
                  `Não é possível ${operation === 'copy' ? 'copiar' : 'mover'} a pasta "${entry.name}" para dentro dela mesma.`;
                continue;
              }
            } catch {
              // ignore handle check error and proceed safely
            }
          }

          let sourceParentHandle: ExtendedFileSystemDirectoryHandle | undefined;
          try {
            sourceParentHandle = await getSourceParentHandle(entry.parentPath);
          } catch {
            sourceParentHandle = undefined;
          }

          let physicallySameParent =
            !isCrossRoot && entry.parentPath === normalizedDestPath;
          if (
            !physicallySameParent &&
            resolvedDestDirForCheck &&
            sourceParentHandle
          ) {
            try {
              physicallySameParent = await sourceParentHandle.isSameEntry(
                resolvedDestDirForCheck
              );
            } catch {
              physicallySameParent = false;
            }
          }

          let conflictResolution: 'replace' | 'keep-both' | undefined;
          const isSameDirCopy = operation === 'copy' && physicallySameParent;
          const isSameDirMove = operation === 'move' && physicallySameParent;
          if (isSameDirMove) {
            continue;
          }

          const hasCollision =
            resolvedDestDirForCheck && !isSameDirCopy && !isSameDirMove
              ? destNames
                ? destNames.has(entry.name)
                : await entryExistsInDirectory(
                    resolvedDestDirForCheck,
                    entry.name
                  )
              : false;

          if (hasCollision && resolvedDestDirForCheck) {
            let chosenAction = applyAllConflictAction;
            if (!chosenAction) {
              let existingSize: number | undefined;
              try {
                const existingHandle =
                  await resolvedDestDirForCheck.getFileHandle(entry.name);
                const existingFile = await existingHandle.getFile();
                existingSize = existingFile.size;
              } catch {
                existingSize = undefined;
              }
              const decision = await promptFileConflict({
                fileName: entry.name,
                targetFolderLabel:
                  transferCtx?.destLabelOverride ||
                  normalizedDestPath ||
                  dstRoot.name ||
                  'Raiz',
                sourceSize: entry.kind === 'file' ? entry.size : undefined,
                existingSize,
                remainingCount: entriesToProcess.length - i,
              });
              chosenAction = decision.action;
              if (decision.applyToAll) {
                applyAllConflictAction = decision.action;
              }
            }
            if (chosenAction === 'skip') {
              continue;
            }
            conflictResolution = chosenAction;
          } else if (destNames) {
            destNames.reserve(entry.name);
          }

          plannedTransfers.push({
            entry,
            estimate: byteEstimates[i],
            conflictResolution,
            sourceParentDirHandle: sourceParentHandle,
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            break;
          }
          if (!firstError) {
            firstError =
              err instanceof Error
                ? err.message
                : 'Erro de permissão ou bloqueio no sistema de arquivos.';
          }
        }
      }

      // Phase 2: Execute planned transfers through the adaptive weighted parallel pool
      const tracker = createTransferProgressTracker(
        Math.max(1, plannedTransfers.length),
        totalBytes,
        (info) => {
          const pct =
            info.totalBytes > 0
              ? Math.round((info.bytesTransferred / info.totalBytes) * 100)
              : Math.round(
                  (info.completedItems / Math.max(1, info.totalItems)) * 100
                );
          updateTaskThrottled(
            taskCtx.taskId,
            {
              progress: Math.min(99, pct),
              bytesTransferred: info.bytesTransferred,
              totalBytes: info.totalBytes,
              speedBps: info.speedBps,
              etaSeconds: info.etaSeconds,
              completedItems: info.completedItems,
              totalItems: info.totalItems,
              currentItemName: info.currentItemName,
            },
            info.completedItems === info.totalItems
          );
        },
        80
      );

      // Keep same-name collisions serialized (if any); otherwise run adaptively in parallel
      const hasNameConflicts = plannedTransfers.some(
        (p) => p.conflictResolution !== undefined
      );

      await runAdaptiveTransferPool(
        plannedTransfers,
        (item) => item.estimate,
        async (item) => {
          if (taskCtx.signal.aborted) {
            throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
          }
          const { entry, estimate, conflictResolution, sourceParentDirHandle } =
            item;
          setTransferringPath(entry.path);
          let receivedDelta = 0;

          try {
            const transferOpts = {
              signal: taskCtx.signal,
              conflictResolution,
              sourceParentDirHandle,
              targetDirHandle: resolvedDestDirForCheck ?? undefined,
              skipPermissionCheck: true,
              onBytesDelta: (delta: number, fileName: string) => {
                receivedDelta += delta;
                tracker.addBytes(delta, fileName);
              },
            };

            const resultEntry = isCrossRoot
              ? await moveOrCopyEntryBetweenRoots(
                  srcRoot,
                  entry,
                  dstRoot,
                  targetDirPath,
                  operation,
                  transferOpts
                )
              : await moveOrCopyEntryToDirectory(
                  srcRoot,
                  entry,
                  targetDirPath,
                  operation,
                  transferOpts
                );

            if (receivedDelta < estimate) {
              tracker.addBytes(estimate - receivedDelta, entry.name);
            }

            succeeded += 1;
            tracker.completeItem(entry.name);

            if (
              operation === 'move' &&
              (resultEntry.path !== entry.path || isCrossRoot)
            ) {
              if (entry.kind === 'file') {
                movedTrackEntries.push({
                  oldPath: entry.path,
                  newEntry: resultEntry,
                });
              }
            }
            if (
              !isCrossRoot &&
              operation === 'move' &&
              resultEntry.path !== entry.path
            ) {
              movedRemaps.push({
                oldPath: entry.path,
                newPath: resultEntry.path,
                isDir: entry.kind === 'directory',
              });
              movedUndoItems.push({
                entry: resultEntry,
                originalParentPath: entry.parentPath,
              });
            } else if (!isCrossRoot && operation === 'copy') {
              recordFileActivity(
                resultEntry.path,
                'copied',
                `Copiado de "${entry.name}"`
              );
            }
          } catch (err) {
            if (
              taskCtx.signal.aborted &&
              err instanceof DOMException &&
              err.name === 'AbortError'
            ) {
              throw err;
            }
            tracker.completeItem(entry.name);
            if (!firstError) {
              firstError =
                err instanceof Error
                  ? err.message
                  : 'Erro de permissão ou bloqueio no sistema de arquivos.';
            }
          }
        },
        {
          maxSlots: hasNameConflicts ? 1 : 6,
          signal: taskCtx.signal,
        }
      );
      setTransferringPath(null);
      lastInternalMutationAtRef.current = Date.now();

      if (taskCtx.signal.aborted) {
        updateTask(taskCtx.taskId, {
          status: 'cancelled',
          detail: `${succeeded}/${totalItems} concluído(s) antes do cancelamento`,
        });
      } else {
        updateTask(taskCtx.taskId, {
          status: succeeded > 0 ? 'done' : 'error',
          progress: 100,
          bytesTransferred: totalBytes,
          totalBytes,
          completedItems: succeeded,
          totalItems,
          currentItemName: undefined,
          detail:
            succeeded > 0
              ? `${succeeded}/${totalItems} concluído(s)${totalBytes > 0 ? ` (${formatBytes(totalBytes)})` : ''}`
              : firstError || 'Falha na transferência',
        });
      }

      const destinationLabel =
        transferCtx?.destLabelOverride ||
        (targetDirPath
          ? isCrossRoot
            ? `${dstRoot.name}/${targetDirPath}`
            : targetDirPath
          : dstRoot.name);

      if (!isCrossRoot && movedRemaps.length > 0) {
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

      if (movedTrackEntries.length > 0) {
        musicControls.remapMovedTracks(movedTrackEntries);
        const movedMap = new Map(
          movedTrackEntries.map((m) => [m.oldPath, m.newEntry])
        );
        if (!isCrossRoot) {
          setOpenEditorTabs((prev) =>
            prev.map((tab) => movedMap.get(tab.path) ?? tab)
          );
          setOpenEntry((prev) => (prev ? (movedMap.get(prev.path) ?? prev) : prev));
        } else {
          setOpenEditorTabs((prev) =>
            prev.filter((tab) => !movedMap.has(tab.path))
          );
          setOpenEntry((prev) =>
            prev && movedMap.has(prev.path) ? null : prev
          );
        }
      }

      if (!isCrossRoot && operation === 'move' && movedUndoItems.length > 0) {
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
      if (rootHandle) {
        // The other columns read from the index: bring the folders involved up to
        // date now, without waiting for the whole index to be rebuilt.
        for (const dir of new Set([normalizedDestPath, ...entriesToProcess.map((e) => e.parentPath)])) {
          try {
            const list = await listDirectoryEntries(await resolveDirectoryByPath(rootHandle, dir), dir);
            invalidateDirectoryCache(rootHandle, dir);
            setIndexedEntries((prev) => (prev.length > 0 ? patchIndexedEntriesForDirectory(prev, dir, list) : prev));
          } catch {
            // Gone or unreadable: the rebuild below covers it.
          }
        }
        await loadDirectoryContents(currentPath);
        void refreshRecursiveIndex(rootHandle);
      }
      setSplitRefreshSignal((n) => n + 1);

      if (succeeded > 0) {
        if (isCrossRoot) {
          publishFsSyncEvent({
            type: 'mutated',
            sourceTabId: activeTabIdRef.current,
            workspaceId: dstWorkspaceId,
            workspaceName: dstRoot.name,
            action: operation === 'move' ? 'moved' : 'copied',
            affectedParentPaths: [targetDirPath],
          });
          if (operation === 'move') {
            publishFsSyncEvent({
              type: 'mutated',
              sourceTabId: activeTabIdRef.current,
              workspaceId: srcWorkspaceId,
              workspaceName: srcRoot.name,
              action: 'moved',
              affectedParentPaths: Array.from(
                new Set(entriesToProcess.map((e) => e.parentPath))
              ),
            });
          }
        } else {
          const affectedParents = Array.from(
            new Set([
              targetDirPath,
              ...entriesToProcess.map((e) => e.parentPath),
            ])
          );
          publishFsSyncEvent({
            type: 'mutated',
            sourceTabId: activeTabIdRef.current,
            workspaceId: activeWorkspaceIdRef.current,
            workspaceName: srcRoot.name,
            action: operation === 'move' ? 'moved' : 'copied',
            affectedParentPaths: affectedParents,
            movedItems:
              operation === 'move' && movedRemaps.length > 0
                ? movedRemaps.map((m) => ({
                    oldPath: m.oldPath,
                    newPath: m.newPath,
                    kind: m.isDir ? 'directory' : 'file',
                  }))
                : undefined,
          });
        }
      }

      if (taskCtx.signal.aborted) {
        addToast({
          type: 'info',
          title: 'Operação cancelada',
          description: `${succeeded} de ${totalItems} item(ns) processado(s).`,
        });
      } else if (succeeded > 0) {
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
      musicControls,
      permissionMode,
      promptFileConflict,
      pushUndo,
      recordFileActivity,
      refreshRecursiveIndex,
      remapActivityPaths,
      rootHandle,
      updateTask,
      updateTaskThrottled,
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
      const { taskId, signal } = createTask(`Compactando "${entry.name}"`, true);
      updateTask(taskId, {
        progress: 10,
        currentItemName: entry.name,
        detail: 'Lendo arquivos...',
      });
      try {
        const zipBlob = await createZipFromEntries(
          rootHandle,
          [entry],
          fallbackTree,
          {
            signal,
            onProgress: (p) => {
              updateTaskThrottled(taskId, {
                progress: p.progress,
                detail: p.detail,
                bytesTransferred: p.bytesTransferred,
                totalBytes: p.totalBytes,
              });
            },
          }
        );
        updateTask(taskId, {
          status: 'done',
          progress: 100,
          currentItemName: undefined,
          detail: `${entry.name}.zip (${formatBytes(zipBlob.size)})`,
        });
        downloadBlobAsFile(zipBlob, `${entry.name}.zip`, 'application/zip');
        addToast({
          type: 'success',
          title: 'Arquivo .ZIP gerado',
          description: `"${entry.name}.zip" pronto na sua pasta de downloads.`,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          updateTask(taskId, {
            status: 'cancelled',
            detail: 'Compactação cancelada',
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Erro de leitura.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Erro ao compactar em .ZIP',
          description: msg,
        });
      } finally {
        setExportingZip(false);
      }
    },
    [
      addToast,
      createTask,
      exportingZip,
      fallbackTree,
      rootHandle,
      updateTask,
      updateTaskThrottled,
    ]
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
      setSplitEditorEntry((prev) =>
        prev && prev.path === entry.path
          ? { ...prev, size: meta.size, lastModified: meta.lastModified }
          : prev
      );
      setOpenEditorTabs((prev) => prev.map(patchEntry));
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

  // Favorite folders for the Acesso rápido star panel: same favorites
  // store, resolved against indexed + current entries so a folder starred
  // in the open view shows up even before the index catches up.
  const favoriteFolderList = useMemo(
    () => favoriteFolders(favorites, [...currentEntries, ...indexedEntries]),
    [favorites, currentEntries, indexedEntries]
  );

  const contentHitMap = useMemo(() => {
    const map = new Map<string, ContentSearchHit>();
    for (const hit of contentHits) {
      map.set(hit.path, hit);
    }
    return map;
  }, [contentHits]);

  // These run over the whole index (up to 50 thousand items): keep them tied to
  // it, not to the folder on screen, which changes on every navigation.
  const searchPool = indexedEntries.length > 0 ? indexedEntries : currentEntries;
  const indexMap = useMemo(() => new Map(indexedEntries.map((e) => [e.path, e])), [indexedEntries]);
  const indexedByPath = useMemo(() => {
    const current = new Map(currentEntries.map((e) => [e.path, e]));
    return {
      get: (path: string) => current.get(path) ?? indexMap.get(path),
      has: (path: string) => current.has(path) || indexMap.has(path),
    };
  }, [currentEntries, indexMap]);

  // All folder paths for batch move/copy picker & HD subfolder tree (merged live from indexed + current dir)
  const indexedFolderPaths = useMemo(() => collectFolderPaths(indexedEntries), [indexedEntries]);
  const indexedFolderSet = useMemo(() => new Set(indexedFolderPaths), [indexedFolderPaths]);
  const allFolderPaths = useMemo(
    () =>
      currentEntries.every((e) => e.kind !== 'directory' || indexedFolderSet.has(e.path))
        ? indexedFolderPaths
        : collectFolderPaths(indexedEntries, currentEntries),
    [currentEntries, indexedEntries, indexedFolderPaths, indexedFolderSet]
  );

  // Compute live counts for sidebar categories
  const categoryCounts = useMemo<Record<FilterCategory, number>>(
    () => computeCategoryCounts(searchPool),
    [searchPool]
  );

  const hasAdvancedFilters = useMemo(
    () => hasActiveAdvancedFilters(advancedFilters),
    [advancedFilters]
  );

  // Compute displayed entries based on section, filter, advanced filters, search (name vs content), and sort
  const displayedEntries = useMemo(
    () =>
      computeDisplayedEntries({
        activeFilter,
        activeSection,
        activeTagId,
        advancedFilters,
        annotationsMap,
        contentHitMap,
        currentEntries,
        customTags,
        favorites,
        indexedByPath,
        indexedEntries,
        recents,
        searchMode,
        searchQuery,
        sortDirection,
        sortField,
      }),
    [
      activeFilter,
      activeSection,
      activeTagId,
      advancedFilters,
      annotationsMap,
      contentHitMap,
      currentEntries,
      customTags,
      favorites,
      indexedByPath,
      indexedEntries,
      recents,
      searchMode,
      searchQuery,
      sortDirection,
      sortField,
    ]
  );

  displayedEntriesRef.current = displayedEntries;
  indexedEntriesRef.current = indexedEntries;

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

  const handleSelectOnly = useCallback((entry: LocalEntry) => {
    lastSelectedPathRef.current = entry.path;
    setSelectedPaths((prev) =>
      prev.size === 1 && prev.has(entry.path) ? prev : new Set([entry.path])
    );
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    setSelectedPaths((prev) => {
      const allSelectedNow =
        displayedEntries.length > 0 &&
        displayedEntries.every((e) => prev.has(e.path));
      if (allSelectedNow) return new Set();
      return new Set(displayedEntries.map((e) => e.path));
    });
  }, [displayedEntries]);

  const handleSelectFilesOnly = useCallback(() => {
    setSelectedPaths(
      new Set(
        displayedEntries
          .filter((e) => e.kind === 'file')
          .map((e) => e.path)
      )
    );
  }, [displayedEntries]);

  const handleBatchCutSelected = useCallback(() => {
    const items = Array.from(selectedPaths)
      .map((p) => indexedByPath.get(p))
      .filter((e): e is LocalEntry => Boolean(e));
    if (items.length === 0) return;
    setClipboard({ entries: items, mode: 'cut' });
    addToast({
      type: 'info',
      title: `${items.length} ${items.length === 1 ? 'item pronto' : 'itens prontos'} para recortar`,
      description:
        'Abra a pasta de destino e clique com o botão direito → Colar (ou pressione Ctrl+V).',
    });
  }, [addToast, indexedByPath, selectedPaths]);

  const handleMoveAllCurrentEntries = useCallback(() => {
    if (displayedEntries.length === 0) return;
    if (selectedPaths.size === 0) {
      setSelectedPaths(new Set(displayedEntries.map((e) => e.path)));
    }
    setBatchMoveOpen(true);
  }, [displayedEntries, selectedPaths.size]);

  const handleCreateSubfolderInPicker = useCallback(
    async (parentPath: string, folderName: string): Promise<string | null> => {
      if (!rootHandle || permissionMode !== 'granted') return null;
      try {
        const parentDir = await resolveDirectoryByPath(rootHandle, parentPath);
        const created = await createFolderInDirectory(
          parentDir,
          folderName,
          parentPath
        );
        void refreshRecursiveIndex(rootHandle);
        if (parentPath === currentPath) {
          await loadDirectoryContents(currentPath, undefined, undefined, {
            bypassLockCheck: true,
          });
        }
        addToast({
          type: 'success',
          title: 'Subpasta criada',
          description: `Pasta "/${created.path}" criada no HD.`,
        });
        return created.path;
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Erro ao criar subpasta',
          description:
            err instanceof Error ? err.message : 'Verifique o nome da pasta.',
        });
        return null;
      }
    },
    [
      addToast,
      currentPath,
      loadDirectoryContents,
      permissionMode,
      refreshRecursiveIndex,
      rootHandle,
    ]
  );

  const handleManageFolderLock = useCallback((entry: LocalEntry) => {
    if (entry.kind !== 'directory') return;
    const normPath = normalizeFolderPath(entry.path);
    const hasLock = Boolean(folderLocksRef.current[normPath]);
    setFolderLockModal({
      mode: hasLock ? 'manage' : 'set',
      folderPath: normPath,
      folderName: entry.name,
    });
  }, []);

  const handleRelockFolder = useCallback(
    (folderPath: string) => {
      const normPath = normalizeFolderPath(folderPath);
      setUnlockedFolderPaths((prev) => {
        const next = new Set(prev);
        for (const p of prev) {
          if (p === normPath || p.startsWith(`${normPath}/`)) {
            next.delete(p);
          }
        }
        return next;
      });
      // Navigate back to parent if currently browsing inside the locked folder
      if (
        currentPathRef.current === normPath ||
        currentPathRef.current.startsWith(`${normPath}/`)
      ) {
        const parentParts = normPath.split('/').filter(Boolean);
        parentParts.pop();
        void loadDirectoryContents(parentParts.join('/'), undefined, undefined, {
          bypassLockCheck: true,
        });
      }
      if (
        splitPanePath === normPath ||
        splitPanePath.startsWith(`${normPath}/`)
      ) {
        const parentParts = normPath.split('/').filter(Boolean);
        parentParts.pop();
        setSplitPanePath(parentParts.join('/'));
      }
      addToast({
        type: 'info',
        title: 'Pasta bloqueada',
        description: `A senha será exigida novamente ao abrir "${normPath.split('/').pop() || normPath}".`,
      });
    },
    [addToast, loadDirectoryContents, splitPanePath]
  );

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
    const { taskId, signal } = createTask(
      `Compactando ${selectedEntries.length} ${selectedEntries.length === 1 ? 'item' : 'itens'} em .ZIP`,
      true
    );
    updateTask(taskId, {
      progress: 8,
      completedItems: 0,
      totalItems: selectedEntries.length,
      detail: 'Lendo arquivos selecionados...',
    });
    try {
      const zipBlob = await createZipFromEntries(
        rootHandle,
        selectedEntries,
        fallbackTree,
        {
          signal,
          onProgress: (p) => {
            updateTaskThrottled(taskId, {
              progress: p.progress,
              detail: p.detail,
              bytesTransferred: p.bytesTransferred,
              totalBytes: p.totalBytes,
            });
          },
        }
      );
      const baseName =
        selectedEntries.length === 1
          ? `${selectedEntries[0].name}.zip`
          : `LocalDrive_${selectedEntries.length}_itens.zip`;
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        currentItemName: undefined,
        detail: `${baseName} (${formatBytes(zipBlob.size)})`,
      });
      downloadBlobAsFile(zipBlob, baseName, 'application/zip');
      addToast({
        type: 'success',
        title: 'Arquivo .ZIP gerado',
        description: `${selectedEntries.length} ${selectedEntries.length === 1 ? 'item compactado' : 'itens compactados'} com sucesso.`,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        updateTask(taskId, {
          status: 'cancelled',
          detail: 'Compactação cancelada',
        });
        return;
      }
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
    const targets = [...selectedEntries];
    const totalItems = targets.length;
    const { taskId, signal } = createTask(
      mode === 'trash'
        ? `Movendo ${totalItems} ${totalItems === 1 ? 'item' : 'itens'} para a Lixeira`
        : `Excluindo ${totalItems} ${totalItems === 1 ? 'item' : 'itens'}`,
      true
    );
    const totalBytes = targets.reduce((sum, e) => sum + e.size, 0);
    let bytesDone = 0;

    setBatchDeleteOpen(false);
    let deletedCount = 0;
    const deletedPaths = new Set<string>();
    const trashedItems: TrashItemMeta[] = [];
    let firstErr: string | null = null;

    for (let i = 0; i < targets.length; i++) {
      if (signal.aborted) break;
      const entry = targets[i];
      updateTaskThrottled(
        taskId,
        {
          progress: Math.round((i / totalItems) * 100),
          completedItems: i,
          totalItems,
          bytesTransferred: bytesDone,
          totalBytes,
          currentItemName: entry.name,
        },
        i === 0
      );
      try {
        if (mode === 'trash') {
          const meta = await moveEntryToTrash(rootHandle, entry, { signal });
          trashedItems.push(meta);
        } else {
          const parentDir = await resolveDirectoryByPath(
            rootHandle,
            entry.parentPath
          );
          await deleteEntryFromDirectory(parentDir, entry);
        }
        deletedCount += 1;
        bytesDone += entry.size;
        deletedPaths.add(entry.path);
        contentSearchRef.current?.removePath(entry.path);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          break;
        }
        if (err instanceof DOMException && err.name === 'NotFoundError') {
          deletedCount += 1;
          bytesDone += entry.size;
          deletedPaths.add(entry.path);
          contentSearchRef.current?.removePath(entry.path);
        } else if (!firstErr) {
          firstErr =
            err instanceof Error ? err.message : 'Erro ao excluir item.';
        }
      }
    }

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
    if (deletedPaths.size > 0) {
      const deletedSyncItems: DeletedSyncItem[] = targets
        .filter((t) => deletedPaths.has(t.path))
        .map((t) => ({
          path: t.path,
          name: t.name,
          parentPath: t.parentPath,
          kind: t.kind,
        }));
      publishFsSyncEvent({
        type: 'deleted',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        mode,
        items: deletedSyncItems,
      });
    }

    if (signal.aborted) {
      updateTask(taskId, {
        status: 'cancelled',
        detail: `${deletedCount}/${totalItems} processado(s) antes do cancelamento`,
      });
      return;
    }

    updateTask(taskId, {
      status: deletedCount > 0 ? 'done' : 'error',
      progress: 100,
      completedItems: deletedCount,
      totalItems,
      bytesTransferred: bytesDone,
      totalBytes,
      currentItemName: undefined,
      detail:
        deletedCount > 0
          ? `${deletedCount}/${totalItems} concluído(s)`
          : firstErr || 'Falha na exclusão',
    });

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
      const { taskId } = createTask(`Restaurando "${item.originalName}"`, false);
      const startedAt = performance.now();
      let bytesTransferred = 0;
      updateTask(taskId, {
        progress: 15,
        bytesTransferred: 0,
        totalBytes: item.size,
        currentItemName: item.originalName,
      });
      try {
        const restored = await restoreTrashEntry(rootHandle, item, {
          onBytesDelta: (delta, fileName) => {
            bytesTransferred += delta;
            const elapsed = Math.max(0.05, (performance.now() - startedAt) / 1000);
            updateTaskThrottled(taskId, {
              progress:
                item.size > 0
                  ? Math.min(95, Math.round((bytesTransferred / item.size) * 100))
                  : 60,
              bytesTransferred,
              totalBytes: item.size,
              speedBps: bytesTransferred / elapsed,
              currentItemName: fileName,
            });
          },
        });
        recordFileActivity(restored.path, 'restored', 'Restaurado da Lixeira');
        await refreshTrashItems(rootHandle);
        await loadDirectoryContents(currentPathRef.current);
        void refreshRecursiveIndex(rootHandle);
        publishFsSyncEvent({
          type: 'mutated',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          action: 'restored',
          affectedParentPaths: [item.originalParentPath, restored.parentPath],
        });
        updateTask(taskId, {
          status: 'done',
          progress: 100,
          bytesTransferred: item.size,
          totalBytes: item.size,
          currentItemName: undefined,
          detail: `"${restored.name}" restaurado`,
        });
        addToast({
          type: 'success',
          title: 'Item restaurado',
          description: `"${restored.name}" foi restaurado no HD.`,
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Erro ao restaurar arquivo.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Falha ao restaurar item',
          description: msg,
        });
      }
    },
    [
      addToast,
      createTask,
      loadDirectoryContents,
      recordFileActivity,
      refreshRecursiveIndex,
      refreshTrashItems,
      rootHandle,
      updateTask,
      updateTaskThrottled,
    ]
  );

  const handlePermanentDeleteTrashItem = useCallback(
    async (item: TrashItemMeta) => {
      if (!rootHandle) return;
      const { taskId } = createTask(
        `Excluindo "${item.originalName}" da Lixeira`,
        false
      );
      updateTask(taskId, { progress: 40, currentItemName: item.originalName });
      try {
        await permanentlyDeleteTrashEntry(rootHandle, item.id);
        await refreshTrashItems(rootHandle);
        publishFsSyncEvent({
          type: 'mutated',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          action: 'trash-updated',
          affectedParentPaths: [],
        });
        updateTask(taskId, {
          status: 'done',
          progress: 100,
          currentItemName: undefined,
          detail: 'Removido definitivamente',
        });
        addToast({
          type: 'success',
          title: 'Excluído permanentemente',
          description: `"${item.originalName}" foi removido definitivamente.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao remover item.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Falha ao remover da lixeira',
          description: msg,
        });
      }
    },
    [addToast, createTask, refreshTrashItems, rootHandle, updateTask]
  );

  const handleEmptyTrash = useCallback(async () => {
    if (!rootHandle) return;
    const { taskId } = createTask('Esvaziando Lixeira local', false);
    updateTask(taskId, { progress: 40, detail: 'Removendo arquivos...' });
    try {
      await emptyTrashDirectory(rootHandle);
      setTrashItems([]);
      publishFsSyncEvent({
        type: 'mutated',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        action: 'trash-updated',
        affectedParentPaths: [],
      });
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        detail: 'Lixeira esvaziada',
      });
      addToast({
        type: 'success',
        title: 'Lixeira esvaziada',
        description: 'Todos os itens da lixeira foram removidos do disco.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao limpar Lixeira.';
      updateTask(taskId, { status: 'error', detail: msg });
      addToast({
        type: 'error',
        title: 'Falha ao esvaziar lixeira',
        description: msg,
      });
    }
  }, [addToast, createTask, rootHandle, updateTask]);

  const handleCleanOldTrash = useCallback(
    async (days: number) => {
      if (!rootHandle) return;
      const cutoff = Date.now() - days * 86_400_000;
      const expired = trashItems.filter((item) => item.deletedAt < cutoff);
      if (expired.length === 0) {
        addToast({
          type: 'info',
          title: 'Nenhum item antigo encontrado',
          description: `Não há itens na Lixeira com mais de ${days} dias.`,
        });
        return;
      }
      const { taskId } = createTask(
        `Limpando ${expired.length} item(ns) > ${days} dias da Lixeira`,
        false
      );
      let removed = 0;
      for (const item of expired) {
        try {
          await permanentlyDeleteTrashEntry(rootHandle, item.id);
          removed += 1;
        } catch {
          // continue cleaning remaining items
        }
      }
      await refreshTrashItems(rootHandle);
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        detail: `${removed} item(ns) removido(s)`,
      });
      addToast({
        type: 'success',
        title: 'Limpeza automática concluída',
        description: `${removed} item(ns) com mais de ${days} dias foram excluídos definitivamente.`,
      });
    },
    [addToast, createTask, refreshTrashItems, rootHandle, trashItems, updateTask]
  );

  const handlePreviewTrashItem = useCallback(
    async (item: TrashItemMeta) => {
      if (!rootHandle || item.kind !== 'file') return;
      const trashFilePath = `.localdrive_trash/${item.id}/${item.originalName}`;
      const entry = await resolveFileByPath(rootHandle, trashFilePath);
      if (!entry) {
        addToast({
          type: 'error',
          title: 'Arquivo não encontrado na lixeira',
          description: `"${item.originalName}" não pôde ser localizado em .localdrive_trash.`,
        });
        return;
      }
      void handleOpenEntry(entry);
    },
    [addToast, handleOpenEntry, rootHandle]
  );

  const handleExecuteUndo = useCallback(async () => {
    const targetUndo = undoOp ?? undoStack[undoStack.length - 1] ?? null;
    if (!rootHandle || !targetUndo || undoBusy) return;
    setUndoBusy(true);
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const { taskId } = createTask(`Desfazendo: ${targetUndo.label}`, false);
    try {
      if (targetUndo.type === 'trash') {
        const restoredEntries: LocalEntry[] = [];
        for (let i = 0; i < targetUndo.items.length; i++) {
          const item = targetUndo.items[i];
          updateTaskThrottled(taskId, {
            progress: Math.round((i / targetUndo.items.length) * 100),
            completedItems: i,
            totalItems: targetUndo.items.length,
            currentItemName: item.originalName,
          }, i === 0);
          const restored = await restoreTrashEntry(rootHandle, item);
          restoredEntries.push(restored);
        }
        await refreshTrashItems(rootHandle);
        if (restoredEntries.length > 0) {
          setRedoStack((prev) => [
            ...prev.slice(-24),
            {
              id: `redo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              type: 'trash',
              label: targetUndo.label,
              entries: restoredEntries,
            },
          ]);
        }
      } else if (targetUndo.type === 'rename') {
        updateTask(taskId, { progress: 50, currentItemName: targetUndo.oldName });
        const parentDir = await resolveDirectoryByPath(
          rootHandle,
          targetUndo.entry.parentPath
        );
        const revertedEntry = await renameEntryInDirectory(
          parentDir,
          targetUndo.entry,
          targetUndo.oldName
        );
        setRedoStack((prev) => [
          ...prev.slice(-24),
          {
            id: `redo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'rename',
            label: targetUndo.label,
            entry: revertedEntry,
            newName: targetUndo.entry.name,
          },
        ]);
      } else if (targetUndo.type === 'move') {
        const redoItems: Array<{ entry: LocalEntry; targetParentPath: string }> = [];
        for (let i = 0; i < targetUndo.movedEntries.length; i++) {
          const moved = targetUndo.movedEntries[i];
          updateTaskThrottled(taskId, {
            progress: Math.round((i / targetUndo.movedEntries.length) * 100),
            completedItems: i,
            totalItems: targetUndo.movedEntries.length,
            currentItemName: moved.entry.name,
          }, i === 0);
          const movedBack = await moveOrCopyEntryToDirectory(
            rootHandle,
            moved.entry,
            moved.originalParentPath,
            'move',
            { conflictResolution: 'keep-both' }
          );
          redoItems.push({
            entry: movedBack,
            targetParentPath: moved.entry.parentPath,
          });
        }
        if (redoItems.length > 0) {
          setRedoStack((prev) => [
            ...prev.slice(-24),
            {
              id: `redo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              type: 'move',
              label: targetUndo.label,
              items: redoItems,
            },
          ]);
        }
      }
      const completedUndo = targetUndo;
      setUndoStack((prev) => prev.filter((item) => item.id !== completedUndo.id));
      setUndoOp((curr) => (curr?.id === completedUndo.id ? null : curr));
      await loadDirectoryContents(currentPathRef.current);
      void refreshRecursiveIndex(rootHandle);
      if (completedUndo.type === 'rename') {
        const revertedPath = completedUndo.entry.parentPath
          ? `${completedUndo.entry.parentPath}/${completedUndo.oldName}`
          : completedUndo.oldName;
        publishFsSyncEvent({
          type: 'renamed',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          items: [
            {
              oldPath: completedUndo.entry.path,
              newPath: revertedPath,
              oldName: completedUndo.entry.name,
              newName: completedUndo.oldName,
              parentPath: completedUndo.entry.parentPath,
              kind: completedUndo.entry.kind,
            },
          ],
        });
      } else if (completedUndo.type === 'trash') {
        publishFsSyncEvent({
          type: 'mutated',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          action: 'restored',
          affectedParentPaths: Array.from(
            new Set(completedUndo.items.map((i) => i.originalParentPath))
          ),
        });
      } else if (completedUndo.type === 'move') {
        publishFsSyncEvent({
          type: 'mutated',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          action: 'moved',
          affectedParentPaths: Array.from(
            new Set(
              completedUndo.movedEntries.flatMap((m) => [
                m.entry.parentPath,
                m.originalParentPath,
              ])
            )
          ),
        });
      }
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        currentItemName: undefined,
        detail: targetUndo.label,
      });
      addToast({
        type: 'success',
        title: 'Ação desfeita (Ctrl+Z)',
        description: targetUndo.label,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Operação não pôde ser revertida.';
      updateTask(taskId, { status: 'error', detail: msg });
      addToast({
        type: 'error',
        title: 'Não foi possível desfazer',
        description: msg,
      });
    } finally {
      setUndoBusy(false);
    }
  }, [
    addToast,
    createTask,
    loadDirectoryContents,
    refreshRecursiveIndex,
    refreshTrashItems,
    rootHandle,
    undoBusy,
    undoOp,
    undoStack,
    updateTask,
    updateTaskThrottled,
  ]);

  const handleExecuteRedo = useCallback(async () => {
    const targetRedo = redoStack[redoStack.length - 1] ?? null;
    if (!rootHandle || !targetRedo || undoBusy) return;
    setUndoBusy(true);
    const { taskId } = createTask(`Refazendo: ${targetRedo.label}`, false);
    try {
      if (targetRedo.type === 'rename') {
        updateTask(taskId, { progress: 50, currentItemName: targetRedo.newName });
        const parentDir = await resolveDirectoryByPath(
          rootHandle,
          targetRedo.entry.parentPath
        );
        const renamed = await renameEntryInDirectory(
          parentDir,
          targetRedo.entry,
          targetRedo.newName
        );
        setUndoStack((prev) => [
          ...prev.slice(-24),
          {
            id: `undo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'rename',
            label: targetRedo.label,
            entry: renamed,
            oldName: targetRedo.entry.name,
          },
        ]);
      } else if (targetRedo.type === 'move') {
        const movedEntries: { entry: LocalEntry; originalParentPath: string }[] = [];
        for (let i = 0; i < targetRedo.items.length; i++) {
          const item = targetRedo.items[i];
          updateTaskThrottled(taskId, {
            progress: Math.round((i / targetRedo.items.length) * 100),
            completedItems: i,
            totalItems: targetRedo.items.length,
            currentItemName: item.entry.name,
          }, i === 0);
          const moved = await moveOrCopyEntryToDirectory(
            rootHandle,
            item.entry,
            item.targetParentPath,
            'move',
            { conflictResolution: 'keep-both' }
          );
          movedEntries.push({
            entry: moved,
            originalParentPath: item.entry.parentPath,
          });
        }
        if (movedEntries.length > 0) {
          setUndoStack((prev) => [
            ...prev.slice(-24),
            {
              id: `undo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              type: 'move',
              label: targetRedo.label,
              movedEntries,
            },
          ]);
        }
      } else if (targetRedo.type === 'trash') {
        const trashedMetas: TrashItemMeta[] = [];
        for (let i = 0; i < targetRedo.entries.length; i++) {
          const entry = targetRedo.entries[i];
          updateTaskThrottled(taskId, {
            progress: Math.round((i / targetRedo.entries.length) * 100),
            completedItems: i,
            totalItems: targetRedo.entries.length,
            currentItemName: entry.name,
          }, i === 0);
          const meta = await moveEntryToTrash(rootHandle, entry);
          trashedMetas.push(meta);
        }
        await refreshTrashItems(rootHandle);
        if (trashedMetas.length > 0) {
          setUndoStack((prev) => [
            ...prev.slice(-24),
            {
              id: `undo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              type: 'trash',
              label: targetRedo.label,
              items: trashedMetas,
            },
          ]);
        }
      }
      setRedoStack((prev) => prev.filter((item) => item.id !== targetRedo.id));
      await loadDirectoryContents(currentPathRef.current);
      void refreshRecursiveIndex(rootHandle);
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        currentItemName: undefined,
        detail: targetRedo.label,
      });
      addToast({
        type: 'success',
        title: 'Ação refeita (Ctrl+Y)',
        description: targetRedo.label,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Operação não pôde ser refeita.';
      updateTask(taskId, { status: 'error', detail: msg });
      addToast({
        type: 'error',
        title: 'Não foi possível refazer',
        description: msg,
      });
    } finally {
      setUndoBusy(false);
    }
  }, [
    addToast,
    createTask,
    loadDirectoryContents,
    redoStack,
    refreshRecursiveIndex,
    refreshTrashItems,
    rootHandle,
    undoBusy,
    updateTask,
    updateTaskThrottled,
  ]);

  const handleExtractVirtualZipFiles = useCallback(
    async (
      extracted: Array<{ relativeName: string; blob: Blob }>,
      sourceZipName: string
    ) => {
      if (extracted.length === 0) return;
      if (rootHandle && permissionMode === 'granted') {
        const { taskId } = createTask(`Extraindo de ${sourceZipName}`, false);
        try {
          const baseDir = await resolveDirectoryByPath(
            rootHandle,
            currentPathRef.current
          );
          for (let i = 0; i < extracted.length; i += 1) {
            const item = extracted[i];
            const cleanRel = item.relativeName.replace(/^\/+|\/+$/g, '');
            const parts = cleanRel.split('/').filter(Boolean);
            const fileName = parts.pop();
            if (!fileName) continue;
            let targetDir = baseDir;
            let targetPath = currentPathRef.current;
            for (const dirSeg of parts) {
              targetDir = (await targetDir.getDirectoryHandle(dirSeg, {
                create: true,
              })) as ExtendedFileSystemDirectoryHandle;
              targetPath = targetPath ? `${targetPath}/${dirSeg}` : dirSeg;
            }
            updateTaskThrottled(
              taskId,
              {
                progress: Math.round(((i + 1) / extracted.length) * 100),
                completedItems: i + 1,
                totalItems: extracted.length,
                currentItemName: fileName,
              },
              i === 0
            );
            await writeNewBinaryFileInDirectory(
              targetDir,
              targetPath,
              fileName,
              item.blob
            );
          }
          await loadDirectoryContents(currentPathRef.current);
          void refreshRecursiveIndex(rootHandle);
          updateTask(taskId, { status: 'done', progress: 100 });
          addToast({
            type: 'success',
            title: 'Arquivos extraídos do ZIP',
            description: `${extracted.length} ${extracted.length === 1 ? 'arquivo extraído' : 'arquivos extraídos'} na pasta atual.`,
          });
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Falha ao extrair arquivos do ZIP.';
          updateTask(taskId, { status: 'error', detail: msg });
          addToast({
            type: 'error',
            title: 'Erro ao extrair ZIP',
            description: msg,
          });
        }
        return;
      }
      for (const item of extracted) {
        const leaf = item.relativeName.split('/').pop() || item.relativeName;
        downloadBlobAsFile(item.blob, leaf);
      }
      addToast({
        type: 'success',
        title: 'Download dos arquivos do ZIP iniciado',
        description: `${extracted.length} ${extracted.length === 1 ? 'arquivo baixado' : 'arquivos baixados'}.`,
      });
    },
    [
      addToast,
      createTask,
      loadDirectoryContents,
      permissionMode,
      refreshRecursiveIndex,
      rootHandle,
      updateTask,
      updateTaskThrottled,
    ]
  );

  const rootName = rootHandle?.name ?? fallbackTree?.rootName ?? null;

  // Hydrate per-workspace tags, local notes, activity history & media auto-resume whenever workspaceKey changes
  useEffect(() => {
    let cancelled = false;
    void loadWorkspaceAnnotations(workspaceKey).then((map) => {
      if (!cancelled) setAnnotationsMap(map);
    });
    void loadWorkspaceActivity(workspaceKey).then((map) => {
      if (!cancelled) setActivityMap(map);
    });
    void loadMediaResumeMap(workspaceKey).then(async (map) => {
      if (!cancelled) setMediaResumeMap(map);
      // Installed app: bring in what was watched on the phone (newest wins).
      const root = rootHandleRef.current;
      if (!root || !isDesktopApp()) return;
      const shared = await pullSharedProgress(root).catch(() => []);
      let merged = map;
      for (const rec of shared) {
        const local = merged[rec.path];
        if (local && local.updatedAt >= rec.updatedAt) continue;
        merged = await saveMediaResumePosition(workspaceKey, rec);
      }
      if (!cancelled && merged !== map) setMediaResumeMap(merged);
    });
    void loadPinnedFolders(workspaceKey).then((list) => {
      if (!cancelled) setPinnedFolders(list);
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceKey]);

  // --- Study Keep Notes (Direct local HD Markdown persistence in "<root>/Notas de Estudo/") ---
  const reloadStudyNotesFromSource = useCallback(async () => {
    setLoadingStudyNotes(true);
    try {
      if (rootHandle && permissionMode === 'granted') {
        const { notes: diskNotes } = await loadStudyNotesFromDisk(rootHandle);
        const fallbackDrafts = await loadFallbackStudyNotes('default');
        setStudyNotes(diskNotes);
        setHasUnsyncedStudyDrafts(fallbackDrafts.length > 0);
      } else if (fallbackTree) {
        const [treeNotes, cachedNotes] = await Promise.all([
          loadStudyNotesFromFallbackTree(fallbackTree),
          loadFallbackStudyNotes(workspaceKey),
        ]);
        const merged = new Map<string, StudyNote>();
        for (const n of treeNotes) merged.set(n.id, n);
        for (const n of cachedNotes) merged.set(n.id, n);
        setStudyNotes(
          Array.from(merged.values()).sort((a, b) => b.updatedAt - a.updatedAt)
        );
        setHasUnsyncedStudyDrafts(false);
      } else {
        const drafts = await loadFallbackStudyNotes('default');
        setStudyNotes(drafts.sort((a, b) => b.updatedAt - a.updatedAt));
        setHasUnsyncedStudyDrafts(drafts.length > 0);
      }
    } catch {
      // Keep current notes state if folder is temporarily locked
    } finally {
      setLoadingStudyNotes(false);
    }
  }, [fallbackTree, permissionMode, rootHandle, workspaceKey]);

  useEffect(() => {
    void reloadStudyNotesFromSource();
  }, [reloadStudyNotesFromSource]);

  const markStudyNoteSaving = useCallback((noteId: string, saving: boolean) => {
    setSavingStudyNoteIds((prev) => {
      const next = new Set(prev);
      if (saving) next.add(noteId);
      else next.delete(noteId);
      return next;
    });
  }, []);

  const handleCreateStudyNote = useCallback(
    async (note: StudyNote) => {
      setStudyNotes((prev) => [note, ...prev.filter((n) => n.id !== note.id)]);

      if (rootHandle && permissionMode === 'granted') {
        markStudyNoteSaving(note.id, true);
        try {
          const saved = await saveStudyNoteToDisk(rootHandle, note);
          const finalized: StudyNote = {
            ...note,
            fileName: saved.fileName,
            updatedAt: saved.lastModified || note.updatedAt,
          };
          setStudyNotes((prev) =>
            prev.map((n) => (n.id === note.id ? finalized : n))
          );
          recordFileActivity(
            `${STUDY_NOTES_DIR_NAME}/${saved.fileName}`,
            'created',
            note.subject || 'Nota de Estudo'
          );
          addToast({
            type: 'success',
            title: 'Nota salva diretamente no HD',
            description: `${STUDY_NOTES_DIR_NAME}/${saved.fileName}`,
          });
        } catch (err) {
          addToast({
            type: 'error',
            title: 'Falha ao gravar nota no HD',
            description:
              err instanceof Error
                ? err.message
                : 'Erro de permissão ou arquivo bloqueado no disco.',
            action: {
              label: 'Baixar cópia (.md)',
              onClick: () =>
                downloadBlobAsFile(
                  createStudyNoteMarkdownBlob(note),
                  note.fileName || 'nota-estudo.md'
                ),
            },
          });
        } finally {
          markStudyNoteSaving(note.id, false);
        }
      } else {
        const scope = fallbackTree ? workspaceKey : 'default';
        setStudyNotes((prev) => {
          void saveFallbackStudyNotes(scope, prev);
          return prev;
        });
        if (!fallbackTree) setHasUnsyncedStudyDrafts(true);
        addToast({
          type: 'info',
          title: 'Nota salva em cache local',
          description:
            'Conecte uma pasta do HD para gravar automaticamente em Notas de Estudo/.',
        });
      }
    },
    [
      addToast,
      fallbackTree,
      markStudyNoteSaving,
      permissionMode,
      recordFileActivity,
      rootHandle,
      workspaceKey,
    ]
  );

  const handleUpdateStudyNote = useCallback(
    async (note: StudyNote, previousFileName?: string) => {
      setStudyNotes((prev) =>
        prev
          .map((n) => (n.id === note.id ? note : n))
          .sort((a, b) => b.updatedAt - a.updatedAt)
      );

      if (rootHandle && permissionMode === 'granted') {
        markStudyNoteSaving(note.id, true);
        try {
          const saved = await saveStudyNoteToDisk(
            rootHandle,
            note,
            previousFileName
          );
          const finalized: StudyNote = {
            ...note,
            fileName: saved.fileName,
          };
          setStudyNotes((prev) =>
            prev.map((n) => (n.id === note.id ? finalized : n))
          );
          recordFileActivity(
            `${STUDY_NOTES_DIR_NAME}/${saved.fileName}`,
            'modified',
            note.subject || 'Nota de Estudo'
          );
        } catch (err) {
          addToast({
            type: 'error',
            title: 'Não foi possível salvar alteração no HD',
            description:
              err instanceof Error
                ? err.message
                : 'Arquivo bloqueado ou permissão revogada.',
            action: {
              label: 'Baixar cópia (.md)',
              onClick: () =>
                downloadBlobAsFile(
                  createStudyNoteMarkdownBlob(note),
                  note.fileName || 'nota-estudo.md'
                ),
            },
          });
        } finally {
          markStudyNoteSaving(note.id, false);
        }
      } else {
        const scope = fallbackTree ? workspaceKey : 'default';
        setStudyNotes((prev) => {
          void saveFallbackStudyNotes(scope, prev);
          return prev;
        });
      }
    },
    [
      addToast,
      fallbackTree,
      markStudyNoteSaving,
      permissionMode,
      recordFileActivity,
      rootHandle,
      workspaceKey,
    ]
  );

  const handleDeleteStudyNotePermanently = useCallback(
    async (note: StudyNote) => {
      if (rootHandle && permissionMode === 'granted') {
        markStudyNoteSaving(note.id, true);
        try {
          await deleteStudyNoteFromDisk(rootHandle, note.fileName);
          setStudyNotes((prev) => prev.filter((n) => n.id !== note.id));
          addToast({
            type: 'info',
            title: 'Arquivo de nota excluído do HD',
            description: `${STUDY_NOTES_DIR_NAME}/${note.fileName}`,
          });
        } catch (err) {
          addToast({
            type: 'error',
            title: 'Erro ao excluir nota do HD',
            description:
              err instanceof Error
                ? err.message
                : 'Não foi possível remover o arquivo do disco.',
          });
        } finally {
          markStudyNoteSaving(note.id, false);
        }
      } else {
        const scope = fallbackTree ? workspaceKey : 'default';
        setStudyNotes((prev) => {
          const next = prev.filter((n) => n.id !== note.id);
          void saveFallbackStudyNotes(scope, next);
          return next;
        });
      }
    },
    [
      addToast,
      fallbackTree,
      markStudyNoteSaving,
      permissionMode,
      rootHandle,
      workspaceKey,
    ]
  );

  const handleSyncStudyDraftsToDisk = useCallback(async () => {
    if (!rootHandle || permissionMode !== 'granted') return;
    const drafts = await loadFallbackStudyNotes('default');
    if (drafts.length === 0) {
      setHasUnsyncedStudyDrafts(false);
      return;
    }
    let writtenCount = 0;
    for (const draft of drafts) {
      try {
        await saveStudyNoteToDisk(rootHandle, draft);
        writtenCount += 1;
      } catch {
        // Continue syncing remaining notes
      }
    }
    if (writtenCount > 0) {
      await saveFallbackStudyNotes('default', []);
      setHasUnsyncedStudyDrafts(false);
      await reloadStudyNotesFromSource();
      addToast({
        type: 'success',
        title: `${writtenCount} ${writtenCount === 1 ? 'nota gravada' : 'notas gravadas'} no HD`,
        description: `Salvas na pasta ${STUDY_NOTES_DIR_NAME}/`,
      });
    }
  }, [addToast, permissionMode, reloadStudyNotesFromSource, rootHandle]);

  const activeStudyNotesCount = useMemo(
    () => studyNotes.filter((n) => !n.trashed && !n.archived).length,
    [studyNotes]
  );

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

  // Determine whether current 2 selected files can be side-by-side compared (Text/Code, Spreadsheets, or Images)
  const comparablePair = useMemo<[LocalEntry, LocalEntry] | null>(() => {
    if (selectedEntries.length !== 2) return null;
    const [a, b] = selectedEntries;
    if (a.kind !== 'file' || b.kind !== 'file') return null;
    const isTextLike = (e: LocalEntry) =>
      e.editorKind === 'text' || e.extension.toLowerCase() === 'csv';
    const isSheetLike = (e: LocalEntry) =>
      e.editorKind === 'spreadsheet' ||
      ['xlsx', 'xls', 'ods', 'csv'].includes(e.extension.toLowerCase());
    const isImgLike = (e: LocalEntry) => isImageExtension(e.extension);
    if (
      (isTextLike(a) && isTextLike(b)) ||
      (isSheetLike(a) && isSheetLike(b)) ||
      (isImgLike(a) && isImgLike(b))
    ) {
      return [a, b];
    }
    return null;
  }, [selectedEntries]);

  // Save companion/derived files (DOCX->PDF, PDF split, PDF->PNG, Image convert, Vault .ldenc)
  const handleSaveCompanionFile = useCallback(
    async (
      fileName: string,
      data: Blob | Uint8Array,
      mimeType: string,
      parentPathOverride?: string,
      options?: { trackTask?: boolean; forceGoogleDrive?: boolean }
    ) => {
      const targetParentPath =
        parentPathOverride !== undefined
          ? parentPathOverride
          : openEntry?.parentPath ?? currentPath;

      if (
        options?.forceGoogleDrive ||
        isDriveLocalEntryPath(targetParentPath) ||
        (openEntry && isDriveLocalEntryPath(openEntry.path)) ||
        (activeSection === 'google-drive' && (!rootHandle || permissionMode !== 'granted'))
      ) {
        const blobPart: BlobPart =
          data instanceof Uint8Array
            ? new Uint8Array(data).buffer
            : data;
        const file = new File([blobPart], fileName, {
          type: mimeType || 'application/octet-stream',
        });
        gdrive.requestDriveUpload([{ file }], {
          title: `Salvar "${fileName}" no Google Drive`,
        });
        return;
      }

      if (rootHandle && permissionMode === 'granted') {
        const shouldTrack = options?.trackTask !== false;
        const taskCtx = shouldTrack
          ? createTask(`Salvando "${fileName}"`, true)
          : null;
        const totalBytes = data instanceof Blob ? data.size : data.byteLength;
        const startedAt = performance.now();

        if (taskCtx) {
          updateTask(taskCtx.taskId, {
            progress: 0,
            bytesTransferred: 0,
            totalBytes,
            currentItemName: fileName,
          });
        }

        try {
          const targetDir = await resolveDirectoryByPath(
            rootHandle,
            targetParentPath
          );
          const created = await writeNewBinaryFileInDirectory(
            targetDir,
            targetParentPath,
            fileName,
            data,
            {
              signal: taskCtx?.signal,
              onProgress: (written, total) => {
                if (!taskCtx) return;
                const elapsed = Math.max(
                  0.05,
                  (performance.now() - startedAt) / 1000
                );
                updateTaskThrottled(taskCtx.taskId, {
                  progress:
                    total > 0 ? Math.min(99, Math.round((written / total) * 100)) : 50,
                  bytesTransferred: written,
                  totalBytes: total,
                  speedBps: written / elapsed,
                  currentItemName: fileName,
                });
              },
            }
          );
          recordFileActivity(
            created.path,
            'created',
            `Gerado em "${targetParentPath || rootHandle.name}"`
          );
          await loadDirectoryContents(currentPath);
          setSplitRefreshSignal((n) => n + 1);
          void refreshRecursiveIndex(rootHandle);
          if (taskCtx) {
            updateTask(taskCtx.taskId, {
              status: 'done',
              progress: 100,
              bytesTransferred: totalBytes,
              totalBytes,
              currentItemName: undefined,
              detail: `${created.name} (${formatBytes(created.size)})`,
            });
          }
          addToast({
            type: 'success',
            title: 'Arquivo salvo no HD local',
            description: `"${created.name}" gravado em "${targetParentPath || rootHandle.name}".`,
          });
        } catch (err) {
          if (taskCtx) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              updateTask(taskCtx.taskId, {
                status: 'cancelled',
                detail: 'Gravação cancelada',
              });
              return;
            }
            updateTask(taskCtx.taskId, {
              status: 'error',
              detail: err instanceof Error ? err.message : 'Erro ao gravar.',
            });
          }
          throw err;
        }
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
      createTask,
      currentPath,
      loadDirectoryContents,
      openEntry?.parentPath,
      permissionMode,
      recordFileActivity,
      refreshRecursiveIndex,
      rootHandle,
      updateTask,
      updateTaskThrottled,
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

  const selectedVideoEntries = useMemo(
    () =>
      selectedEntries.filter(
        (e) => e.kind === 'file' && isVideoExtension(e.extension)
      ),
    [selectedEntries]
  );

  const handleSaveConvertedVideoFile = useCallback(
    async (
      sourceEntry: LocalEntry,
      outputFileName: string,
      blob: Blob
    ) => {
      if (!rootHandle || permissionMode !== 'granted') {
        downloadBlobAsFile(blob, outputFileName, blob.type);
        return;
      }
      const targetDir = await resolveDirectoryByPath(
        rootHandle,
        sourceEntry.parentPath
      );
      lastInternalMutationAtRef.current = Date.now();
      await writeNewBinaryFileInDirectory(
        targetDir,
        sourceEntry.parentPath,
        outputFileName,
        blob
      );
      lastInternalMutationAtRef.current = Date.now();
      await loadDirectoryContents(currentPathRef.current);
      void refreshRecursiveIndex(rootHandle);
      publishFsSyncEvent({
        type: 'mutated',
        sourceTabId: activeTabIdRef.current,
        workspaceId: activeWorkspaceIdRef.current,
        workspaceName: rootHandle.name,
        action: 'created',
        affectedParentPaths: [sourceEntry.parentPath],
      });
    },
    [loadDirectoryContents, permissionMode, refreshRecursiveIndex, rootHandle]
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
      const totalBytes = items.reduce((sum, item) => sum + item.data.byteLength, 0);
      const totalItems = items.length;
      const startedAt = performance.now();
      let bytesTransferred = 0;

      const { taskId, signal } = createTask(`Extraindo ${archiveName}`, true);
      updateTask(taskId, {
        progress: 0,
        bytesTransferred: 0,
        totalBytes,
        completedItems: 0,
        totalItems,
        currentItemName: items[0].relativePath,
      });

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
          bytesTransferred += item.data.byteLength;
          const elapsed = Math.max(0.05, (performance.now() - startedAt) / 1000);
          updateTaskThrottled(
            taskId,
            {
              progress:
                totalBytes > 0
                  ? Math.round((bytesTransferred / totalBytes) * 100)
                  : Math.round(((i + 1) / totalItems) * 100),
              bytesTransferred,
              totalBytes,
              speedBps: bytesTransferred / elapsed,
              completedItems: extracted,
              totalItems,
              currentItemName: fileName,
            },
            i === items.length - 1
          );
        }

        await loadDirectoryContents(currentPath);
        setSplitRefreshSignal((n) => n + 1);
        void refreshRecursiveIndex(rootHandle);

        if (!signal.aborted) {
          updateTask(taskId, {
            status: 'done',
            progress: 100,
            bytesTransferred: totalBytes,
            totalBytes,
            completedItems: extracted,
            totalItems,
            currentItemName: undefined,
            detail: `${extracted} arquivo(s) em "${folderBase}" (${formatBytes(totalBytes)})`,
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
      updateTaskThrottled,
    ]
  );

  // Desktop extraction with 7-Zip / UnRAR / tar; asks for the password when needed.
  const [passwordRequest, setPasswordRequest] = useState<{ entry: LocalEntry; wrong: boolean } | null>(null);
  const extractArchiveNative = useCallback(
    async (archiveEntry: LocalEntry, password?: string) => {
      if (!rootHandle) return;
      const baseName = archiveEntry.name.replace(/\.(tar\.gz|tgz|zip|rar|7z|tar|gz)$/i, '');
      const destRel = archiveEntry.parentPath ? `${archiveEntry.parentPath}/${baseName}` : baseName;
      const { taskId } = createTask(`Extraindo ${archiveEntry.name} (nativo)`, false);
      try {
        const res = await nativeExtractArchiveToFolder(rootHandle, archiveEntry.path, destRel, password);
        if (res.needsPassword) {
          updateTask(taskId, {
            status: 'cancelled',
            detail: password ? 'Senha incorreta.' : 'Aguardando a senha.',
          });
          setPasswordRequest({ entry: archiveEntry, wrong: Boolean(password) });
          return;
        }
        if (!res.ok) {
          updateTask(taskId, { status: 'error', detail: res.error || 'Falha na extração nativa.' });
          addToast({
            type: 'error',
            title: 'Falha ao extrair no Desktop',
            description: res.error || 'Instale 7-Zip ou WinRAR para descompactar este formato.',
          });
          return;
        }
        await loadDirectoryContents(currentPath);
        void refreshRecursiveIndex(rootHandle);
        updateTask(taskId, { status: 'done', progress: 100, detail: `Extraído em "${baseName}"` });
        addToast({
          type: 'success',
          title: 'Arquivo extraído com sucesso',
          description: `Conteúdo salvo na pasta "${baseName}".`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao extrair arquivo.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({ type: 'error', title: 'Erro ao extrair arquivo', description: msg });
      }
    },
    [addToast, createTask, currentPath, loadDirectoryContents, refreshRecursiveIndex, rootHandle, updateTask]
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
        if (err instanceof Error && /encrypted/i.test(err.message)) {
          if (isDesktopApp() && rootHandle) {
            await extractArchiveNative(entry);
          } else {
            addToast({
              type: 'warning',
              title: 'ZIP protegido por senha',
              description: 'A extração com senha funciona no aplicativo instalado (com 7-Zip ou WinRAR).',
            });
          }
          return;
        }
        addToast({
          type: 'error',
          title: 'Não foi possível ler o arquivo ZIP',
          description:
            err instanceof Error ? err.message : 'Arquivo corrompido ou inválido.',
        });
      }
    },
    [addToast, extractArchiveNative, handleExtractZipFiles, rootHandle]
  );

  // Client-side offline conversion first, with server streaming fallback
  const handleConvertEntry = useCallback(
    async (entry: LocalEntry, targetExt: string) => {
      const { taskId, signal } = createTask(
        `Convertendo ${entry.name} → .${targetExt.toUpperCase()}`,
        true
      );
      try {
        const file = await readEntryFile(entry);
        const localResult = await tryLocalConvert({
          file,
          fileName: entry.name,
          targetFormat: targetExt,
          onProgress: (progress, stage) => {
            updateTask(taskId, { progress, detail: stage });
          },
        });
        if (signal.aborted) return;

        const result =
          localResult ??
          (await runServerConvertJob({
            file,
            fileName: entry.name,
            targetFormat: targetExt,
            signal,
            onProgress: (progress, stage) => {
              updateTask(taskId, { progress, detail: stage });
            },
          }));
        await handleSaveCompanionFile(
          result.fileName,
          result.blob,
          result.mimeType,
          entry.parentPath,
          { trackTask: false, forceGoogleDrive: isDriveLocalEntryPath(entry.path) }
        );
        recordFileActivity(
          entry.path,
          'converted',
          `Convertido ${localResult ? 'offline ' : ''}para .${targetExt.toUpperCase()} (${result.fileName})`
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
          entry.parentPath,
          { trackTask: false, forceGoogleDrive: isDriveLocalEntryPath(entry.path) }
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
          completedItems: i,
          totalItems: selectedPdfEntries.length,
          currentItemName: pdfEntry.name,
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
        currentPath,
        { trackTask: false }
      );
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        completedItems: selectedPdfEntries.length,
        totalItems: selectedPdfEntries.length,
        currentItemName: undefined,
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

  // Combine 1+ selected images into a single PDF directly in active folder (100% client-side)
  const handleBatchImagesToPdf = useCallback(async () => {
    if (selectedImageEntries.length === 0) return;
    const targets = [...selectedImageEntries];
    const { taskId, signal } = createTask(
      `Gerando PDF com ${targets.length} ${targets.length === 1 ? 'imagem' : 'imagens'}`,
      true
    );
    try {
      const items: Array<{ blob: Blob; name: string }> = [];
      for (let i = 0; i < targets.length; i++) {
        if (signal.aborted) return;
        const imgEntry = targets[i];
        updateTask(taskId, {
          progress: Math.round((i / targets.length) * 35),
          completedItems: i,
          totalItems: targets.length,
          currentItemName: imgEntry.name,
          detail: `Lendo ${imgEntry.name}...`,
        });
        const file = await readEntryFile(imgEntry);
        items.push({ blob: file, name: imgEntry.name });
      }
      if (signal.aborted) return;
      const pdfBytes = await buildImagesToPdf(items, (progress, stage) => {
        updateTask(taskId, {
          progress: 35 + Math.round((progress / 100) * 60),
          detail: stage,
        });
      });
      if (signal.aborted) return;
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const outName = `Imagens_PDF_${stamp}.pdf`;
      await handleSaveCompanionFile(
        outName,
        pdfBytes,
        'application/pdf',
        currentPath,
        { trackTask: false }
      );
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        completedItems: targets.length,
        totalItems: targets.length,
        currentItemName: undefined,
        detail: `${outName} (${formatBytes(pdfBytes.byteLength)})`,
      });
      setSelectedPaths(new Set());
    } catch (err) {
      if (signal.aborted) return;
      const msg = err instanceof Error ? err.message : 'Erro ao gerar PDF.';
      updateTask(taskId, { status: 'error', detail: msg });
      addToast({
        type: 'error',
        title: 'Falha ao gerar PDF das imagens',
        description: msg,
      });
    }
  }, [
    addToast,
    createTask,
    currentPath,
    handleSaveCompanionFile,
    selectedImageEntries,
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
          completedItems: i,
          totalItems: targets.length,
          currentItemName: imgEntry.name,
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
            imgEntry.parentPath,
            { trackTask: false }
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

  // Fast SHA-256 fingerprint comparison for smart duplicate conflict handling
  const areFilesContentIdentical = useCallback(
    async (fileA: File, fileB: File): Promise<boolean> => {
      if (fileA.size !== fileB.size) return false;
      if (fileA.size === 0) return true;
      const hashFile = async (f: File): Promise<string> => {
        const FULL_CAP = 16 * 1024 * 1024;
        const SLICE = 64 * 1024;
        let buf: ArrayBuffer;
        if (f.size <= FULL_CAP) {
          buf = await f.arrayBuffer();
        } else {
          const head = await f.slice(0, SLICE).arrayBuffer();
          const midStart = Math.max(0, Math.floor(f.size / 2 - SLICE / 2));
          const mid = await f.slice(midStart, midStart + SLICE).arrayBuffer();
          const tail = await f.slice(f.size - SLICE, f.size).arrayBuffer();
          const merged = new Uint8Array(
            head.byteLength + mid.byteLength + tail.byteLength
          );
          merged.set(new Uint8Array(head), 0);
          merged.set(new Uint8Array(mid), head.byteLength);
          merged.set(new Uint8Array(tail), head.byteLength + mid.byteLength);
          buf = merged.buffer;
        }
        const digest = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      };
      try {
        const [ha, hb] = await Promise.all([hashFile(fileA), hashFile(fileB)]);
        return ha === hb;
      } catch {
        return false;
      }
    },
    []
  );

  // Recursively remove empty directories left behind after moving files
  const pruneEmptyDirectories = useCallback(
    async (
      root: ExtendedFileSystemDirectoryHandle,
      touchedParents: Set<string>,
      stopAtPath: string
    ): Promise<number> => {
      const normStop = stopAtPath.replace(/^\/+|\/+$/g, '');
      const sorted = Array.from(touchedParents)
        .map((p) => p.replace(/^\/+|\/+$/g, ''))
        .filter((p) => p.length > 0 && p !== normStop)
        .sort((a, b) => b.split('/').length - a.split('/').length);

      let removed = 0;
      const visited = new Set<string>();
      for (const startPath of sorted) {
        let cur = startPath;
        while (cur && cur !== normStop) {
          if (visited.has(cur)) break;
          visited.add(cur);
          try {
            const dirHandle = await resolveDirectoryByPath(root, cur);
            // Windows/macOS leave hidden files behind; with only those the folder looks empty.
            let isEmpty = true;
            const junk: string[] = [];
            for await (const entry of dirHandle.values()) {
              if (entry.kind === 'file' && /^(thumbs\.db|desktop\.ini|\.ds_store)$/i.test(entry.name)) {
                junk.push(entry.name);
                continue;
              }
              isEmpty = false;
              break;
            }
            if (!isEmpty) break;
            for (const name of junk) await dirHandle.removeEntry(name);
            const segs = cur.split('/');
            const leaf = segs.pop()!;
            const parentPath = segs.join('/');
            const parentHandle = await resolveDirectoryByPath(root, parentPath);
            await parentHandle.removeEntry(leaf);
            removed += 1;
            cur = parentPath;
          } catch {
            break;
          }
        }
      }
      return removed;
    },
    []
  );

  // Automatic Folder Organizer ("Organizar arquivos")
  const handleOrganizeCurrentFolder = useCallback(
    async (
      groups: OrganizeFolderPlanGroup[],
      options: OrganizeExecutionOptions
    ) => {
      if (!rootHandle || permissionMode !== 'granted' || groups.length === 0) {
        return;
      }
      const totalFiles = groups.reduce((sum, g) => sum + g.files.length, 0);
      if (totalFiles === 0) return;

      const basePath = options.basePath ?? currentPath;
      const modeLabel = (
        formatOrganizeModesLabel(options.mode, options.modes) ||
        'organização personalizada'
      ).toLowerCase();
      const isCopy = options.operation === 'copy';
      const { taskId, signal } = createTask(
        `${isCopy ? 'Copiando e organizando' : 'Organizando'} arquivos por ${modeLabel}`,
        true
      );
      updateTask(taskId, {
        progress: 0,
        completedItems: 0,
        totalItems: totalFiles,
        currentItemName: groups[0].files[0]?.name,
      });

      let doneCount = 0;
      let skippedCount = 0;
      let duplicateQuarantinedCount = 0;
      let emptyFoldersRemoved = 0;
      let processed = 0;
      let firstError: string | null = null;
      const movedRemaps: { oldPath: string; newPath: string; isDir: boolean }[] = [];
      const movedUndoItems: { entry: LocalEntry; originalParentPath: string }[] = [];
      const historyMoves: OrganizeHistoryMove[] = [];
      const touchedSourceParents = new Set<string>();
      /** Destination folders created by this run (removed again if nothing lands in them). */
      const createdTargets = new Set<string>();

      try {
        const perm = await requestHandlePermission(rootHandle, 'readwrite');
        if (perm !== 'granted') {
          throw new Error(
            'Permissão de leitura e escrita necessária para organizar pastas.'
          );
        }
        const baseDirHandle = await resolveDirectoryByPath(rootHandle, basePath);
        const sourceParentCache = new Map<
          string,
          Promise<ExtendedFileSystemDirectoryHandle>
        >();
        const getSourceParent = (parentPath: string) => {
          let p = sourceParentCache.get(parentPath);
          if (!p) {
            p = resolveDirectoryByPath(rootHandle, parentPath);
            sourceParentCache.set(parentPath, p);
          }
          return p;
        };
        let quarantineDirHandle: ExtendedFileSystemDirectoryHandle | null = null;

        for (const group of groups) {
          if (signal.aborted) break;
          const isFlattenRoot = group.folderName === '.';
          const segments = isFlattenRoot
            ? []
            : group.folderName
                .split('/')
                .map((s) => s.trim())
                .filter(Boolean);
          if (!isFlattenRoot && segments.length === 0) continue;

          let targetDirHandle = baseDirHandle;
          let walked = basePath;
          for (const seg of segments) {
            walked = walked ? `${walked}/${seg}` : seg;
            const existed = await targetDirHandle.getDirectoryHandle(seg).then(() => true, () => false);
            targetDirHandle = await targetDirHandle.getDirectoryHandle(seg, {
              create: true,
            });
            if (!existed) createdTargets.add(walked);
          }
          const targetDirPath = isFlattenRoot
            ? basePath
            : basePath
              ? `${basePath}/${segments.join('/')}`
              : segments.join('/');

          // Pre-scan destination names once so non-colliding moves/copies run in parallel
          const existingInTarget =
            await DirectoryNameReservation.fromDirectory(targetDirHandle);
          const duplicateNamesInGroup = new Set<string>();
          const seenInGroup = new Set<string>();
          for (const f of group.files) {
            const low = f.name.toLowerCase();
            if (seenInGroup.has(low) || existingInTarget.has(low)) {
              duplicateNamesInGroup.add(low);
            }
            seenInGroup.add(low);
          }
          const hasGroupCollisions = duplicateNamesInGroup.size > 0;

          await runAdaptiveTransferPool(
            group.files,
            (f) => f.size,
            async (fileEntry) => {
              if (signal.aborted) {
                throw new DOMException('Operação cancelada pelo usuário.', 'AbortError');
              }
              processed += 1;
              updateTaskThrottled(
                taskId,
                {
                  progress: Math.round((processed / totalFiles) * 100),
                  completedItems: doneCount,
                  totalItems: totalFiles,
                  currentItemName: fileEntry.name,
                },
                processed === 1 || processed === totalFiles
              );
              try {
                if (!isCopy && fileEntry.parentPath === targetDirPath) {
                  skippedCount += 1;
                  return;
                }

                let effectiveTargetDirPath = targetDirPath;
                let effectiveTargetDirHandle = targetDirHandle;
                const mayExist =
                  hasGroupCollisions &&
                  duplicateNamesInGroup.has(fileEntry.name.toLowerCase());
                const exists = mayExist
                  ? await entryExistsInDirectory(targetDirHandle, fileEntry.name)
                  : false;

                if (exists && options.conflictMode === 'skip') {
                  skippedCount += 1;
                  return;
                }

                if (
                  exists &&
                  (options.conflictMode === 'skip-identical' ||
                    options.conflictMode === 'quarantine-duplicate')
                ) {
                  try {
                    const existingHandle = await targetDirHandle.getFileHandle(
                      fileEntry.name
                    );
                    const [srcFile, dstFile] = await Promise.all([
                      readEntryFile(fileEntry),
                      existingHandle.getFile(),
                    ]);
                    const identical = await areFilesContentIdentical(
                      srcFile,
                      dstFile
                    );
                    if (identical) {
                      if (options.conflictMode === 'skip-identical') {
                        skippedCount += 1;
                        return;
                      }
                      if (!quarantineDirHandle) {
                        quarantineDirHandle =
                          await baseDirHandle.getDirectoryHandle(
                            '_Duplicados',
                            { create: true }
                          );
                      }
                      effectiveTargetDirHandle = quarantineDirHandle;
                      effectiveTargetDirPath = basePath
                        ? `${basePath}/_Duplicados`
                        : '_Duplicados';
                      duplicateQuarantinedCount += 1;
                    }
                  } catch {
                    // Fall through to keep-both if comparison fails
                  }
                }

                const conflictResolution =
                  options.conflictMode === 'replace'
                    ? 'replace'
                    : options.conflictMode === 'keep-both-numbered'
                      ? 'keep-both-numbered'
                      : 'keep-both';
                const sourceParentDirHandle = await getSourceParent(
                  fileEntry.parentPath
                );

                const resultEntry = await moveOrCopyEntryToDirectory(
                  rootHandle,
                  fileEntry,
                  effectiveTargetDirPath,
                  options.operation,
                  {
                    signal,
                    conflictResolution,
                    sourceParentDirHandle,
                    targetDirHandle: effectiveTargetDirHandle,
                    skipPermissionCheck: true,
                  }
                );
                doneCount += 1;
                if (!isCopy && resultEntry.path !== fileEntry.path) {
                  touchedSourceParents.add(fileEntry.parentPath);
                  movedRemaps.push({
                    oldPath: fileEntry.path,
                    newPath: resultEntry.path,
                    isDir: false,
                  });
                  movedUndoItems.push({
                    entry: resultEntry,
                    originalParentPath: fileEntry.parentPath,
                  });
                  historyMoves.push({
                    fromPath: fileEntry.path,
                    toPath: resultEntry.path,
                    fileName: resultEntry.name,
                    fromParentPath: fileEntry.parentPath,
                    toParentPath: effectiveTargetDirPath,
                  });
                } else if (isCopy) {
                  recordFileActivity(
                    resultEntry.path,
                    'copied',
                    `Organizado por ${modeLabel}`
                  );
                }
              } catch (err) {
                if (err instanceof DOMException && err.name === 'AbortError') {
                  throw err;
                }
                if (!firstError) {
                  firstError =
                    err instanceof Error
                      ? err.message
                      : 'Erro ao processar arquivo durante organização.';
                }
              }
            },
            { maxSlots: hasGroupCollisions ? 1 : 6, signal }
          );
        }

        if (!signal.aborted && !isCopy && options.removeEmptyFolders && options.sweepEmptySubfolders) {
          // "Pasta + subpastas": folders that were empty before the run go away too.
          const walk = async (dir: ExtendedFileSystemDirectoryHandle, path: string) => {
            for await (const child of dir.values()) {
              if (child.kind !== 'directory' || child.name.startsWith('.')) continue;
              const childPath = path ? `${path}/${child.name}` : child.name;
              touchedSourceParents.add(childPath);
              await walk(child as ExtendedFileSystemDirectoryHandle, childPath);
            }
          };
          await walk(baseDirHandle, basePath);
        }
        if (
          !signal.aborted &&
          !isCopy &&
          options.removeEmptyFolders &&
          touchedSourceParents.size > 0
        ) {
          emptyFoldersRemoved = await pruneEmptyDirectories(
            rootHandle,
            touchedSourceParents,
            basePath
          );
        }
        // Folders made for files that ended up skipped or failed stay empty: undo them.
        if (createdTargets.size > 0) {
          await pruneEmptyDirectories(rootHandle, createdTargets, basePath);
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          firstError =
            firstError ??
            (err instanceof Error ? err.message : 'Falha ao organizar pasta.');
        }
      }

      if (movedRemaps.length > 0) {
        remapActivityPaths(movedRemaps);
        for (const m of movedRemaps) {
          recordFileActivity(
            m.newPath,
            'moved',
            `Organizado automaticamente por ${modeLabel}`
          );
        }
        const remapPath = (p: string): string => {
          const hit = movedRemaps.find((m) => m.oldPath === p);
          return hit ? hit.newPath : p;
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

      if (movedUndoItems.length > 0) {
        pushUndo({
          id: `undo-${Date.now()}`,
          type: 'move',
          label: `${movedUndoItems.length} ${
            movedUndoItems.length === 1
              ? 'arquivo organizado'
              : 'arquivos organizados'
          } em pastas`,
          movedEntries: movedUndoItems,
        });
      }

      if (workspaceKey && doneCount > 0) {
        appendOrganizeHistory(workspaceKey, {
          id: `orghist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          workspaceKey,
          timestamp: Date.now(),
          mode: options.mode,
          operation: options.operation,
          baseFolderPath: basePath,
          movedCount: doneCount,
          skippedCount,
          emptyFoldersRemoved,
          moves: historyMoves,
        });
      }

      setSelectedPaths(new Set());
      await loadDirectoryContents(currentPathRef.current);
      setSplitRefreshSignal((n) => n + 1);
      void refreshRecursiveIndex(rootHandle);

      if (signal.aborted) {
        updateTask(taskId, {
          status: 'cancelled',
          detail: `${doneCount}/${totalFiles} processado(s) antes do cancelamento`,
        });
        return;
      }

      updateTask(taskId, {
        status: doneCount > 0 || skippedCount > 0 ? 'done' : 'error',
        progress: 100,
        completedItems: doneCount,
        totalItems: totalFiles,
        currentItemName: undefined,
        detail:
          doneCount > 0
            ? `${doneCount}/${totalFiles} organizado(s)${
                skippedCount > 0 ? ` · ${skippedCount} ignorado(s)` : ''
              }${
                emptyFoldersRemoved > 0
                  ? ` · ${emptyFoldersRemoved} pasta(s) vazia(s) removida(s)`
                  : ''
              }`
            : skippedCount > 0
              ? `${skippedCount} já existente(s) na pasta destino`
              : firstError || 'Nenhum arquivo processado',
      });

      if (doneCount > 0) {
        const extras: string[] = [];
        if (skippedCount > 0) extras.push(`${skippedCount} pulados`);
        if (duplicateQuarantinedCount > 0) {
          extras.push(`${duplicateQuarantinedCount} em _Duplicados`);
        }
        if (emptyFoldersRemoved > 0) {
          extras.push(`${emptyFoldersRemoved} pasta(s) vazia(s) removida(s)`);
        }
        addToast({
          type: firstError ? 'warning' : 'success',
          title: isCopy
            ? 'Arquivos copiados e organizados'
            : 'Arquivos organizados em pastas',
          description: firstError
            ? `${doneCount} arquivo(s) organizados; alguns falharam: ${firstError}`
            : `${doneCount} ${
                doneCount === 1 ? 'arquivo organizado' : 'arquivos organizados'
              } em ${groups.length} ${groups.length === 1 ? 'pasta' : 'pastas'}${
                extras.length > 0 ? ` (${extras.join(' · ')})` : ''
              }.`,
        });
      } else if (skippedCount > 0 && !firstError) {
        addToast({
          type: 'info',
          title: 'Nenhum arquivo movido',
          description: `${skippedCount} arquivo(s) já estavam no destino ou eram idênticos.`,
        });
      } else if (firstError) {
        addToast({
          type: 'error',
          title: 'Falha ao organizar pasta',
          description: firstError,
        });
      }
    },
    [
      addToast,
      areFilesContentIdentical,
      createTask,
      currentPath,
      loadDirectoryContents,
      permissionMode,
      pruneEmptyDirectories,
      pushUndo,
      recordFileActivity,
      refreshRecursiveIndex,
      remapActivityPaths,
      rootHandle,
      updateTask,
      updateTaskThrottled,
      workspaceKey,
    ]
  );

  // Revert a previously persisted OrganizeHistoryRecord (works across reloads!)
  const handleRevertOrganizeHistory = useCallback(
    async (record: OrganizeHistoryRecord) => {
      if (
        !rootHandle ||
        permissionMode !== 'granted' ||
        record.moves.length === 0
      ) {
        return;
      }
      const { taskId, signal } = createTask(
        `Revertendo organização (${record.moves.length} itens)`,
        true
      );
      let restored = 0;
      let missing = 0;
      const touchedTargetParents = new Set<string>();
      const remaps: { oldPath: string; newPath: string; isDir: boolean }[] = [];

      try {
        const reversed = [...record.moves].reverse();
        for (let i = 0; i < reversed.length; i += 1) {
          if (signal.aborted) break;
          const m = reversed[i];
          updateTaskThrottled(
            taskId,
            {
              progress: Math.round(((i + 1) / reversed.length) * 100),
              completedItems: restored,
              totalItems: reversed.length,
              currentItemName: m.fileName,
            },
            i === 0 || i === reversed.length - 1
          );
          try {
            // Ensure original parent directory exists
            const origSegs = m.fromParentPath
              .replace(/^\/+|\/+$/g, '')
              .split('/')
              .filter(Boolean);
            let dirCursor = rootHandle;
            for (const seg of origSegs) {
              dirCursor = await dirCursor.getDirectoryHandle(seg, {
                create: true,
              });
            }

            const entryToRestore = await resolveFileByPath(rootHandle, m.toPath);
            if (!entryToRestore) {
              missing += 1;
              continue;
            }
            const movedBack = await moveOrCopyEntryToDirectory(
              rootHandle,
              entryToRestore,
              m.fromParentPath,
              'move',
              { signal, conflictResolution: 'keep-both' }
            );
            restored += 1;
            touchedTargetParents.add(m.toParentPath);
            remaps.push({
              oldPath: m.toPath,
              newPath: movedBack.path,
              isDir: false,
            });
          } catch {
            missing += 1;
          }
        }

        if (touchedTargetParents.size > 0) {
          await pruneEmptyDirectories(
            rootHandle,
            touchedTargetParents,
            record.baseFolderPath
          );
        }
      } finally {
        if (remaps.length > 0) {
          remapActivityPaths(remaps);
        }
        if (workspaceKey && restored > 0) {
          markOrganizeHistoryReverted(workspaceKey, record.id);
        }
        await loadDirectoryContents(currentPath);
        setSplitRefreshSignal((n) => n + 1);
        void refreshRecursiveIndex(rootHandle);
      }

      updateTask(taskId, {
        status: restored > 0 ? 'done' : 'error',
        progress: 100,
        completedItems: restored,
        totalItems: record.moves.length,
        detail: `${restored} arquivo(s) restaurado(s)${
          missing > 0 ? ` · ${missing} não encontrado(s)` : ''
        }`,
      });

      addToast({
        type: restored > 0 ? 'success' : 'warning',
        title:
          restored > 0
            ? 'Organização revertida'
            : 'Nenhum arquivo encontrado para reverter',
        description:
          restored > 0
            ? `${restored} arquivo(s) voltaram para suas pastas originais${
                missing > 0 ? ` (${missing} não encontrados)` : ''
              }.`
            : 'Os arquivos já podem ter sido movidos ou removidos manualmente.',
      });
    },
    [
      addToast,
      createTask,
      currentPath,
      loadDirectoryContents,
      permissionMode,
      pruneEmptyDirectories,
      refreshRecursiveIndex,
      remapActivityPaths,
      rootHandle,
      updateTask,
      updateTaskThrottled,
      workspaceKey,
    ]
  );

  // Batch Macro Workflow (Convert Images -> Rename -> Tag -> Zip)
  const handleRunBatchMacro = useCallback(
    async (config: BatchMacroConfig) => {
      if (config.entries.length === 0) return;
      const { taskId, signal } = createTask(
        `Fluxo em lote (${config.entries.length} ${
          config.entries.length === 1 ? 'arquivo' : 'arquivos'
        })`,
        true
      );
      let workingEntries = [...config.entries];

      const convertImageViaCanvas = async (
        file: File,
        format: 'webp' | 'jpeg' | 'png',
        qualityPct: number,
        maxDim: number
      ): Promise<{ blob: Blob; fileName: string; mimeType: string }> => {
        const mimeType =
          format === 'webp'
            ? 'image/webp'
            : format === 'jpeg'
              ? 'image/jpeg'
              : 'image/png';
        const url = URL.createObjectURL(file);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () =>
              reject(new Error('Falha ao decodificar imagem no navegador.'));
            el.src = url;
          });
          let targetW = img.naturalWidth || img.width;
          let targetH = img.naturalHeight || img.height;
          if (maxDim > 0 && (targetW > maxDim || targetH > maxDim)) {
            const ratio = Math.min(maxDim / targetW, maxDim / targetH);
            targetW = Math.max(1, Math.round(targetW * ratio));
            targetH = Math.max(1, Math.round(targetH * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Contexto Canvas 2D indisponível.');
          if (format === 'jpeg') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, targetW, targetH);
          }
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (b) =>
                b ? resolve(b) : reject(new Error('Falha ao codificar imagem.')),
              mimeType,
              format === 'png'
                ? undefined
                : Math.max(0.1, Math.min(1, qualityPct / 100))
            );
          });
          const dotIdx = file.name.lastIndexOf('.');
          const base = dotIdx > 0 ? file.name.slice(0, dotIdx) : file.name;
          const ext = format === 'jpeg' ? 'jpg' : format;
          return { blob, fileName: `${base}.${ext}`, mimeType };
        } finally {
          URL.revokeObjectURL(url);
        }
      };

      try {
        // Step 1: Optimize / Convert images
        if (config.optimizeImages && rootHandle && permissionMode === 'granted') {
          const nextWorking: LocalEntry[] = [];
          for (let i = 0; i < workingEntries.length; i++) {
            if (signal.aborted) break;
            const item = workingEntries[i];
            if (!isImageExtension(item.extension)) {
              nextWorking.push(item);
              continue;
            }
            updateTaskThrottled(taskId, {
              progress: Math.round((i / workingEntries.length) * 30),
              currentItemName: item.name,
              detail: `Convertendo imagem ${item.name}...`,
            });
            try {
              const file = await readEntryFile(item);
              let outResult: { blob: Blob; fileName: string; mimeType: string };
              try {
                const srv = await optimizeFileOnServer({
                  file,
                  fileName: item.name,
                  targetFormat: config.imageFormat,
                  quality: config.imageQuality,
                  maxWidth: config.imageMaxDim > 0 ? config.imageMaxDim : undefined,
                  maxHeight: config.imageMaxDim > 0 ? config.imageMaxDim : undefined,
                  signal,
                });
                outResult = {
                  blob: srv.blob,
                  fileName: srv.fileName,
                  mimeType: srv.mimeType,
                };
              } catch {
                outResult = await convertImageViaCanvas(
                  file,
                  config.imageFormat,
                  config.imageQuality,
                  config.imageMaxDim
                );
              }
              const targetDir = await resolveDirectoryByPath(
                rootHandle,
                item.parentPath
              );
              const created = await writeNewBinaryFileInDirectory(
                targetDir,
                item.parentPath,
                outResult.fileName,
                outResult.blob,
                { signal }
              );
              recordFileActivity(
                created.path,
                'converted',
                `Fluxo em lote (${config.imageFormat.toUpperCase()})`
              );
              nextWorking.push(created);
            } catch (err) {
              if (err instanceof DOMException && err.name === 'AbortError') {
                throw err;
              }
              nextWorking.push(item);
            }
          }
          workingEntries = nextWorking;
        }

        // Step 2: Rename sequentially
        if (config.renameFiles && rootHandle && permissionMode === 'granted') {
          const renamedList: LocalEntry[] = [];
          for (let i = 0; i < workingEntries.length; i++) {
            if (signal.aborted) break;
            const item = workingEntries[i];
            const seqStr = String(config.renameStartSeq + i).padStart(2, '0');
            const dotIdx = item.name.lastIndexOf('.');
            const base = dotIdx > 0 ? item.name.slice(0, dotIdx) : item.name;
            const ext = dotIdx > 0 ? item.name.slice(dotIdx) : '';
            const rawNew = `${config.renamePrefix}${base}${config.renameSuffix}_${seqStr}${ext}`;
            const safeNew = rawNew.replace(/[<>:"/\\|?*]+/g, '_').trim();
            updateTaskThrottled(taskId, {
              progress: 35 + Math.round((i / workingEntries.length) * 30),
              currentItemName: item.name,
              detail: `Renomeando para ${safeNew}...`,
            });
            try {
              const parentDir = await resolveDirectoryByPath(
                rootHandle,
                item.parentPath
              );
              const updated = await renameEntryInDirectory(
                parentDir,
                item,
                safeNew
              );
              remapActivityPaths([
                { oldPath: item.path, newPath: updated.path, isDir: false },
              ]);
              recordFileActivity(
                updated.path,
                'renamed',
                `Fluxo em lote (${item.name} → ${updated.name})`
              );
              renamedList.push(updated);
            } catch (err) {
              if (err instanceof DOMException && err.name === 'AbortError') {
                throw err;
              }
              renamedList.push(item);
            }
          }
          workingEntries = renamedList;
        }

        // Step 3: Apply Tags
        if (config.applyTags && config.tagIds.length > 0 && !signal.aborted) {
          updateTask(taskId, {
            progress: 70,
            detail: 'Aplicando etiquetas...',
          });
          setAnnotationsMap((prev) => {
            const nextMap = { ...prev };
            for (const item of workingEntries) {
              const curr = nextMap[item.path] ?? {
                tags: [],
                note: '',
                updatedAt: Date.now(),
              };
              const merged = Array.from(
                new Set([...curr.tags, ...config.tagIds])
              );
              nextMap[item.path] = {
                ...curr,
                tags: merged,
                updatedAt: Date.now(),
              };
            }
            void saveWorkspaceAnnotations(workspaceKey, nextMap);
            return nextMap;
          });
          for (const item of workingEntries) {
            recordFileActivity(
              item.path,
              'tagged',
              `${config.tagIds.length} etiqueta(s) aplicada(s) em lote`
            );
          }
        }

        // Step 4: Create ZIP package
        if (config.createZip && !signal.aborted) {
          const zipFileName = config.zipName.toLowerCase().endsWith('.zip')
            ? config.zipName
            : `${config.zipName}.zip`;
          updateTask(taskId, {
            progress: 80,
            currentItemName: zipFileName,
            detail: 'Gerando pacote .ZIP...',
          });
          const zipBlob = await createZipFromEntries(
            rootHandle,
            workingEntries,
            fallbackTree,
            {
              signal,
              onProgress: (p) => {
                updateTaskThrottled(taskId, {
                  progress: 80 + Math.round(p.progress * 0.18),
                  detail: p.detail,
                });
              },
            }
          );
          await handleSaveCompanionFile(
            zipFileName,
            zipBlob,
            'application/zip',
            currentPath,
            { trackTask: false }
          );
        }

        if (signal.aborted) {
          updateTask(taskId, {
            status: 'cancelled',
            detail: 'Fluxo em lote cancelado',
          });
          return;
        }

        setSelectedPaths(new Set());
        await loadDirectoryContents(currentPath);
        setSplitRefreshSignal((n) => n + 1);
        if (rootHandle) {
          void refreshRecursiveIndex(rootHandle);
        }
        updateTask(taskId, {
          status: 'done',
          progress: 100,
          currentItemName: undefined,
          detail: `${workingEntries.length} arquivo(s) processado(s)`,
        });
        addToast({
          type: 'success',
          title: 'Fluxo em lote concluído',
          description: `${workingEntries.length} ${
            workingEntries.length === 1
              ? 'arquivo processado'
              : 'arquivos processados'
          } com sucesso.`,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          updateTask(taskId, {
            status: 'cancelled',
            detail: 'Fluxo em lote cancelado',
          });
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Erro ao executar fluxo em lote.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Falha no fluxo em lote',
          description: msg,
        });
      }
    },
    [
      addToast,
      createTask,
      currentPath,
      fallbackTree,
      handleSaveCompanionFile,
      loadDirectoryContents,
      permissionMode,
      recordFileActivity,
      refreshRecursiveIndex,
      remapActivityPaths,
      rootHandle,
      updateTask,
      updateTaskThrottled,
      workspaceKey,
    ]
  );

  // Incremental Folder Sync (Local Mirror / Backup)
  const handleExecuteFolderSync = useCallback(
    async ({
      destHandle,
      destName,
      selectedItems,
      deleteExtras,
    }: {
      destHandle: ExtendedFileSystemDirectoryHandle;
      destName: string;
      selectedItems: SyncDiffEntry[];
      deleteExtras: boolean;
    }) => {
      if (selectedItems.length === 0) return;

      const writeItems = selectedItems.filter(
        (item) =>
          (item.kind === 'new' || item.kind === 'modified') && item.sourceFile
      );
      const extraItems = deleteExtras
        ? selectedItems.filter((item) => item.kind === 'extra')
        : [];
      const totalOps = writeItems.length + extraItems.length;
      if (totalOps === 0) return;

      const { taskId, signal } = createTask(
        `Espelhando para "${destName}"`,
        true
      );
      const totalBytes = writeItems.reduce((acc, it) => acc + it.sourceSize, 0);
      const startedAt = performance.now();
      let bytesTransferred = 0;
      let completedItems = 0;
      let copiedCount = 0;
      let deletedCount = 0;

      updateTask(taskId, {
        progress: 0,
        bytesTransferred: 0,
        totalBytes,
        completedItems: 0,
        totalItems: totalOps,
      });

      const resolveDestParent = async (
        relPath: string,
        createMissing: boolean
      ): Promise<{
        dir: ExtendedFileSystemDirectoryHandle;
        fileName: string;
      } | null> => {
        const parts = relPath.split('/').filter(Boolean);
        const fileName = parts.pop();
        if (!fileName) return null;
        let dir = destHandle;
        for (const seg of parts) {
          try {
            dir = (await dir.getDirectoryHandle(seg, {
              create: createMissing,
            })) as ExtendedFileSystemDirectoryHandle;
          } catch {
            return null;
          }
        }
        return { dir, fileName };
      };

      try {
        const perm = await requestHandlePermission(destHandle, 'readwrite');
        if (perm !== 'granted') {
          throw new Error(
            'Permissão de escrita negada na pasta de destino.'
          );
        }

        for (const item of writeItems) {
          if (signal.aborted) {
            throw new DOMException('Cancelado', 'AbortError');
          }
          const resolved = await resolveDestParent(item.relativePath, true);
          if (!resolved || !item.sourceFile) continue;

          const file = await item.sourceFile.getFile();
          const destFileHandle = (await resolved.dir.getFileHandle(
            resolved.fileName,
            { create: true }
          )) as unknown as {
            createWritable: () => Promise<FileSystemWritableFileStream>;
          };

          const writable = await destFileHandle.createWritable();
          try {
            const chunkSize = 256 * 1024;
            let offset = 0;
            while (offset < file.size) {
              if (signal.aborted) {
                throw new DOMException('Cancelado', 'AbortError');
              }
              const slice = file.slice(
                offset,
                Math.min(file.size, offset + chunkSize)
              );
              const buf = await slice.arrayBuffer();
              await writable.write(buf);
              offset += slice.size;
              bytesTransferred += slice.size;
              const elapsed = Math.max(
                0.05,
                (performance.now() - startedAt) / 1000
              );
              updateTaskThrottled(taskId, {
                progress:
                  totalBytes > 0
                    ? Math.min(
                        99,
                        Math.round((bytesTransferred / totalBytes) * 100)
                      )
                    : Math.round((completedItems / totalOps) * 100),
                bytesTransferred,
                totalBytes,
                speedBps: bytesTransferred / elapsed,
                completedItems,
                totalItems: totalOps,
                currentItemName: item.relativePath,
              });
            }
            await writable.close();
          } catch (innerErr) {
            try {
              await writable.abort();
            } catch {
              // ignore abort error
            }
            throw innerErr;
          }

          copiedCount += 1;
          completedItems += 1;
        }

        for (const extra of extraItems) {
          if (signal.aborted) {
            throw new DOMException('Cancelado', 'AbortError');
          }
          const resolved = await resolveDestParent(extra.relativePath, false);
          if (resolved) {
            try {
              await resolved.dir.removeEntry(resolved.fileName);
              deletedCount += 1;
            } catch {
              // Ignore missing target
            }
          }
          completedItems += 1;
          updateTaskThrottled(taskId, {
            progress: Math.min(99, Math.round((completedItems / totalOps) * 100)),
            completedItems,
            totalItems: totalOps,
            currentItemName: extra.relativePath,
          });
        }

        updateTask(taskId, {
          status: 'done',
          progress: 100,
          bytesTransferred: totalBytes,
          totalBytes,
          completedItems: totalOps,
          totalItems: totalOps,
          currentItemName: undefined,
          detail: `${copiedCount} copiado(s)${
            deletedCount > 0 ? ` · ${deletedCount} extra(s) removido(s)` : ''
          }`,
        });
        addToast({
          type: 'success',
          title: 'Sincronização concluída',
          description: `${copiedCount} arquivo(s) espelhado(s) em "${destName}"${
            deletedCount > 0 ? ` e ${deletedCount} removido(s)` : ''
          }.`,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          updateTask(taskId, {
            status: 'cancelled',
            detail: 'Sincronização cancelada pelo usuário',
          });
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Erro ao sincronizar com a pasta de destino.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Falha na sincronização',
          description: msg,
        });
      }
    },
    [addToast, createTask, updateTask, updateTaskThrottled]
  );

  // Batch Multi-File Regex Find & Replace directly on local HD
  const handleExecuteBatchReplace = useCallback(
    async ({
      targets,
      pattern,
      replacement,
      isRegex,
      caseSensitive,
      wholeWord,
    }: {
      targets: LocalEntry[];
      pattern: string;
      replacement: string;
      isRegex: boolean;
      caseSensitive: boolean;
      wholeWord: boolean;
    }) => {
      if (targets.length === 0) return;
      if (!rootHandle || permissionMode !== 'granted') {
        addToast({
          type: 'warning',
          title: 'Substituição direta indisponível',
          description: 'Conecte uma pasta local com permissão de gravação.',
        });
        return;
      }

      const { taskId, signal } = createTask(
        `Substituindo em ${targets.length} arquivo(s)`,
        true
      );
      let updatedFiles = 0;

      try {
        const regex = buildSearchRegex(pattern, {
          isRegex,
          caseSensitive,
          wholeWord,
        });

        for (let i = 0; i < targets.length; i++) {
          if (signal.aborted) {
            throw new DOMException('Cancelado', 'AbortError');
          }
          const target = targets[i];
          updateTaskThrottled(taskId, {
            progress: Math.round((i / targets.length) * 100),
            completedItems: i,
            totalItems: targets.length,
            currentItemName: target.name,
          });

          try {
            const rawFile = await readEntryFile(target);
            const buf = await rawFile.arrayBuffer();
            await saveFileSnapshot(
              workspaceKey,
              target.path,
              target.name,
              target.mimeType || 'text/plain',
              buf
            );
          } catch {
            // Snapshot failure should not block replacement
          }

          const originalText = await readEntryAsText(target);
          regex.lastIndex = 0;
          const nextText = originalText.replace(regex, replacement);
          if (nextText !== originalText) {
            const meta = await writeEntryToDisk(target, nextText, { signal });
            handleFileSaved(target, meta);
            updatedFiles += 1;
          }
        }

        await loadDirectoryContents(currentPath);
        setSplitRefreshSignal((n) => n + 1);
        void refreshRecursiveIndex(rootHandle);

        updateTask(taskId, {
          status: 'done',
          progress: 100,
          completedItems: targets.length,
          totalItems: targets.length,
          currentItemName: undefined,
          detail: `${updatedFiles} arquivo(s) atualizado(s)`,
        });
        addToast({
          type: 'success',
          title: 'Substituição em lote concluída',
          description: `${updatedFiles} de ${targets.length} arquivo(s) salvo(s) no HD local (snapshots criados).`,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          updateTask(taskId, {
            status: 'cancelled',
            detail: 'Substituição cancelada',
          });
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Erro ao substituir texto nos arquivos.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Falha na substituição em lote',
          description: msg,
        });
      }
    },
    [
      addToast,
      createTask,
      currentPath,
      handleFileSaved,
      loadDirectoryContents,
      permissionMode,
      refreshRecursiveIndex,
      rootHandle,
      updateTask,
      updateTaskThrottled,
      workspaceKey,
    ]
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
        title: 'Pasta inteligente salva',
        description: `"${name}" foi fixada na barra lateral.`,
      });
    },
    [activeFilter, addToast, advancedFilters, searchQuery]
  );

  const handleSaveSmartSearchAsFolder = useCallback(
    (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) return;
      const parsed = parseSmartSearchQuery(trimmed);
      const draft = buildSmartFolderDraftFromQuery(trimmed, parsed);
      const folder: SmartFolder = {
        id: `smart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: draft.name,
        query: draft.searchQuery,
        category: draft.filter,
        filters: draft.advancedFilters,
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
        title: 'Busca salva como pasta inteligente',
        description: `"${folder.name}" agora aparece em Pastas Inteligentes na barra lateral.`,
      });
    },
    [addToast]
  );

  // Watched folders are checked every few seconds, whatever folder is on screen.
  runWatchedRulesRef.current = async () => {
    if (runningWatchedRulesRef.current || permissionMode !== 'granted' || !rootHandle) return;
    const rules = watchedRulesRef.current.filter((r) => r.enabled);
    if (rules.length === 0) return;

    runningWatchedRulesRef.current = true;
    try {
      for (const rule of rules) {
        if (findBlockingLockedAncestor(rule.folderPath, folderLocksRef.current, unlockedFolderPathsRef.current)) continue;
        const dir = await resolveDirectoryByPath(rootHandle, rule.folderPath).catch(() => null);
        if (!dir) continue;
        const { names, fresh } = await listNewFiles(dir, rule.folderPath, new Set(rule.existing ?? []));
        // A rule from an older version starts from what is in the folder today.
        const existing = rule.existing ? rule.existing.filter((n) => names.includes(n)) : names;
        const { ready, sizes } = pickWatchedCandidates(
          existing,
          rule.existing ? fresh : [],
          watchedSizesRef.current.get(rule.id) ?? new Map()
        );
        watchedSizesRef.current.set(rule.id, sizes);

        const groups = ready.length > 0 ? buildWatchedRuleGroups(rule, ready) : [];
        const count = groups.reduce((acc, g) => acc + g.files.length, 0);
        if (count > 0) {
          lastInternalMutationAtRef.current = Date.now();
          await handleOrganizeCurrentFolder(groups, {
            mode: rule.mode,
            operation: rule.operation,
            conflictMode: rule.conflictMode,
            basePath: rule.folderPath,
          });
        }
        // Copies and skipped files stay in the folder: remember them, or they repeat.
        const after = count > 0 ? [...existing, ...ready.map((f) => f.name)] : existing;
        if (count > 0 || !rule.existing || after.length !== rule.existing.length) {
          const updated = watchedRulesRef.current.map((r) =>
            r.id === rule.id
              ? { ...r, existing: after, ...(count > 0 ? { lastRunAt: Date.now(), lastMovedCount: count } : {}) }
              : r
          );
          watchedRulesRef.current = updated;
          setWatchedRules(updated);
          saveWatchedFolderRules(workspaceKeyRef.current, updated);
        }
        if (count > 0) {
          addToast({
            type: 'info',
            title: 'Pasta vigiada aplicada automaticamente',
            description: `${count} arquivo(s) novo(s) organizado(s) em "${rule.folderPath || 'Raiz'}".`,
          });
        }
      }
    } catch {
      // A folder that cannot be read right now is tried again on the next check.
    } finally {
      runningWatchedRulesRef.current = false;
    }
  };

  const hasActiveWatchedRules = watchedRules.some((r) => r.enabled);
  useEffect(() => {
    if (!hasActiveWatchedRules || !rootHandle || permissionMode !== 'granted') return;
    const check = () => void runWatchedRulesRef.current?.();
    check();
    const timer = window.setInterval(check, 5000);
    return () => window.clearInterval(timer);
  }, [hasActiveWatchedRules, permissionMode, rootHandle]);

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

  // Listen for drag-and-drop events from SplitPaneExplorer (supports cross-workspace target!)
  useEffect(() => {
    const onPaneDrop = (ev: Event) => {
      const custom = ev as CustomEvent<{
        paths: string[];
        targetDirPath: string;
        targetWorkspaceId?: string | null;
        operation: 'copy' | 'move';
      }>;
      const detail = custom.detail;
      if (!detail || !Array.isArray(detail.paths) || detail.paths.length === 0) {
        return;
      }
      const matchedEntries = detail.paths
        .map((p) => indexedByPath.get(p))
        .filter((e): e is LocalEntry => Boolean(e));
      if (matchedEntries.length === 0) return;

      const targetWs = detail.targetWorkspaceId
        ? workspaces.find((w) => w.id === detail.targetWorkspaceId) ?? null
        : null;

      void handleMoveOrCopyEntries(
        matchedEntries,
        detail.targetDirPath,
        detail.operation,
        targetWs && targetWs.handle !== rootHandle
          ? {
              sourceRootHandle: rootHandle,
              destRootHandle: targetWs.handle,
              sourceWorkspaceId: activeWorkspaceId,
              destWorkspaceId: targetWs.id,
            }
          : undefined
      );
    };
    window.addEventListener('localdrive:pane-drop', onPaneDrop);
    return () => window.removeEventListener('localdrive:pane-drop', onPaneDrop);
  }, [
    activeWorkspaceId,
    handleMoveOrCopyEntries,
    indexedByPath,
    rootHandle,
    workspaces,
  ]);

  // Batch Rename handler
  const handleBatchRename = useCallback(
    async (plans: { entry: LocalEntry; newName: string }[]) => {
      if (!rootHandle || permissionMode !== 'granted') return;
      const totalItems = plans.length;
      const { taskId, signal } = createTask(
        `Renomeando ${totalItems} ${totalItems === 1 ? 'item' : 'itens'}`,
        true
      );
      let renamed = 0;
      let firstError: string | null = null;
      const renamedSyncItems: RenamedSyncItem[] = [];

      for (let i = 0; i < plans.length; i++) {
        if (signal.aborted) break;
        const plan = plans[i];
        updateTaskThrottled(
          taskId,
          {
            progress: Math.round((i / totalItems) * 100),
            completedItems: i,
            totalItems,
            currentItemName: `${plan.entry.name} → ${plan.newName}`,
          },
          i === 0
        );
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
          renamedSyncItems.push({
            oldPath: plan.entry.path,
            newPath: updated.path,
            oldName: plan.entry.name,
            newName: updated.name,
            parentPath: plan.entry.parentPath,
            kind: plan.entry.kind,
          });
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
      if (renamedSyncItems.length > 0) {
        publishFsSyncEvent({
          type: 'renamed',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          items: renamedSyncItems,
        });
      }

      if (signal.aborted) {
        updateTask(taskId, {
          status: 'cancelled',
          detail: `${renamed}/${totalItems} renomeado(s) antes do cancelamento`,
        });
        return;
      }

      updateTask(taskId, {
        status: renamed > 0 ? 'done' : 'error',
        progress: 100,
        completedItems: renamed,
        totalItems,
        currentItemName: undefined,
        detail:
          renamed > 0
            ? `${renamed}/${totalItems} renomeado(s)`
            : firstError || 'Falha na renomeação',
      });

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
      createTask,
      currentPath,
      loadDirectoryContents,
      permissionMode,
      recordFileActivity,
      refreshRecursiveIndex,
      remapActivityPaths,
      rootHandle,
      updateTask,
      updateTaskThrottled,
    ]
  );

  // Delete arbitrary list of entries (used by StorageAnalyzerModal)
  // Prunes deleted paths immediately from state without triggering a full HD re-scan
  // until the analyzer modal is closed and reopened.
  const handleDeleteArbitraryEntries = useCallback(
    async (entriesToDelete: LocalEntry[]) => {
      if (!rootHandle || entriesToDelete.length === 0) return;
      const totalItems = entriesToDelete.length;
      const totalBytes = entriesToDelete.reduce((sum, e) => sum + e.size, 0);
      let bytesDone = 0;
      const { taskId, signal } = createTask(
        `Liberando espaço (${totalItems} ${totalItems === 1 ? 'item' : 'itens'})`,
        true
      );
      let deletedCount = 0;
      const deletedPaths = new Set<string>();
      for (let i = 0; i < entriesToDelete.length; i++) {
        if (signal.aborted) break;
        const entry = entriesToDelete[i];
        updateTaskThrottled(
          taskId,
          {
            progress: Math.round((i / totalItems) * 100),
            completedItems: i,
            totalItems,
            bytesTransferred: bytesDone,
            totalBytes,
            currentItemName: entry.name,
          },
          i === 0
        );
        try {
          const parentDir = await resolveDirectoryByPath(
            rootHandle,
            entry.parentPath
          );
          await deleteEntryFromDirectory(parentDir, entry);
          deletedCount += 1;
          bytesDone += entry.size;
          deletedPaths.add(entry.path);
          contentSearchRef.current?.removePath(entry.path);
        } catch {
          // continue deleting remaining entries
        }
      }
      if (signal.aborted) {
        updateTask(taskId, {
          status: 'cancelled',
          detail: `${deletedCount}/${totalItems} removido(s) antes do cancelamento`,
        });
      } else {
        updateTask(taskId, {
          status: deletedCount > 0 ? 'done' : 'error',
          progress: 100,
          completedItems: deletedCount,
          totalItems,
          bytesTransferred: bytesDone,
          totalBytes,
          currentItemName: undefined,
          detail: `${deletedCount}/${totalItems} removido(s) (${formatBytes(bytesDone)})`,
        });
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
        publishFsSyncEvent({
          type: 'deleted',
          sourceTabId: activeTabIdRef.current,
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: rootHandle.name,
          mode: 'permanent',
          items: entriesToDelete
            .filter((e) => deletedPaths.has(e.path))
            .map((e) => ({
              path: e.path,
              name: e.name,
              parentPath: e.parentPath,
              kind: e.kind,
            })),
        });
        addToast({
          type: 'success',
          title: `${deletedCount} ${deletedCount === 1 ? 'arquivo removido' : 'arquivos removidos'} do HD`,
          description: 'Espaço liberado diretamente no disco local.',
        });
      }
    },
    [addToast, createTask, rootHandle, updateTask, updateTaskThrottled]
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
      if (loc.section === 'dashboard') return 'Painel';
      if (loc.section === 'google-drive') return 'Google Drive';
      if (loc.section === 'network-hd') return 'HD na Rede';
      if (loc.section === 'notes') return 'Notas de Estudo';
      if (loc.section === 'organizer') return 'Organizador';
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
    const normCurrentPath = normalizeFolderPath(currentPath);
    const loc: NavLocation = {
      section: activeSection,
      path: normCurrentPath,
      filter: activeFilter,
      tagId: activeTagId,
    };
    const title = computeTabTitle(loc);
    const currentWorkspaceId = fallbackTree ? null : activeWorkspaceId;
    const currentWorkspaceName = rootHandle?.name || fallbackTree?.rootName || null;

    // A tab is the folder it shows (workspace + section + normalized path);
    // filter/tag are view state. A tab saved before its workspace id was
    // known still counts as this workspace when the name matches.
    const sameWorkspace = (tab: ExplorerTab) =>
      fallbackTree
        ? Boolean(tab.fallbackTree)
        : !tab.fallbackTree &&
          ((tab.workspaceId ?? null) === (currentWorkspaceId ?? null) ||
            (!tab.workspaceId &&
              (!tab.workspaceName || tab.workspaceName === currentWorkspaceName)));
    const showsCurrentFolder = (tab: ExplorerTab) =>
      tab.section === activeSection &&
      normalizeTabPath(tab.path) === normalizeTabPath(normCurrentPath) &&
      sameWorkspace(tab);

    setTabs((prev) => {
      const activeTab = prev.find((tab) => tab.id === activeTabId);
      if (!activeTab) return prev;

      // Opening a folder that already has a tab focuses that tab — from the
      // grid, the sidebar, Acesso rápido, back/forward, anywhere — instead
      // of turning the current tab into a second copy of it. The tab being
      // left keeps its own folder.
      if (!showsCurrentFolder(activeTab)) {
        const existing = prev.find(
          (tab) => tab.id !== activeTabId && showsCurrentFolder(tab)
        );
        if (existing) {
          setActiveTabId(existing.id);
          const history =
            existing.history.length > 0
              ? existing.history.map((h) => ({ ...h }))
              : [loc];
          navHistoryRef.current = history;
          navIdxRef.current = Math.min(
            Math.max(0, existing.historyIdx),
            history.length - 1
          );
          syncNavFlags();
          return deduplicateAndOrderTabs(prev);
        }
      }

      // Protect pinned/attached folder tabs: never overwrite a pinned tab
      // when navigating away from its folder!
      if (activeTab.pinned && !showsCurrentFolder(activeTab)) {
        const detachedId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        const detachedTab: ExplorerTab = {
          id: detachedId,
          title,
          workspaceId: currentWorkspaceId,
          workspaceName: currentWorkspaceName,
          fallbackTree: fallbackTree ?? null,
          path: normCurrentPath,
          section: activeSection,
          filter: activeFilter,
          tagId: activeTagId,
          history: [...navHistoryRef.current],
          historyIdx: navIdxRef.current,
          pinned: false,
        };
        setActiveTabId(detachedId);
        return deduplicateAndOrderTabs([...prev, detachedTab]);
      }

      return deduplicateAndOrderTabs(
        prev.map((tab) =>
          tab.id === activeTabId
            ? {
                ...tab,
                title,
                workspaceId: currentWorkspaceId,
                workspaceName: currentWorkspaceName,
                fallbackTree: fallbackTree ?? null,
                path: normCurrentPath,
                section: activeSection,
                filter: activeFilter,
                tagId: activeTagId,
                history: [...navHistoryRef.current],
                historyIdx: navIdxRef.current,
              }
            : tab
        )
      );
    });
  }, [
    activeFilter,
    activeSection,
    activeTabId,
    activeTagId,
    activeWorkspaceId,
    computeTabTitle,
    currentPath,
    deduplicateAndOrderTabs,
    fallbackTree,
    navHistoryIdxState,
    navHistoryState,
    rootHandle,
    syncNavFlags,
  ]);

  // Pinned folder tab paths for the active workspace
  const pinnedTabPaths = useMemo(() => {
    const set = new Set<string>();
    for (const tab of tabs) {
      if (!tab.pinned || tab.section !== 'drive') continue;
      if (fallbackTree) {
        if (tab.fallbackTree) set.add(normalizeFolderPath(tab.path));
      } else if (
        tab.workspaceId === activeWorkspaceId ||
        (!tab.workspaceId && !activeWorkspaceId)
      ) {
        set.add(normalizeFolderPath(tab.path));
      }
    }
    return set;
  }, [activeWorkspaceId, fallbackTree, tabs]);

  const isCurrentFolderPinnedAsTab = useMemo(
    () =>
      activeSection === 'drive' &&
      pinnedTabPaths.has(normalizeFolderPath(currentPath)),
    [activeSection, currentPath, pinnedTabPaths]
  );

  const handleTogglePinTab = useCallback(
    (tabId: string) => {
      let toggledLabel = '';
      let nowPinned = false;
      setTabs((prev) => {
        const target = prev.find((t) => t.id === tabId);
        if (!target) return prev;
        nowPinned = !target.pinned;
        toggledLabel = target.title || target.workspaceName || 'Pasta';
        const updated = prev.map((t) =>
          t.id === tabId ? { ...t, pinned: nowPinned } : t
        );
        return deduplicateAndOrderTabs(updated);
      });
      if (toggledLabel) {
        addToast({
          type: 'info',
          title: nowPinned
            ? 'Pasta anexada na barra de abas'
            : 'Pasta desanexada da barra de abas',
          description: nowPinned
            ? `"${toggledLabel}" ficará fixa no topo das abas.`
            : `"${toggledLabel}" voltou a ser uma aba normal.`,
        });
      }
    },
    [addToast, deduplicateAndOrderTabs]
  );

  const handlePinFolderToTab = useCallback(
    (folderPath: string) => {
      const normPath = normalizeFolderPath(folderPath);
      const currentWsId = fallbackTree ? null : activeWorkspaceId;
      const currentWsName = rootHandle?.name || fallbackTree?.rootName || null;
      const folderTitle = normPath
        ? normPath.split('/').filter(Boolean).pop() || normPath
        : currentWsName || 'Raiz';

      let action: 'pinned' | 'unpinned' = 'pinned';
      setTabs((prev) => {
        const existingIdx = prev.findIndex(
          (t) =>
            t.section === 'drive' &&
            normalizeTabPath(t.path) === normalizeTabPath(normPath) &&
            (fallbackTree
              ? Boolean(t.fallbackTree)
              : !t.fallbackTree &&
                ((t.workspaceId ?? null) === (currentWsId ?? null) ||
                  (!t.workspaceId &&
                    (!t.workspaceName || t.workspaceName === currentWsName))))
        );

        if (existingIdx !== -1) {
          const existing = prev[existingIdx];
          if (existing.pinned) {
            action = 'unpinned';
            const updated = prev.map((t, i) =>
              i === existingIdx ? { ...t, pinned: false } : t
            );
            return deduplicateAndOrderTabs(updated);
          }
          action = 'pinned';
          const updated = prev.map((t, i) =>
            i === existingIdx ? { ...t, pinned: true, title: folderTitle } : t
          );
          return deduplicateAndOrderTabs(updated);
        }

        const newLoc: NavLocation = {
          section: 'drive',
          path: normPath,
          filter: 'all',
          tagId: null,
        };
        const newTab: ExplorerTab = {
          id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          title: folderTitle,
          workspaceId: currentWsId,
          workspaceName: currentWsName,
          fallbackTree: fallbackTree ?? null,
          path: normPath,
          section: 'drive',
          filter: 'all',
          tagId: null,
          history: [newLoc],
          historyIdx: 0,
          pinned: true,
        };
        action = 'pinned';
        return deduplicateAndOrderTabs([newTab, ...prev]);
      });

      addToast({
        type: action === 'pinned' ? 'success' : 'info',
        title:
          action === 'pinned'
            ? 'Pasta anexada na barra de abas'
            : 'Pasta desanexada da barra de abas',
        description:
          action === 'pinned'
            ? `"${folderTitle}" foi fixada na barra superior de abas.`
            : `"${folderTitle}" foi removida das abas anexadas.`,
      });
    },
    [
      activeWorkspaceId,
      addToast,
      deduplicateAndOrderTabs,
      fallbackTree,
      rootHandle,
    ]
  );

  const handleTogglePinCurrentFolderTab = useCallback(() => {
    handlePinFolderToTab(currentPath);
  }, [currentPath, handlePinFolderToTab]);

  const activateTabWorkspaceAndLocation = useCallback(
    async (target: ExplorerTab) => {
      const targetLoc: NavLocation = {
        section: target.section,
        path: target.path,
        filter: target.filter,
        tagId: target.tagId,
      };

      // Case 1: Tab holds an independent fallback folder tree
      if (target.fallbackTree) {
        if (target.fallbackTree !== fallbackTree) {
          setRootHandle(null);
          setActiveWorkspaceId(null);
          setFallbackTree(target.fallbackTree);
          setPermissionMode('fallback');
          setTrashItems([]);
          setUndoStack([]);
          setUndoOp(null);
          setSearchQuery('');
          setSelectedPaths(new Set());
          setFocusedEntryPath(null);
          setIndexedEntries(target.fallbackTree.allEntries);
          setCurrentEntries(
            target.fallbackTree.directories.get(target.path) ?? []
          );
          void contentSearchRef.current?.indexEntries(
            target.fallbackTree.allEntries,
            target.fallbackTree.rootName
          );
        }
        setActiveSection(targetLoc.section);
        setActiveFilter(targetLoc.filter);
        setActiveTagId(targetLoc.tagId);
        setCurrentPath(targetLoc.path);
        setCurrentEntries(
          target.fallbackTree.directories.get(targetLoc.path) ?? []
        );
        return;
      }

      // Case 2: Tab belongs to a different connected local FileSystemDirectoryHandle workspace
      if (
        target.workspaceId &&
        (target.workspaceId !== activeWorkspaceId || fallbackTree !== null)
      ) {
        let ws = workspaces.find((w) => w.id === target.workspaceId);
        if (!ws) {
          const allWs = await loadWorkspaces();
          setWorkspaces(allWs);
          ws = allWs.find((w) => w.id === target.workspaceId);
        }

        if (ws) {
          setFallbackTree(null);
          setActiveWorkspaceId(ws.id);
          setRootHandle(ws.handle);
          setActiveSection(targetLoc.section);
          setActiveFilter(targetLoc.filter);
          setActiveTagId(targetLoc.tagId);
          setCurrentPath(targetLoc.path);
          setSearchQuery('');
          setSelectedPaths(new Set());
          setFocusedEntryPath(null);
          await saveActiveWorkspaceId(ws.id);
          await saveRootDirectoryHandle(ws.handle);

          let perm = await checkHandlePermission(ws.handle, 'readwrite');
          if (perm !== 'granted') {
            perm = await requestHandlePermission(ws.handle, 'readwrite');
          }
          if (perm === 'granted') {
            setPermissionMode('granted');
            const cachedIndex = await loadWorkspaceIndexCache(ws.id);
            if (cachedIndex.length > 0) {
              setIndexedEntries(cachedIndex);
            }
            await loadDirectoryContents(targetLoc.path, ws.handle, null);
            void refreshRecursiveIndex(ws.handle);
            void refreshTrashItems(ws.handle);
          } else {
            setCurrentEntries([]);
            setIndexedEntries([]);
            setTrashItems([]);
            contentSearchRef.current?.clear();
            setPermissionMode(perm === 'denied' ? 'denied' : 'prompt');
          }
          return;
        }
      }

      // Case 3: Same root folder, switch location immediately
      await applyNavLocation(targetLoc);
    },
    [
      activeWorkspaceId,
      applyNavLocation,
      fallbackTree,
      loadDirectoryContents,
      refreshRecursiveIndex,
      refreshTrashItems,
      workspaces,
    ]
  );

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
      void activateTabWorkspaceAndLocation(target);
    },
    [activateTabWorkspaceAndLocation, activeTabId, tabs]
  );

  const handleReorderTabs = useCallback(
    (
      draggedTabId: string,
      targetTabId: string,
      position: 'before' | 'after'
    ) => {
      if (!draggedTabId || !targetTabId || draggedTabId === targetTabId) return;
      setTabs((prev) => {
        const fromIdx = prev.findIndex((t) => t.id === draggedTabId);
        const toIdx = prev.findIndex((t) => t.id === targetTabId);
        if (fromIdx === -1 || toIdx === -1) return prev;

        const dragged = prev[fromIdx];
        const target = prev[toIdx];
        const withoutDragged = prev.filter((t) => t.id !== draggedTabId);
        const targetIdxAfterRemoval = withoutDragged.findIndex(
          (t) => t.id === targetTabId
        );
        if (targetIdxAfterRemoval === -1) return prev;

        let insertIdx =
          position === 'after'
            ? targetIdxAfterRemoval + 1
            : targetIdxAfterRemoval;

        const pinnedCount = withoutDragged.filter((t) => t.pinned).length;
        if (dragged.pinned && !target.pinned) {
          insertIdx = pinnedCount;
        } else if (!dragged.pinned && target.pinned) {
          insertIdx = pinnedCount;
        }

        const reordered = [
          ...withoutDragged.slice(0, insertIdx),
          dragged,
          ...withoutDragged.slice(insertIdx),
        ];
        return deduplicateAndOrderTabs(reordered);
      });
    },
    [deduplicateAndOrderTabs]
  );

  const handleAddTab = useCallback(
    (initialPath?: string) => {
      const targetPath = normalizeFolderPath(
        initialPath !== undefined ? initialPath : currentPath
      );
      const currentWsId = fallbackTree ? null : activeWorkspaceId;
      // A folder that already has a tab is focused, never duplicated —
      // including the "+" button on the folder already open.
      const existing = findFolderTab(tabsRef.current, {
        workspaceId: currentWsId,
        workspaceName: rootHandle?.name || fallbackTree?.rootName || null,
        fallbackRootName: fallbackTree?.rootName ?? null,
        section: 'drive',
        path: targetPath,
      });
      if (existing) {
        handleSelectTab(existing.id);
        return;
      }

      const newLoc: NavLocation = {
        section: 'drive',
        path: targetPath,
        filter: 'all',
        tagId: null,
      };
      const newId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const currentWorkspaceName = rootHandle?.name || fallbackTree?.rootName || null;
      const newTab: ExplorerTab = {
        id: newId,
        title: computeTabTitle(newLoc),
        workspaceId: currentWsId,
        workspaceName: currentWorkspaceName,
        fallbackTree: fallbackTree ?? null,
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
    [
      activeWorkspaceId,
      applyNavLocation,
      computeTabTitle,
      currentPath,
      fallbackTree,
      handleSelectTab,
      rootHandle,
    ]
  );

  const handleOpenWorkspaceInNewTab = useCallback(
    async (ws: WorkspaceRecord) => {
      // Focus existing tab for this HD instead of creating a duplicate tab
      const existing = tabsRef.current.find(
        (t) =>
          !t.fallbackTree &&
          t.workspaceId === ws.id &&
          t.section === 'drive' &&
          normalizeFolderPath(t.path) === ''
      );
      if (existing) {
        handleSelectTab(existing.id);
        return;
      }

      const newLoc: NavLocation = {
        section: 'drive',
        path: '',
        filter: 'all',
        tagId: null,
      };
      const newId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const newTab: ExplorerTab = {
        id: newId,
        title: ws.name,
        workspaceId: ws.id,
        workspaceName: ws.name,
        fallbackTree: null,
        path: '',
        section: 'drive',
        filter: 'all',
        tagId: null,
        history: [newLoc],
        historyIdx: 0,
      };
      setTabs((prev) => deduplicateAndOrderTabs([...prev, newTab]));
      setActiveTabId(newId);
      navHistoryRef.current = [newLoc];
      navIdxRef.current = 0;
      await activateTabWorkspaceAndLocation(newTab);
    },
    [activateTabWorkspaceAndLocation, deduplicateAndOrderTabs, handleSelectTab]
  );

  const handleOpenFolderInNewTab = useCallback(async () => {
    if (!fsApiSupported) {
      fallbackOpenInNewTabRef.current = true;
      addToast({
        type: 'info',
        title: 'Selecionar outra pasta em nova aba',
        description: 'Escolha a pasta no seletor para abri-la em uma nova aba.',
      });
      fallbackDirInputRef.current?.click();
      return;
    }

    try {
      const { handle, permission } = await pickLocalDirectory();
      const existingWorkspaces = await deduplicateSavedWorkspaces();
      const overlap = await resolveWorkspaceOverlap(handle, existingWorkspaces);

      let targetWs: WorkspaceRecord;
      let targetPath = '';
      let noticeToast: { title: string; description: string } | null = null;

      if (overlap.kind === 'same') {
        targetWs = await upsertWorkspace(handle);
        noticeToast = {
          title: 'Pasta já conectada',
          description: `Alternando para "${targetWs.name}" sem duplicar HDs ou abas.`,
        };
      } else if (overlap.kind === 'child-of-existing') {
        targetWs = overlap.workspace;
        targetPath = normalizeFolderPath(overlap.relativePath);
        noticeToast = {
          title: 'Subpasta aberta no HD existente',
          description: `"${targetPath}" já pertence ao HD "${targetWs.name}" — aberta em aba sem duplicar HDs.`,
        };
      } else if (overlap.kind === 'parent-of-existing') {
        targetWs = await upsertWorkspace(handle);
        const childMap = new Map(
          overlap.children.map((c) => [c.workspace.id, c.relativePath])
        );
        for (const child of overlap.children) {
          await removeWorkspace(child.workspace.id);
        }
        setTabs((prev) =>
          deduplicateAndOrderTabs(
            prev.map((tab) => {
              if (!tab.workspaceId || !childMap.has(tab.workspaceId)) return tab;
              const prefix = normalizeFolderPath(
                childMap.get(tab.workspaceId) || ''
              );
              const sub = normalizeFolderPath(tab.path);
              const combined = prefix && sub ? `${prefix}/${sub}` : prefix || sub;
              const leaf =
                combined.split('/').filter(Boolean).pop() || targetWs.name;
              return {
                ...tab,
                workspaceId: targetWs.id,
                workspaceName: targetWs.name,
                path: combined,
                title: leaf,
              };
            })
          )
        );
        noticeToast = {
          title: 'Pastas unificadas sem duplicação',
          description: `"${targetWs.name}" agora agrupa ${overlap.children.length} ${overlap.children.length === 1 ? 'pasta filha' : 'pastas filhas'}.`,
        };
      } else {
        targetWs = await upsertWorkspace(handle);
      }

      const updatedWorkspaces = await deduplicateSavedWorkspaces();
      await saveActiveWorkspaceId(targetWs.id);
      await saveRootDirectoryHandle(targetWs.handle);

      const prevWorkspaceId = activeWorkspaceIdRef.current;
      const prevRootHandle = rootHandleRef.current;
      const prevFallbackTree = fallbackTreeRef.current;
      const prevTabId = activeTabIdRef.current;

      // Save current tab metadata before switching/adding
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === prevTabId
            ? {
                ...tab,
                workspaceId: prevFallbackTree
                  ? null
                  : (tab.workspaceId ?? prevWorkspaceId),
                workspaceName:
                  tab.workspaceName ??
                  prevRootHandle?.name ??
                  prevFallbackTree?.rootName ??
                  null,
                fallbackTree: tab.fallbackTree ?? prevFallbackTree ?? null,
                history: [...navHistoryRef.current],
                historyIdx: navIdxRef.current,
              }
            : tab
        )
      );

      setWorkspaces(updatedWorkspaces);
      const tabId = focusOrOpenWorkspaceTab(
        targetWs.id,
        targetWs.name,
        targetPath,
        { preferNewTab: true }
      );
      publishFsSyncEvent({
        type: 'workspace-connected',
        sourceTabId: tabId,
        workspaceId: targetWs.id,
        workspaceName: targetWs.name,
      });

      setActiveWorkspaceId(targetWs.id);
      setFallbackTree(null);
      setRootHandle(targetWs.handle);
      setCurrentPath(targetPath);
      setActiveSection('drive');
      setActiveFilter('all');
      setActiveTagId(null);
      setSearchQuery('');
      setSelectedPaths(new Set());
      setFocusedEntryPath(null);

      let activePerm =
        overlap.kind === 'child-of-existing'
          ? await checkHandlePermission(targetWs.handle, 'readwrite')
          : permission;
      if (activePerm !== 'granted') {
        activePerm = await requestHandlePermission(targetWs.handle, 'readwrite');
      }

      if (activePerm === 'granted') {
        setPermissionMode('granted');
        await loadDirectoryContents(targetPath, targetWs.handle, null);
        void refreshRecursiveIndex(targetWs.handle);
        void refreshTrashItems(targetWs.handle);
        addToast({
          type: noticeToast ? 'info' : 'success',
          title: noticeToast
            ? noticeToast.title
            : `Nova aba aberta: "${targetWs.name}"`,
          description: noticeToast
            ? noticeToast.description
            : 'Você pode alternar livremente entre suas pastas pelas abas no topo.',
        });
      } else {
        setPermissionMode(activePerm === 'denied' ? 'denied' : 'prompt');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (
        err instanceof DOMException &&
        (err.name === 'SecurityError' || err.name === 'NotAllowedError')
      ) {
        fallbackOpenInNewTabRef.current = true;
        fallbackDirInputRef.current?.click();
        return;
      }
      addToast({
        type: 'error',
        title: 'Não foi possível abrir a pasta em nova aba',
        description:
          err instanceof Error
            ? err.message
            : 'Tente novamente ou selecione outra pasta.',
      });
    }
  }, [
    addToast,
    deduplicateAndOrderTabs,
    focusOrOpenWorkspaceTab,
    fsApiSupported,
    loadDirectoryContents,
    refreshRecursiveIndex,
    refreshTrashItems,
  ]);

  // Connect a separate local folder specifically into the right SplitPaneExplorer (Bloco 1)
  const handleConnectFolderForSplitPane = useCallback(async () => {
    if (!fsApiSupported) {
      addToast({
        type: 'warning',
        title: 'API direta indisponível neste navegador',
        description:
          'O painel duplo entre pastas diferentes requer Chrome ou Edge.',
      });
      return;
    }
    try {
      const { handle, permission } = await pickLocalDirectory();
      if (permission !== 'granted') {
        const req = await requestHandlePermission(handle, 'readwrite');
        if (req !== 'granted') {
          addToast({
            type: 'warning',
            title: 'Permissão não concedida',
            description:
              'Autorize leitura e gravação para abrir a pasta no painel duplo.',
          });
          return;
        }
      }
      const existingWorkspaces = await deduplicateSavedWorkspaces();
      const overlap = await resolveWorkspaceOverlap(handle, existingWorkspaces);
      let wsRecord: WorkspaceRecord;
      let splitTargetPath = '';

      if (overlap.kind === 'child-of-existing') {
        wsRecord = overlap.workspace;
        splitTargetPath = normalizeFolderPath(overlap.relativePath);
      } else if (overlap.kind === 'same') {
        wsRecord = await upsertWorkspace(handle);
      } else if (overlap.kind === 'parent-of-existing') {
        wsRecord = await upsertWorkspace(handle);
        for (const child of overlap.children) {
          await removeWorkspace(child.workspace.id);
        }
      } else {
        wsRecord = await upsertWorkspace(handle);
      }

      const updatedWorkspaces = await deduplicateSavedWorkspaces();
      setWorkspaces(updatedWorkspaces);
      publishFsSyncEvent({
        type: 'workspace-connected',
        sourceTabId: activeTabIdRef.current,
        workspaceId: wsRecord.id,
        workspaceName: wsRecord.name,
      });
      setSplitPaneSource('local');
      setSplitPaneWorkspaceId(wsRecord.id);
      setSplitPanePath(splitTargetPath);
      setSplitViewOpen(true);
      addToast({
        type: 'success',
        title: 'Pasta aberta no painel duplo',
        description: `"${splitTargetPath || wsRecord.name}" pronta para mover ou copiar arquivos lado a lado.`,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      addToast({
        type: 'error',
        title: 'Falha ao conectar pasta no painel duplo',
        description:
          err instanceof Error ? err.message : 'Tente novamente.',
      });
    }
  }, [addToast, fsApiSupported]);

  // Drag-to-Tab transfer handler (Bloco 1)
  const handleDropEntriesOnTab = useCallback(
    async (
      entries: LocalEntry[],
      targetTab: ExplorerTab,
      operation: 'move' | 'copy'
    ) => {
      if (!rootHandle || permissionMode !== 'granted' || entries.length === 0) {
        return;
      }
      if (targetTab.fallbackTree) {
        addToast({
          type: 'warning',
          title: 'Aba em modo somente leitura',
          description:
            'Não é possível gravar direto no disco em uma aba aberta em modo cópia.',
        });
        return;
      }
      const destWs = targetTab.workspaceId
        ? workspaces.find((w) => w.id === targetTab.workspaceId) ?? null
        : null;
      const destRootHandle = destWs?.handle ?? rootHandle;
      const destWorkspaceId = destWs?.id ?? activeWorkspaceId;

      let sameRoot = destRootHandle === rootHandle;
      if (!sameRoot) {
        try {
          sameRoot = await destRootHandle.isSameEntry(rootHandle);
        } catch {
          sameRoot = false;
        }
      }
      if (sameRoot && operation === 'move' && targetTab.path === currentPath) {
        return;
      }

      await handleMoveOrCopyEntries(entries, targetTab.path, operation, {
        sourceRootHandle: rootHandle,
        destRootHandle,
        sourceWorkspaceId: activeWorkspaceId,
        destWorkspaceId,
        destLabelOverride: `aba "${targetTab.title}"`,
      });
    },
    [
      activeWorkspaceId,
      addToast,
      currentPath,
      handleMoveOrCopyEntries,
      permissionMode,
      rootHandle,
      workspaces,
    ]
  );

  // Saved Session Profiles (Bloco 1)
  const handleSaveSessionProfile = useCallback(
    (name: string) => {
      const persistableTabs: PersistedTabRecord[] = tabs
        .filter((t) => !t.fallbackTree)
        .map((t) => {
          const slicedHistory =
            t.history && t.history.length > 0
              ? t.history.slice(-15)
              : [
                  {
                    section: t.section,
                    path: t.path,
                    filter: t.filter,
                    tagId: t.tagId,
                  },
                ];
          return {
            id: t.id,
            title: t.title || t.workspaceName || 'Raiz',
            workspaceId: t.workspaceId ?? activeWorkspaceIdRef.current ?? null,
            workspaceName: t.workspaceName ?? rootHandleRef.current?.name ?? null,
            path: t.path,
            section: t.section,
            filter: t.filter,
            tagId: t.tagId,
            history: slicedHistory,
            historyIdx: Math.min(
              Math.max(0, t.historyIdx),
              slicedHistory.length - 1
            ),
            pinned: Boolean(t.pinned),
          };
        });
      if (persistableTabs.length === 0) {
        addToast({
          type: 'warning',
          title: 'Nenhuma pasta conectada para salvar',
          description: 'Conecte ao menos uma pasta local antes de salvar uma sessão.',
        });
        return;
      }
      const profile: SavedSessionProfile = {
        id: `session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        tabs: persistableTabs,
        activeTabId,
        splitViewOpen,
        splitPaneSource,
        splitPaneWorkspaceId,
        splitPanePath,
        createdAt: Date.now(),
      };
      setSessionProfiles((prev) => {
        const next = [profile, ...prev].slice(0, 20);
        void saveSavedSessionProfiles(next);
        return next;
      });
      addToast({
        type: 'success',
        title: 'Perfil de sessão salvo',
        description: `"${name}" (${persistableTabs.length} ${persistableTabs.length === 1 ? 'aba' : 'abas'}${splitViewOpen ? ', lado a lado' : ''}).`,
      });
    },
    [activeTabId, addToast, splitPanePath, splitPaneSource, splitPaneWorkspaceId, splitViewOpen, tabs]
  );

  const handleLoadSessionProfile = useCallback(
    async (profile: SavedSessionProfile) => {
      const wsById = new Map(workspaces.map((w) => [w.id, w]));
      const rawRebuilt: ExplorerTab[] = [];
      for (const rec of profile.tabs) {
        const ws = rec.workspaceId ? wsById.get(rec.workspaceId) : workspaces[0];
        if (!ws) continue;
        const loc: NavLocation = {
          section: rec.section || 'drive',
          path: normalizeFolderPath(rec.path || ''),
          filter: rec.filter || 'all',
          tagId: rec.tagId ?? null,
        };
        rawRebuilt.push({
          id: rec.id,
          title: rec.title || ws.name,
          workspaceId: ws.id,
          workspaceName: ws.name,
          fallbackTree: null,
          path: loc.path,
          section: loc.section,
          filter: loc.filter,
          tagId: loc.tagId,
          history: [loc],
          historyIdx: 0,
          pinned: Boolean(rec.pinned),
        });
      }
      const rebuilt = deduplicateAndOrderTabs(rawRebuilt);
      if (rebuilt.length === 0) {
        addToast({
          type: 'warning',
          title: 'Pastas da sessão não encontradas',
          description:
            'Reconecte as pastas locais usadas neste perfil para restaurá-lo.',
        });
        return;
      }

      const targetTab =
        rebuilt.find((t) => t.id === profile.activeTabId) ?? rebuilt[0];
      setTabs(rebuilt);
      setActiveTabId(targetTab.id);
      navHistoryRef.current = [...targetTab.history];
      navIdxRef.current = 0;

      setSplitViewOpen(Boolean(profile.splitViewOpen));
      setSplitPaneSource(profile.splitPaneSource ?? 'local');
      setSplitPaneWorkspaceId(
        profile.splitPaneWorkspaceId && wsById.has(profile.splitPaneWorkspaceId)
          ? profile.splitPaneWorkspaceId
          : targetTab.workspaceId ?? null
      );
      setSplitPanePath(profile.splitPanePath || '');

      await activateTabWorkspaceAndLocation(targetTab);
      addToast({
        type: 'success',
        title: 'Sessão restaurada',
        description: `Perfil "${profile.name}" carregado (${rebuilt.length} ${rebuilt.length === 1 ? 'aba' : 'abas'}).`,
      });
    },
    [activateTabWorkspaceAndLocation, addToast, deduplicateAndOrderTabs, workspaces]
  );

  const handleDeleteSessionProfile = useCallback((profileId: string) => {
    setSessionProfiles((prev) => {
      const next = prev.filter((p) => p.id !== profileId);
      void saveSavedSessionProfiles(next);
      return next;
    });
  }, []);

  // Real OS Sync controls (Bloco 2)
  const handleToggleOsLiveSync = useCallback(() => {
    setOsLiveSyncEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('localdrive_os_sync_enabled', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleToggleOsNotifyExternal = useCallback(() => {
    setOsNotifyExternal((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('localdrive_os_sync_notify', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleTriggerOsSyncNow = useCallback(async () => {
    if (!rootHandle || permissionMode !== 'granted') return;
    const foundChanges = osWatcherRef.current
      ? await osWatcherRef.current.triggerCheck('manual')
      : false;
    if (!foundChanges) {
      invalidateDirectoryCache(rootHandle, currentPath);
      await loadDirectoryContents(currentPath, rootHandle, null, {
        skipCache: true,
      });
      setSplitRefreshSignal((n) => n + 1);
      void refreshRecursiveIndex(rootHandle);
      void refreshTrashItems(rootHandle);
      addToast({
        type: 'info',
        title: 'Pasta já está sincronizada',
        description: 'Nenhuma alteração externa pendente no disco local.',
      });
    }
  }, [
    addToast,
    currentPath,
    loadDirectoryContents,
    permissionMode,
    refreshRecursiveIndex,
    refreshTrashItems,
    rootHandle,
  ]);

  const handleClearOsExternalChanges = useCallback(() => {
    setOsRecentExternalChanges([]);
  }, []);

  // Derived Split Pane workspace (supports cross-workspace split view in Bloco 1)
  const splitPaneWorkspace = useMemo(
    () => workspaces.find((w) => w.id === splitPaneWorkspaceId) ?? null,
    [splitPaneWorkspaceId, workspaces]
  );
  const effectiveSplitWorkspaceId = splitPaneWorkspace?.id ?? activeWorkspaceId;
  const effectiveSplitRootHandle = splitPaneWorkspace?.handle ?? rootHandle;
  const effectiveSplitRootName = splitPaneWorkspace?.name ?? rootName;

  // Real-time cross-tab BroadcastChannel & in-app Event Bus synchronization
  useEffect(() => {
    const computeFolderTitle = (path: string, fallbackName: string | null) => {
      if (!path) return fallbackName || 'Raiz';
      const parts = path.split('/').filter(Boolean);
      return parts[parts.length - 1] || fallbackName || 'Raiz';
    };

    const applyEntryRename = (
      entry: LocalEntry,
      items: RenamedSyncItem[]
    ): LocalEntry => {
      const exact = items.find((i) => i.oldPath === entry.path);
      if (exact) {
        const ext =
          entry.kind === 'directory' ? '' : getExtension(exact.newName);
        const { category, editorKind } = classifyFile(
          exact.newName,
          entry.kind
        );
        return {
          ...entry,
          name: exact.newName,
          path: exact.newPath,
          extension: ext,
          category,
          editorKind,
          mimeType:
            entry.kind === 'directory'
              ? ''
              : guessMimeType(exact.newName) || entry.mimeType,
        };
      }
      const nextPath = remapPathForRenames(entry.path, items);
      if (nextPath !== entry.path) {
        const nextParent = remapPathForRenames(entry.parentPath, items);
        return {
          ...entry,
          path: nextPath,
          parentPath: nextParent,
        };
      }
      return entry;
    };

    return subscribeFsSync((event, origin) => {
      if (origin === 'local') {
        lastInternalMutationAtRef.current = Date.now();
      }
      // 1. Sync newly connected workspaces across browser tabs
      if (event.type === 'workspace-connected') {
        if (origin === 'remote') {
          void loadWorkspaces().then((wsList) => setWorkspaces(wsList));
        }
        return;
      }

      // 2. Always keep all internal ExplorerTabs in sync when a folder is renamed, deleted, or moved
      if (event.type === 'renamed') {
        setTabs((prev) =>
          prev.map((tab) => {
            if (
              !isMatchingWorkspace(event, {
                workspaceId: tab.workspaceId ?? null,
                workspaceName: tab.workspaceName ?? null,
              })
            ) {
              return tab;
            }
            const nextPath = remapPathForRenames(tab.path, event.items);
            let historyChanged = false;
            const nextHistory = tab.history.map((loc) => {
              const mapped = remapPathForRenames(loc.path, event.items);
              if (mapped !== loc.path) {
                historyChanged = true;
                return { ...loc, path: mapped };
              }
              return loc;
            });
            if (nextPath === tab.path && !historyChanged) return tab;
            return {
              ...tab,
              path: nextPath,
              title:
                tab.section === 'drive' && tab.filter === 'all' && !tab.tagId
                  ? computeFolderTitle(nextPath, tab.workspaceName ?? null)
                  : tab.title,
              history: nextHistory,
            };
          })
        );
      } else if (event.type === 'deleted') {
        setTabs((prev) =>
          prev.map((tab) => {
            if (
              !isMatchingWorkspace(event, {
                workspaceId: tab.workspaceId ?? null,
                workspaceName: tab.workspaceName ?? null,
              })
            ) {
              return tab;
            }
            const check = isPathAffectedByDeletes(tab.path, event.items);
            let historyChanged = false;
            const nextHistory = tab.history.map((loc) => {
              const hCheck = isPathAffectedByDeletes(loc.path, event.items);
              if (hCheck.affected) {
                historyChanged = true;
                return { ...loc, path: hCheck.fallbackParentPath };
              }
              return loc;
            });
            if (!check.affected && !historyChanged) return tab;
            return {
              ...tab,
              path: check.affected ? check.fallbackParentPath : tab.path,
              title:
                check.affected &&
                tab.section === 'drive' &&
                tab.filter === 'all' &&
                !tab.tagId
                  ? computeFolderTitle(
                      check.fallbackParentPath,
                      tab.workspaceName ?? null
                    )
                  : tab.title,
              history: nextHistory,
            };
          })
        );
      } else if (
        event.type === 'mutated' &&
        event.movedItems &&
        event.movedItems.length > 0
      ) {
        const movedItems = event.movedItems;
        setTabs((prev) =>
          prev.map((tab) => {
            if (
              !isMatchingWorkspace(event, {
                workspaceId: tab.workspaceId ?? null,
                workspaceName: tab.workspaceName ?? null,
              })
            ) {
              return tab;
            }
            const nextPath = remapPathForMoves(tab.path, movedItems);
            if (nextPath === tab.path) return tab;
            return {
              ...tab,
              path: nextPath,
              title:
                tab.section === 'drive' && tab.filter === 'all' && !tab.tagId
                  ? computeFolderTitle(nextPath, tab.workspaceName ?? null)
                  : tab.title,
            };
          })
        );
      }

      // 3. For remote events (from another browser tab via BroadcastChannel), reflect immediately
      if (origin !== 'remote') return;

      const activeHandle = rootHandleRef.current;
      if (
        !activeHandle ||
        !isMatchingWorkspace(event, {
          workspaceId: activeWorkspaceIdRef.current,
          workspaceName: activeHandle.name,
        })
      ) {
        return;
      }

      const activePath = currentPathRef.current;

      if (event.type === 'renamed') {
        const nextActivePath = remapPathForRenames(activePath, event.items);
        if (nextActivePath !== activePath) {
          setCurrentPath(nextActivePath);
          currentPathRef.current = nextActivePath;
        }

        // Optimistic immediate UI reflection across entries, open editors, focus, favorites, recents
        setCurrentEntries((prev) =>
          prev.map((entry) => applyEntryRename(entry, event.items))
        );
        setIndexedEntries((prev) =>
          prev.map((entry) => applyEntryRename(entry, event.items))
        );
        setFocusedEntryPath((prev) =>
          prev ? remapPathForRenames(prev, event.items) : prev
        );
        setOpenEditorTabs((prev) =>
          prev.map((entry) => applyEntryRename(entry, event.items))
        );
        setOpenEntry((prev) =>
          prev ? applyEntryRename(prev, event.items) : prev
        );
        setSelectedPaths((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set<string>();
          for (const p of prev) next.add(remapPathForRenames(p, event.items));
          return next;
        });
        setFavorites((prev) =>
          prev.map((p) => remapPathForRenames(p, event.items))
        );
        setRecents((prev) =>
          prev.map((r) => {
            const mapped = remapPathForRenames(r.path, event.items);
            if (mapped === r.path) return r;
            const newName = mapped.split('/').pop() || r.name;
            return { ...r, path: mapped, name: newName };
          })
        );

        // Reconcile fresh real disk handles silently
        if (
          doesEventTouchDirectory(event, activePath) ||
          nextActivePath !== activePath ||
          activeSectionRef.current !== 'drive'
        ) {
          void loadDirectoryContents(nextActivePath, activeHandle, null);
        }
        void refreshRecursiveIndex(activeHandle);
        setSplitRefreshSignal((n) => n + 1);
        return;
      }

      if (event.type === 'deleted') {
        const currentAffected = isPathAffectedByDeletes(activePath, event.items);
        const nextPath = currentAffected.affected
          ? currentAffected.fallbackParentPath
          : activePath;

        if (currentAffected.affected) {
          setCurrentPath(nextPath);
          currentPathRef.current = nextPath;
        }

        // Optimistic immediate removal from active view and caches
        setCurrentEntries((prev) =>
          prev.filter(
            (e) => !isPathAffectedByDeletes(e.path, event.items).affected
          )
        );
        setIndexedEntries((prev) =>
          prev.filter(
            (e) => !isPathAffectedByDeletes(e.path, event.items).affected
          )
        );
        setSelectedPaths((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set<string>();
          for (const p of prev) {
            if (!isPathAffectedByDeletes(p, event.items).affected) next.add(p);
          }
          return next;
        });
        setFocusedEntryPath((prev) =>
          prev && isPathAffectedByDeletes(prev, event.items).affected
            ? null
            : prev
        );
        setOpenEditorTabs((prev) =>
          prev.filter(
            (e) => !isPathAffectedByDeletes(e.path, event.items).affected
          )
        );
        setOpenEntry((prev) =>
          prev && isPathAffectedByDeletes(prev.path, event.items).affected
            ? null
            : prev
        );
        setFavorites((prev) =>
          prev.filter((p) => !isPathAffectedByDeletes(p, event.items).affected)
        );
        setRecents((prev) =>
          prev.filter(
            (r) => !isPathAffectedByDeletes(r.path, event.items).affected
          )
        );
        for (const item of event.items) {
          contentSearchRef.current?.removePath(item.path);
        }

        if (
          doesEventTouchDirectory(event, activePath) ||
          currentAffected.affected ||
          activeSectionRef.current !== 'drive'
        ) {
          void loadDirectoryContents(nextPath, activeHandle, null);
        }
        void refreshRecursiveIndex(activeHandle);
        if (event.mode === 'trash') {
          void refreshTrashItems(activeHandle);
        }
        setSplitRefreshSignal((n) => n + 1);
        return;
      }

      if (event.type === 'mutated') {
        let nextPath = activePath;
        if (event.movedItems && event.movedItems.length > 0) {
          const remapped = remapPathForMoves(activePath, event.movedItems);
          if (remapped !== activePath) {
            nextPath = remapped;
            setCurrentPath(remapped);
            currentPathRef.current = remapped;
          }
        }
        if (
          doesEventTouchDirectory(event, activePath) ||
          nextPath !== activePath ||
          activeSectionRef.current !== 'drive'
        ) {
          void loadDirectoryContents(nextPath, activeHandle, null);
        }
        void refreshRecursiveIndex(activeHandle);
        if (
          event.action === 'restored' ||
          event.action === 'trash-updated'
        ) {
          void refreshTrashItems(activeHandle);
        }
        setSplitRefreshSignal((n) => n + 1);
      }
    });
  }, [loadDirectoryContents, refreshRecursiveIndex, refreshTrashItems]);

  const closedTabsHistoryRef = useRef<ExplorerTab[]>([]);
  const [closedTabsCount, setClosedTabsCount] = useState(0);

  const pushClosedTabs = useCallback((closed: ExplorerTab[]) => {
    if (closed.length === 0) return;
    const next = [...closedTabsHistoryRef.current, ...closed].slice(-20);
    closedTabsHistoryRef.current = next;
    setClosedTabsCount(next.length);
  }, []);

  const handlePrefetchFolder = useCallback((entry: LocalEntry) => {
    if (entry.kind !== 'directory') return;
    const handle = rootHandleRef.current;
    if (!handle) return;
    const dirOverride =
      entry.handle && entry.handle.kind === 'directory'
        ? (entry.handle as ExtendedFileSystemDirectoryHandle)
        : undefined;
    void prefetchDirectoryEntries(handle, entry.path, dirOverride);
  }, []);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      let nextFallbackTab: ExplorerTab | null = null;
      let closedTab: ExplorerTab | null = null;
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx === -1) return prev;
        if (prev[idx].pinned) return prev;
        closedTab = prev[idx];
        const nextTabs = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId) {
          const fallback = nextTabs[Math.max(0, idx - 1)] ?? nextTabs[0];
          if (fallback) {
            nextFallbackTab = fallback;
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
          }
        }
        return nextTabs;
      });
      if (closedTab) {
        pushClosedTabs([closedTab]);
      }
      if (nextFallbackTab) {
        void activateTabWorkspaceAndLocation(nextFallbackTab);
      }
    },
    [activateTabWorkspaceAndLocation, activeTabId, pushClosedTabs]
  );

  const handleReopenClosedTab = useCallback(() => {
    const lastClosed = closedTabsHistoryRef.current.pop();
    setClosedTabsCount(closedTabsHistoryRef.current.length);
    if (!lastClosed) return;
    const restored: ExplorerTab = {
      ...lastClosed,
      id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      pinned: false,
    };
    const existing = findFolderTab(tabsRef.current, {
      workspaceId: restored.workspaceId,
      workspaceName: restored.workspaceName,
      fallbackRootName: restored.fallbackTree?.rootName ?? null,
      section: restored.section,
      path: restored.path,
    });
    if (existing) {
      handleSelectTab(existing.id);
      return;
    }
    setTabs((prev) => deduplicateAndOrderTabs([...prev, restored]));
    setActiveTabId(restored.id);
    void activateTabWorkspaceAndLocation(restored);
  }, [activateTabWorkspaceAndLocation, deduplicateAndOrderTabs, handleSelectTab]);

  const handleCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      let nextFallbackTab: ExplorerTab | null = null;
      let removed: ExplorerTab[] = [];
      setTabs((prev) => {
        const nextTabs = prev.filter((t) => t.id === keepTabId || Boolean(t.pinned));
        if (nextTabs.length === 0 || nextTabs.length === prev.length) return prev;
        removed = prev.filter((t) => t.id !== keepTabId && !t.pinned);
        if (!nextTabs.some((t) => t.id === activeTabId)) {
          const fallback = nextTabs.find((t) => t.id === keepTabId) ?? nextTabs[0];
          if (fallback) {
            nextFallbackTab = fallback;
            setActiveTabId(fallback.id);
          }
        }
        return nextTabs;
      });
      if (removed.length > 0) {
        pushClosedTabs(removed);
      }
      if (nextFallbackTab) {
        void activateTabWorkspaceAndLocation(nextFallbackTab);
      }
    },
    [activateTabWorkspaceAndLocation, activeTabId, pushClosedTabs]
  );

  const handleCloseTabsToRight = useCallback(
    (tabId: string) => {
      let nextFallbackTab: ExplorerTab | null = null;
      let removed: ExplorerTab[] = [];
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx === -1) return prev;
        const nextTabs = prev.filter((t, i) => i <= idx || Boolean(t.pinned));
        if (nextTabs.length === 0 || nextTabs.length === prev.length) return prev;
        removed = prev.filter((t, i) => i > idx && !t.pinned);
        if (!nextTabs.some((t) => t.id === activeTabId)) {
          const fallback = nextTabs[idx] ?? nextTabs[nextTabs.length - 1];
          if (fallback) {
            nextFallbackTab = fallback;
            setActiveTabId(fallback.id);
          }
        }
        return nextTabs;
      });
      if (removed.length > 0) {
        pushClosedTabs(removed);
      }
      if (nextFallbackTab) {
        void activateTabWorkspaceAndLocation(nextFallbackTab);
      }
    },
    [activateTabWorkspaceAndLocation, activeTabId, pushClosedTabs]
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

  const handleSendEntriesToGoogleDrive = useCallback(
    async (entries: LocalEntry[]) => {
      if (entries.length === 0) return;
      try {
        const items = await collectUploadItemsFromLocalEntries(
          entries,
          rootHandleRef.current,
          fallbackTreeRef.current
        );
        if (items.length === 0) {
          addToast({
            type: 'warning',
            title: 'Nenhum arquivo encontrado para enviar',
            description: 'A pasta selecionada está vazia ou não pôde ser lida.',
          });
          return;
        }
        gdrive.requestDriveUpload(items);
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Não foi possível preparar os arquivos para o Google Drive',
          description: err instanceof Error ? err.message : 'Erro inesperado.',
        });
      }
    },
    [addToast, gdrive]
  );

  const handleDropEntriesOnSidebarGoogleDrive = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      const pool = [...currentEntriesRef.current, ...indexedEntriesRef.current];
      const byPath = new Map<string, LocalEntry>();
      for (const item of pool) byPath.set(item.path, item);

      const resolved: LocalEntry[] = [];
      for (const p of paths) {
        const found = byPath.get(p);
        if (found) {
          resolved.push(found);
        } else if (rootHandleRef.current) {
          const fileEntry = await resolveFileByPath(rootHandleRef.current, p).catch(
            () => null
          );
          if (fileEntry) resolved.push(fileEntry);
        }
      }
      if (resolved.length > 0) {
        await handleSendEntriesToGoogleDrive(resolved);
      }
    },
    [handleSendEntriesToGoogleDrive]
  );

  const handleDropExternalFilesOnSidebarGoogleDrive = useCallback(
    async (captured: CapturedExternalDrop) => {
      const { items } = await collectUploadItemsFromExternalDrop(captured);
      if (items.length === 0) {
        addToast({
          type: 'warning',
          title: 'Nenhum arquivo encontrado ao soltar',
        });
        return;
      }
      gdrive.requestDriveUpload(items);
    },
    [addToast, gdrive]
  );

  const handleSaveToGoogleDrive = useCallback(
    (entry: LocalEntry, payload: Blob | Uint8Array | string): Promise<boolean> => {
      const origin = gdrive.getDriveOrigin(entry.path);
      if (!origin) {
        const blobPart: BlobPart =
          payload instanceof Uint8Array
            ? new Uint8Array(payload).buffer
            : payload;
        const file = new File([blobPart], entry.name, {
          type: entry.mimeType || 'application/octet-stream',
        });
        gdrive.requestDriveUpload([{ file }], {
          title: `Salvar "${entry.name}" no Google Drive`,
        });
        return Promise.resolve(false);
      }
      return new Promise<boolean>((resolve) => {
        setPendingDriveSave({ entry, payload, origin, resolve });
      });
    },
    [gdrive]
  );

  const handleSendCopyFromEditorToDrive = useCallback(
    (entry: LocalEntry, payload: Blob | Uint8Array | string) => {
      const blobPart: BlobPart =
        payload instanceof Uint8Array
          ? new Uint8Array(payload).buffer
          : payload;
      const file = new File([blobPart], entry.name, {
        type: entry.mimeType || 'application/octet-stream',
      });
      gdrive.requestDriveUpload([{ file }], {
        title: `Enviar "${entry.name}" ao Google Drive`,
      });
    },
    [gdrive]
  );

  const handleConfirmPendingDriveSave = useCallback(async () => {
    if (!pendingDriveSave) return;
    if (!gdrive.accessToken) return;
    setDriveSaveBusy(true);
    const { entry, payload, origin, resolve } = pendingDriveSave;
    try {
      const mime = entry.mimeType || origin.driveFile.mimeType || 'application/octet-stream';
      const blobPart: BlobPart =
        payload instanceof Uint8Array
          ? new Uint8Array(payload).buffer
          : payload;
      const updatedFile = new File([blobPart], entry.name, {
        type: mime,
        lastModified: Date.now(),
      });

      if (origin.exportedFromWorkspace) {
        const created = await uploadDriveFile(
          gdrive.accessToken,
          updatedFile,
          origin.parentFolderId
        );
        gdrive.registerDriveOrigin(entry.path, {
          driveFile: created,
          exportedFromWorkspace: false,
          parentFolderId: origin.parentFolderId,
        });
        addToast({
          type: 'success',
          title: 'Cópia editada salva no Google Drive',
          description: `"${created.name}" gravado na mesma pasta do Drive.`,
        });
      } else {
        await updateDriveFileContent(
          gdrive.accessToken,
          origin.driveFile.id,
          updatedFile,
          mime
        );
        addToast({
          type: 'success',
          title: 'Alterações salvas no Google Drive',
          description: `"${entry.name}" atualizado na nuvem.`,
        });
      }

      const refreshedEntry: LocalEntry = {
        ...entry,
        fallbackFile: updatedFile,
        size: updatedFile.size,
        lastModified: updatedFile.lastModified,
      };
      setOpenEntry((cur) => (cur?.path === entry.path ? refreshedEntry : cur));
      setOpenEditorTabs((prev) =>
        prev.map((t) => (t.path === entry.path ? refreshedEntry : t))
      );
      gdrive.triggerDriveRefresh();
      setPendingDriveSave(null);
      resolve(true);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        gdrive.handleAuthExpired(err.message);
      } else {
        addToast({
          type: 'error',
          title: 'Erro ao salvar no Google Drive',
          description: err instanceof Error ? err.message : 'Falha na gravação.',
        });
      }
      setPendingDriveSave(null);
      resolve(false);
    } finally {
      setDriveSaveBusy(false);
    }
  }, [addToast, gdrive, pendingDriveSave]);

  const handleStartDriveBackgroundUpload = useCallback(
    (job: DriveBackgroundUploadJob) => {
      const token = gdriveTokenRef.current;
      if (!token || job.items.length === 0) return;

      const totalBytesAll = job.items.reduce(
        (acc, it) => acc + Math.max(0, it.file.size),
        0
      );
      const taskTitle =
        job.items.length === 1
          ? `Enviando "${job.items[0].file.name}" ao Google Drive`
          : `Enviando ${job.items.length} arquivos ao Google Drive`;

      const { taskId, signal } = createTask(taskTitle, true);
      const startedAt = performance.now();

      void (async () => {
        const folderCache = new Map<string, string>();
        const uploaded: DriveFile[] = [];
        let completedBytesBeforeCurrent = 0;

        try {
          for (let i = 0; i < job.items.length; i += 1) {
            if (signal.aborted) {
              throw new DOMException('Envio cancelado pelo usuário.', 'AbortError');
            }
            const item = job.items[i];
            const displayName = item.relativePath || item.file.name;
            const currentToken = gdriveTokenRef.current || token;

            updateTaskThrottled(
              taskId,
              {
                progress:
                  totalBytesAll > 0
                    ? Math.round((completedBytesBeforeCurrent / totalBytesAll) * 100)
                    : Math.round((i / job.items.length) * 100),
                detail: `${i + 1}/${job.items.length} · ${displayName}`,
              },
              true
            );

            const created = await uploadDriveFileWithPath(
              currentToken,
              item.file,
              job.targetFolderId,
              item.relativePath,
              folderCache,
              undefined,
              {
                signal,
                onBytesProgress: (loadedBytes) => {
                  const totalLoaded = completedBytesBeforeCurrent + loadedBytes;
                  const elapsedSec = Math.max(0.25, (performance.now() - startedAt) / 1000);
                  const speedBps = totalLoaded / elapsedSec;
                  const pct =
                    totalBytesAll > 0
                      ? Math.min(99, Math.round((totalLoaded / totalBytesAll) * 100))
                      : Math.round(((i + 0.5) / job.items.length) * 100);
                  updateTaskThrottled(taskId, {
                    progress: pct,
                    detail: `${i + 1}/${job.items.length} · ${displayName} · ${formatBytes(totalLoaded)}/${formatBytes(totalBytesAll)} (${formatBytes(speedBps)}/s)`,
                  });
                },
              }
            );

            uploaded.push(created);
            completedBytesBeforeCurrent += Math.max(0, item.file.size);
          }

          updateTask(taskId, {
            status: 'done',
            progress: 100,
            detail: `Destino: ${job.targetPathLabel}`,
          });
          gdrive.triggerDriveRefresh();
          job.onCompleted?.(uploaded);

          addToast({
            type: 'success',
            title:
              uploaded.length === 1
                ? 'Arquivo enviado ao Google Drive'
                : `${uploaded.length} arquivos enviados ao Google Drive`,
            description: `Destino: ${job.targetPathLabel}`,
          });
        } catch (err) {
          if (
            signal.aborted ||
            (err instanceof DOMException && err.name === 'AbortError')
          ) {
            if (uploaded.length > 0) {
              gdrive.triggerDriveRefresh();
            }
            updateTask(taskId, {
              status: 'cancelled',
              detail:
                uploaded.length > 0
                  ? `Cancelado após ${uploaded.length} de ${job.items.length} arquivos`
                  : 'Cancelado pelo usuário',
            });
            return;
          }
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
            updateTask(taskId, {
              status: 'error',
              detail: 'Sessão do Google Drive expirada',
            });
            return;
          }
          const msg =
            err instanceof DriveApiError || err instanceof Error
              ? err.message
              : 'Falha ao enviar arquivos para o Google Drive.';
          updateTask(taskId, {
            status: 'error',
            detail: msg,
          });
          addToast({
            type: 'error',
            title: 'Erro ao enviar ao Google Drive',
            description: msg,
          });
        }
      })();
    },
    [addToast, createTask, gdrive, updateTask, updateTaskThrottled]
  );

  const handleDropEntriesOnSidebarFolder = useCallback(
    (paths: string[], targetDirPath: string, operation: 'move' | 'copy') => {
      if (paths.length === 0) return;
      const byPath = new Map<string, LocalEntry>();
      for (const e of indexedEntries) byPath.set(e.path, e);
      for (const e of currentEntries) byPath.set(e.path, e);
      const items = paths
        .map((p) => byPath.get(p))
        .filter((e): e is LocalEntry => Boolean(e));
      if (items.length > 0) {
        void handleMoveOrCopyEntries(items, targetDirPath, operation);
      }
    },
    [currentEntries, handleMoveOrCopyEntries, indexedEntries]
  );

  const handleOpenDriveFileInStudioFromPane = useCallback(
    async (file: DriveFile) => {
      if (!gdrive.accessToken) return;
      try {
        const { entry, exportedFromWorkspace } =
          await materializeDriveFileAsLocalEntry(
            gdrive.accessToken,
            file,
            'Google Drive'
          );
        gdrive.registerDriveOrigin(entry.path, {
          driveFile: file,
          exportedFromWorkspace,
          parentFolderId: file.parents?.[0] || 'root',
        });
        if (isAudioExtension(entry.extension)) {
          driveAudioEntriesRef.current.set(entry.path, entry);
        }
        await handleOpenEntry(entry);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          gdrive.handleAuthExpired(err.message);
        } else {
          addToast({
            type: 'error',
            title: 'Não foi possível abrir o arquivo do Google Drive',
            description: err instanceof Error ? err.message : undefined,
          });
        }
      }
    },
    [addToast, gdrive, handleOpenEntry]
  );

  const executeDriveToLocalCopy = useCallback(
    async (opts: {
      files: DriveFile[];
      targetRootHandle: ExtendedFileSystemDirectoryHandle | null;
      targetDirPath: string;
      targetWorkspaceId: string | null;
      targetRootName: string | null;
      moveToTrashAfterCopy?: boolean;
    }) => {
      if (!gdrive.accessToken) {
        addToast({
          type: 'warning',
          title: 'Conecte o Google Drive primeiro',
        });
        return;
      }
      const destHandle = opts.targetRootHandle ?? rootHandleRef.current;
      const destWsId = opts.targetWorkspaceId ?? activeWorkspaceId;
      const destLabel = opts.targetRootName ?? rootName;
      if (!destHandle) {
        addToast({
          type: 'warning',
          title: 'Conecte uma pasta do HD Local para receber os arquivos',
        });
        return;
      }
      const perm = await requestHandlePermission(destHandle, 'readwrite');
      if (perm !== 'granted') {
        addToast({
          type: 'warning',
          title: 'Permissão de escrita necessária no HD Local',
        });
        return;
      }

      const { savedCount, folderCount } =
        await downloadDriveFilesToLocalDirectory({
          token: gdrive.accessToken,
          driveFiles: opts.files,
          destRootHandle: destHandle,
          destDirPath: opts.targetDirPath,
        });

      if (opts.moveToTrashAfterCopy) {
        for (const f of opts.files) {
          await trashDriveFile(gdrive.accessToken, f.id, true);
        }
        gdrive.triggerDriveRefresh();
      }

      publishFsSyncEvent({
        type: 'mutated',
        action: 'copied',
        workspaceId: destWsId ?? null,
        workspaceName: destLabel ?? null,
        affectedParentPaths: [opts.targetDirPath],
      });
      if (destHandle === rootHandleRef.current && opts.targetDirPath === currentPathRef.current) {
        void loadDirectoryContents(currentPathRef.current, destHandle, null);
      }
      setSplitRefreshSignal((n) => n + 1);

      addToast({
        type: 'success',
        title: opts.moveToTrashAfterCopy
          ? 'Movido do Google Drive para o HD Local'
          : 'Copiado do Google Drive para o HD Local',
        description: `${savedCount} ${savedCount === 1 ? 'arquivo salvo' : 'arquivos salvos'}${
          folderCount > 0 ? ` (${folderCount} pastas)` : ''
        } em "${opts.targetDirPath || destLabel || 'HD Local'}".`,
      });
    },
    [activeWorkspaceId, addToast, gdrive, loadDirectoryContents, rootName]
  );

  const handleConfirmDriveToLocalTransfer = useCallback(
    async (op: 'copy' | 'move') => {
      if (!driveToLocalTransferState) return;
      setDriveToLocalBusy(true);
      try {
        await executeDriveToLocalCopy({
          files: driveToLocalTransferState.files,
          targetRootHandle: driveToLocalTransferState.targetRootHandle,
          targetDirPath: driveToLocalTransferState.targetDirPath,
          targetWorkspaceId: driveToLocalTransferState.targetWorkspaceId,
          targetRootName: driveToLocalTransferState.targetRootName,
          moveToTrashAfterCopy: op === 'move',
        });
        setDriveToLocalTransferState(null);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          gdrive.handleAuthExpired(err.message);
        } else {
          addToast({
            type: 'error',
            title: 'Erro ao transferir do Google Drive para o HD Local',
            description: err instanceof Error ? err.message : undefined,
          });
        }
      } finally {
        setDriveToLocalBusy(false);
      }
    },
    [addToast, driveToLocalTransferState, executeDriveToLocalCopy, gdrive]
  );

  const handleDropLocalPathsToDriveFolder = useCallback(
    async (
      paths: string[],
      sourceWorkspaceId: string | null,
      targetDriveFolderId: string,
      targetDriveFolderName: string
    ) => {
      if (paths.length === 0) return;
      const ws = sourceWorkspaceId
        ? workspaces.find((w) => w.id === sourceWorkspaceId) ?? null
        : null;
      const srcHandle = ws?.handle ?? rootHandleRef.current;
      const srcFallback =
        !ws || ws.id === activeWorkspaceId ? fallbackTreeRef.current : null;

      const byPath = new Map<string, LocalEntry>();
      for (const e of currentEntriesRef.current) byPath.set(e.path, e);
      for (const e of indexedEntriesRef.current) byPath.set(e.path, e);

      const resolved: LocalEntry[] = [];
      for (const p of paths) {
        const hit =
          (!sourceWorkspaceId || sourceWorkspaceId === activeWorkspaceId
            ? byPath.get(p)
            : undefined) ?? null;
        if (hit) {
          resolved.push(hit);
          continue;
        }
        if (srcHandle) {
          const fileHit = await resolveFileByPath(srcHandle, p).catch(() => null);
          if (fileHit) {
            resolved.push(fileHit);
            continue;
          }
          const dirHit = await resolveDirectoryByPath(srcHandle, p).catch(() => null);
          if (dirHit) {
            resolved.push({
              path: p,
              parentPath: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '',
              name: dirHit.name,
              kind: 'directory',
              extension: '',
              category: 'folder',
              editorKind: 'unsupported',
              size: 0,
              lastModified: Date.now(),
              mimeType: '',
              handle: dirHit,
            });
          }
        }
      }

      if (resolved.length === 0) return;
      const items = await collectUploadItemsFromLocalEntries(
        resolved,
        srcHandle,
        srcFallback
      );
      if (items.length === 0) {
        addToast({
          type: 'warning',
          title: 'Nenhum arquivo encontrado para enviar',
        });
        return;
      }
      gdrive.requestDriveUpload(items, {
        defaultFolderId: targetDriveFolderId,
        defaultFolderName: targetDriveFolderName,
      });
    },
    [activeWorkspaceId, addToast, gdrive, workspaces]
  );

  const splitDropRef = useRef<
    | ((
        captured: CapturedExternalDrop,
        targetDirPath: string,
        targetRootHandle: ExtendedFileSystemDirectoryHandle | null,
        targetWorkspaceId: string | null,
        prepared?: { files: File[]; folderFiles: File[] }
      ) => Promise<void>)
    | null
  >(null);
  const handleImportExternalDropToSplitPane = useCallback(
    async (
      captured: CapturedExternalDrop,
      targetDirPath: string,
      targetRootHandle: ExtendedFileSystemDirectoryHandle | null,
      targetWorkspaceId: string | null,
      prepared?: { files: File[]; folderFiles: File[] }
    ) => {
      const destHandle = targetRootHandle ?? rootHandleRef.current;
      if (!destHandle) {
        addToast({
          type: 'warning',
          title: 'Conecte uma pasta do HD Local para soltar arquivos aqui',
        });
        return;
      }
      const perm = await requestHandlePermission(destHandle, 'readwrite');
      if (perm !== 'granted') return;

      const resolved = prepared
        ? { ...prepared, held: [] }
        : await resolveExternalDropPayload(captured, {
            recoverTempFile: recoverExternalTempFile,
          });
      void followHeldDrops(resolved.held, async (files, folderFiles) => {
        await splitDropRef.current?.(captured, targetDirPath, targetRootHandle, targetWorkspaceId, {
          files,
          folderFiles,
        });
      });

      const totalFilesToImport =
        resolved.files.length + resolved.folderFiles.length;
      if (totalFilesToImport === 0) return;

      const filesBytes = resolved.files.reduce((sum, f) => sum + f.size, 0);
      const folderBytes = resolved.folderFiles.reduce(
        (sum, f) => sum + f.size,
        0
      );
      const totalBytes = filesBytes + folderBytes;
      const firstName =
        resolved.files[0]?.name ?? resolved.folderFiles[0]?.name ?? 'arquivo';

      const { taskId, signal } = createTask(
        totalFilesToImport === 1
          ? `Importando ${firstName}`
          : `Importando ${totalFilesToImport} arquivos`,
        true
      );
      updateTask(taskId, {
        progress: 0,
        bytesTransferred: 0,
        totalBytes,
        completedItems: 0,
        totalItems: totalFilesToImport,
        currentItemName: firstName,
      });

      try {
        const dirHandle = await resolveDirectoryByPath(
          destHandle,
          targetDirPath
        );
        let importedCount = 0;
        let actualImportedBytes = 0;
        let wasAborted = false;
        const allFailed: { name: string; error: string }[] = [];

        if (resolved.files.length > 0) {
          const res = await importExternalFilesToDirectory(
            dirHandle,
            targetDirPath,
            resolved.files,
            {
              signal,
              onProgress: (info: FileTransferProgress) => {
                const combinedBytes = info.bytesTransferred;
                const pct =
                  totalBytes > 0
                    ? Math.round((combinedBytes / totalBytes) * 100)
                    : Math.round(
                        (info.completedItems /
                          Math.max(1, totalFilesToImport)) *
                          100
                      );
                updateTaskThrottled(
                  taskId,
                  {
                    progress: Math.min(99, pct),
                    bytesTransferred: combinedBytes,
                    totalBytes,
                    speedBps: info.speedBps,
                    etaSeconds: info.etaSeconds,
                    completedItems: info.completedItems,
                    totalItems: totalFilesToImport,
                    currentItemName: info.currentItemName,
                  },
                  info.completedItems === totalFilesToImport
                );
              },
            }
          );
          importedCount += res.imported.length;
          actualImportedBytes += res.imported.reduce((s, e) => s + e.size, 0);
          allFailed.push(...res.failed);
          if (res.aborted) wasAborted = true;
        }

        if (!wasAborted && resolved.folderFiles.length > 0) {
          const baseItems = resolved.files.length;
          const res = await importExternalFolderToDirectory(
            dirHandle,
            targetDirPath,
            resolved.folderFiles,
            {
              signal,
              onProgress: (info: FileTransferProgress) => {
                const combinedBytes = filesBytes + info.bytesTransferred;
                const combinedItems = baseItems + info.completedItems;
                const pct =
                  totalBytes > 0
                    ? Math.round((combinedBytes / totalBytes) * 100)
                    : Math.round(
                        (combinedItems / Math.max(1, totalFilesToImport)) * 100
                      );
                updateTaskThrottled(
                  taskId,
                  {
                    progress: Math.min(99, pct),
                    bytesTransferred: combinedBytes,
                    totalBytes,
                    speedBps: info.speedBps,
                    etaSeconds: info.etaSeconds,
                    completedItems: combinedItems,
                    totalItems: totalFilesToImport,
                    currentItemName: info.currentItemName,
                  },
                  combinedItems === totalFilesToImport
                );
              },
            }
          );
          importedCount += res.importedCount;
          actualImportedBytes += folderBytes;
          allFailed.push(...res.failed);
          if (res.aborted) wasAborted = true;
        }

        if (importedCount > 0) {
          publishFsSyncEvent({
            type: 'mutated',
            action: 'created',
            workspaceId: targetWorkspaceId ?? activeWorkspaceId ?? null,
            workspaceName: destHandle.name ?? rootName ?? null,
            affectedParentPaths: [targetDirPath],
          });
          setSplitRefreshSignal((n) => n + 1);
        }

        if (wasAborted) {
          updateTask(taskId, {
            status: 'cancelled',
            detail: `${importedCount}/${totalFilesToImport} transferido(s) antes do cancelamento`,
          });
          addToast({
            type: 'info',
            title: 'Importação cancelada',
            description:
              importedCount > 0
                ? `${importedCount} arquivo(s) já gravado(s) foram mantidos.`
                : 'Nenhum arquivo foi gravado.',
          });
          return;
        }

        if (importedCount > 0) {
          updateTask(taskId, {
            status: 'done',
            progress: 100,
            bytesTransferred: actualImportedBytes,
            totalBytes: actualImportedBytes,
            completedItems: importedCount,
            totalItems: totalFilesToImport,
            currentItemName: undefined,
            detail:
              allFailed.length > 0
                ? `${importedCount} gravado(s), ${allFailed.length} falha(s)`
                : `${importedCount} ${importedCount === 1 ? 'arquivo gravado' : 'arquivos gravados'} (${formatBytes(actualImportedBytes)})`,
          });
          addToast({
            type: allFailed.length > 0 ? 'warning' : 'success',
            title:
              importedCount === 1
                ? 'Arquivo importado para o HD Local'
                : `${importedCount} arquivos importados para o HD Local`,
            description:
              allFailed.length > 0
                ? `${allFailed.length} falha(s): ${allFailed[0].error}`
                : undefined,
          });
        } else if (allFailed.length > 0) {
          updateTask(taskId, {
            status: 'error',
            detail: allFailed[0].error,
          });
          addToast({
            type: 'error',
            title: 'Falha ao importar arquivos',
            description: allFailed[0].error,
          });
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Permissão negada ou erro de disco.';
        updateTask(taskId, { status: 'error', detail: msg });
        addToast({
          type: 'error',
          title: 'Erro ao importar arquivos externos',
          description: msg,
        });
      }
    },
    [
      activeWorkspaceId,
      addToast,
      createTask,
      followHeldDrops,
      rootName,
      updateTask,
      updateTaskThrottled,
    ]
  );
  splitDropRef.current = handleImportExternalDropToSplitPane;

  const handleSwapSplitSides = useCallback(() => {
    if (activeSection === 'google-drive') {
      setActiveSection('drive');
      setSplitPaneSource('google-drive');
      setSplitViewOpen(true);
    } else {
      setActiveSection('google-drive');
      setSplitPaneSource('local');
      setSplitViewOpen(true);
    }
  }, [activeSection]);

  useTabKeyboardShortcuts({
    enabled: Boolean(rootName && !openEntry && !commandPaletteOpen),
    tabs,
    activeTabId,
    onAddTab: () => handleAddTab(),
    onCloseTab: handleCloseTab,
    onSelectTab: handleSelectTab,
    onReopenClosedTab: handleReopenClosedTab,
  });

  // Global keyboard shortcuts: customizable shortcuts (Ctrl+K, Ctrl+F, F2, Alt+C, Batch Rename/Find/Images, etc.)
  useEffect(() => {
    const anyModalOpen = Boolean(
      openEntry ||
        shortcutsModalOpen ||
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
        compareEntries ||
        folderOrganizerOpen ||
        batchMacroEntries.length > 0 ||
        integrityModalEntries ||
        folderSyncOpen ||
        batchFindReplaceOpen ||
        pdfDossierEntries ||
        ocrTargetEntry !== undefined ||
        whiteboardOpen ||
        calendarOpen ||
        spatialBoardOpen ||
        diskTreemapOpen ||
        batchVideoEntries.length > 0 ||
        batchPdfEntries.length > 0 ||
        batchAudioEntries.length > 0 ||
        Boolean(photoGalleryState) ||
        privacySanitizerEntries.length > 0 ||
        Boolean(quickLookEntry) ||
        Boolean(activeConflict)
    );

    const handleKeyDown = (e: KeyboardEvent) => {
      // Open/toggle App Shortcuts Modal (default Ctrl+/)
      if (
        matchesShortcutCombo(e, appShortcuts.openShortcutsModal) &&
        !openEntry
      ) {
        e.preventDefault();
        setCommandPaletteOpen(false);
        setShortcutsModalOpen((o) => !o);
        return;
      }

      // Command Palette (default Ctrl+K / Cmd+K)
      if (matchesShortcutCombo(e, appShortcuts.commandPalette)) {
        e.preventDefault();
        if (!openEntry) {
          setShortcutsModalOpen(false);
          setCommandPaletteOpen((o) => !o);
        }
        return;
      }

      // Toggle Focus Mode (default Ctrl+Shift+F)
      if (matchesShortcutCombo(e, appShortcuts.focusMode) && !openEntry) {
        e.preventDefault();
        setFocusMode((prev) => {
          const next = !prev;
          if (next) {
            focusPrevLayoutRef.current = {
              sidebarCollapsed: latestActionsRef.current.sidebarCollapsed,
              detailsOpen: latestActionsRef.current.detailsOpen,
            };
            setSidebarCollapsed(true);
            setDetailsOpen(false);
          } else {
            const saved = focusPrevLayoutRef.current;
            focusPrevLayoutRef.current = null;
            setSidebarCollapsed(saved?.sidebarCollapsed ?? false);
            setDetailsOpen(saved?.detailsOpen ?? false);
          }
          return next;
        });
        return;
      }

      // Search files focus (default Ctrl+F / Cmd+F) when no modal/editor is open
      if (
        matchesShortcutCombo(e, appShortcuts.searchFiles) &&
        !openEntry &&
        !anyModalOpen
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (commandPaletteOpen || anyModalOpen) return;

      // Batch Operations global shortcuts (work even when search input isn't focused, or with Ctrl+Shift)
      if (matchesShortcutCombo(e, appShortcuts.batchRename)) {
        e.preventDefault();
        latestActionsRef.current.handleLaunchBatchRename?.();
        return;
      }

      if (matchesShortcutCombo(e, appShortcuts.batchFindReplace)) {
        e.preventDefault();
        latestActionsRef.current.handleLaunchBatchFindReplace?.();
        return;
      }

      if (matchesShortcutCombo(e, appShortcuts.batchImageProcess)) {
        e.preventDefault();
        latestActionsRef.current.handleLaunchBatchImageProcess?.();
        return;
      }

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

      // Refresh current local folder (default F5)
      if (
        matchesShortcutCombo(e, appShortcuts.refreshFolder) &&
        permissionMode !== 'disconnected'
      ) {
        e.preventDefault();
        void loadDirectoryContents(currentPathRef.current);
        if (rootHandleRef.current) {
          void refreshRecursiveIndex(rootHandleRef.current);
          void refreshTrashItems(rootHandleRef.current);
        }
        return;
      }

      // Create new folder (default Ctrl+Shift+N)
      if (
        matchesShortcutCombo(e, appShortcuts.newFolder) &&
        permissionMode === 'granted'
      ) {
        e.preventDefault();
        setActiveSection('drive');
        setCreatingFolder(true);
        return;
      }

      // Select all visible files and folders (default Ctrl+A)
      if (
        matchesShortcutCombo(e, appShortcuts.selectAll) &&
        activeSection !== 'dashboard' &&
        activeSection !== 'google-drive' &&
        activeSection !== 'network-hd' &&
        activeSection !== 'notes' &&
        activeSection !== 'organizer' &&
        displayedEntries.length > 0
      ) {
        e.preventDefault();
        setSelectedPaths(new Set(displayedEntries.map((item) => item.path)));
        return;
      }

      // Copy selected or focused entries (default Ctrl+C)
      if (
        matchesShortcutCombo(e, appShortcuts.copyEntries) &&
        permissionMode === 'granted' &&
        activeSection !== 'dashboard' &&
        activeSection !== 'google-drive' &&
        activeSection !== 'network-hd' &&
        activeSection !== 'notes' &&
        activeSection !== 'organizer'
      ) {
        const textSelection = window.getSelection()?.toString() ?? '';
        if (!textSelection) {
          const targets =
            selectedEntries.length > 0
              ? selectedEntries
              : focusedEntryPath
                ? displayedEntries.filter((item) => item.path === focusedEntryPath)
                : [];
          if (targets.length > 0) {
            e.preventDefault();
            setClipboard({ entries: targets, mode: 'copy' });
            addToast({
              type: 'info',
              title:
                targets.length === 1
                  ? `"${targets[0].name}" copiado`
                  : `${targets.length} itens copiados`,
              description: `Pressione ${appShortcuts.pasteEntries} na pasta de destino para colar.`,
            });
            return;
          }
        }
      }

      // Cut selected or focused entries (default Ctrl+X)
      if (
        matchesShortcutCombo(e, appShortcuts.cutEntries) &&
        permissionMode === 'granted' &&
        activeSection !== 'dashboard' &&
        activeSection !== 'google-drive' &&
        activeSection !== 'network-hd' &&
        activeSection !== 'notes' &&
        activeSection !== 'organizer'
      ) {
        const targets =
          selectedEntries.length > 0
            ? selectedEntries
            : focusedEntryPath
              ? displayedEntries.filter((item) => item.path === focusedEntryPath)
              : [];
        if (targets.length > 0) {
          e.preventDefault();
          setClipboard({ entries: targets, mode: 'cut' });
          addToast({
            type: 'info',
            title:
              targets.length === 1
                ? `"${targets[0].name}" recortado`
                : `${targets.length} itens recortados`,
            description: `Pressione ${appShortcuts.pasteEntries} na pasta de destino para mover.`,
          });
          return;
        }
      }

      // Escape clears selection (or active search query when nothing is selected)
      if (
        e.key === 'Escape' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        if (selectedPaths.size > 0) {
          e.preventDefault();
          setSelectedPaths(new Set());
          return;
        }
        if (searchQuery.trim().length > 0) {
          e.preventDefault();
          setSearchQuery('');
          return;
        }
      }

      // Alt+1..9 jumps to Pinned Folder Shortcuts
      if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key)) {
        const shortcut = pinnedFolders[Number(e.key) - 1];
        if (shortcut) {
          e.preventDefault();
          setActiveSection('drive');
          setActiveFilter('all');
          setActiveTagId(null);
          setActiveSmartFolderId(null);
          void loadDirectoryContents(shortcut.path);
          return;
        }
      }

      // Alt+C chord prefix (Drive-style: Alt+C then F = Nova pasta, U = Carregar arquivo, I = Carregar pasta)
      if (matchesShortcutCombo(e, appShortcuts.altCChord)) {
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

      // Redo (Ctrl+Y or Ctrl+Shift+Z / Cmd+Shift+Z)
      if (
        permissionMode === 'granted' &&
        redoStack.length > 0 &&
        (((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'y') ||
          ((e.ctrlKey || e.metaKey) && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        void handleExecuteRedo();
        return;
      }

      // Undo (default Ctrl+Z / Cmd+Z)
      if (
        matchesShortcutCombo(e, appShortcuts.undoOperation) &&
        !e.shiftKey &&
        permissionMode === 'granted' &&
        (undoOp || undoStack.length > 0)
      ) {
        e.preventDefault();
        void handleExecuteUndo();
        return;
      }

      // Paste internal clipboard into active directory (default Ctrl+V / Cmd+V)
      if (
        matchesShortcutCombo(e, appShortcuts.pasteEntries) &&
        permissionMode === 'granted' &&
        clipboard &&
        clipboard.entries.length > 0
      ) {
        e.preventDefault();
        void handlePasteClipboard();
        return;
      }

      // Quick search focus (default '/')
      if (matchesShortcutCombo(e, appShortcuts.quickSearchSlash)) {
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

      // Rename focused (or single selected) entry (default F2)
      if (
        matchesShortcutCombo(e, appShortcuts.renameEntry) &&
        permissionMode === 'granted'
      ) {
        const target =
          (focusedEntryPath
            ? displayedEntries.find((item) => item.path === focusedEntryPath)
            : null) ?? (selectedEntries.length === 1 ? selectedEntries[0] : null);
        if (target) {
          e.preventDefault();
          setRenamingEntry(target);
        }
        return;
      }

      // Quick Look / Details toggle (default Space)
      if (matchesShortcutCombo(e, appShortcuts.quickLookSpace)) {
        e.preventDefault();
        const target =
          (focusedEntryPath
            ? displayedEntries.find((item) => item.path === focusedEntryPath)
            : null) ??
          selectedEntries[0] ??
          displayedEntries[0];
        if (target && target.kind === 'file') {
          setQuickLookEntry(target);
        } else if (!detailsOpen) {
          if (target) setFocusedEntryPath(target.path);
          setDetailsOpen(true);
        } else {
          setDetailsOpen(false);
        }
        return;
      }

      // Arrow key navigation (supports 1D List and spatial 2D Grid columns)
      if (
        (e.key === 'ArrowDown' ||
          e.key === 'ArrowUp' ||
          (viewMode === 'grid' &&
            (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))) &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey
      ) {
        e.preventDefault();
        const currIdx = focusedEntryPath
          ? displayedEntries.findIndex((item) => item.path === focusedEntryPath)
          : -1;
        let nextTarget: LocalEntry | undefined;

        if (
          viewMode === 'grid' &&
          (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
          focusedEntryPath
        ) {
          const allEls = Array.from(
            document.querySelectorAll<HTMLElement>('[data-entry-path]')
          );
          const curEl = allEls.find(
            (el) => el.dataset.entryPath === focusedEntryPath
          );
          if (curEl) {
            const curRect = curEl.getBoundingClientRect();
            const curCx = curRect.left + curRect.width / 2;
            const candidates = allEls
              .map((el) => ({ el, rect: el.getBoundingClientRect() }))
              .filter(({ rect }) =>
                e.key === 'ArrowDown'
                  ? rect.top > curRect.bottom - 4
                  : rect.bottom < curRect.top + 4
              );
            if (candidates.length > 0) {
              const targetRowTop =
                e.key === 'ArrowDown'
                  ? Math.min(...candidates.map((c) => c.rect.top))
                  : Math.max(...candidates.map((c) => c.rect.top));
              const rowItems = candidates.filter(
                (c) => Math.abs(c.rect.top - targetRowTop) < 16
              );
              rowItems.sort(
                (a, b) =>
                  Math.abs(a.rect.left + a.rect.width / 2 - curCx) -
                  Math.abs(b.rect.left + b.rect.width / 2 - curCx)
              );
              const bestPath = rowItems[0]?.el.dataset.entryPath;
              if (bestPath) {
                nextTarget = displayedEntries.find((item) => item.path === bestPath);
              }
            }
          }
        }

        if (!nextTarget) {
          const delta =
            e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
          const nextIdx =
            currIdx === -1
              ? 0
              : Math.max(0, Math.min(displayedEntries.length - 1, currIdx + delta));
          nextTarget = displayedEntries[nextIdx];
        }

        if (nextTarget) {
          setFocusedEntryPath(nextTarget.path);
          const el = Array.from(
            document.querySelectorAll<HTMLElement>('[data-entry-path]')
          ).find((node) => node.dataset.entryPath === nextTarget!.path);
          el?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }

      if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const target =
          (focusedEntryPath
            ? displayedEntries.find((item) => item.path === focusedEntryPath)
            : null) ?? (selectedEntries.length === 1 ? selectedEntries[0] : null);
        if (target) {
          e.preventDefault();
          void handleOpenEntry(target);
        }
        return;
      }

      // Miller Columns horizontal navigation: ArrowLeft goes up, ArrowRight enters focused folder
      if (
        viewMode === 'columns' &&
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey
      ) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleGoUp();
          return;
        }
        const focused = focusedEntryPath
          ? displayedEntries.find((item) => item.path === focusedEntryPath)
          : null;
        if (focused && focused.kind === 'directory') {
          e.preventDefault();
          void handleOpenEntry(focused);
          return;
        }
      }

      // Delete (Trash or Permanent) & Shift+Delete (Force Permanent Delete) for selected or focused items
      if (
        e.key === 'Delete' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        permissionMode === 'granted'
      ) {
        const isPermanent = e.shiftKey;
        if (selectedEntries.length > 1) {
          e.preventDefault();
          setForcePermanentDelete(isPermanent);
          setBatchDeleteOpen(true);
          return;
        }
        const target =
          selectedEntries[0] ??
          (focusedEntryPath
            ? displayedEntries.find((item) => item.path === focusedEntryPath)
            : null);
        if (target) {
          e.preventDefault();
          setForcePermanentDelete(isPermanent);
          setDeletingEntry(target);
        }
        return;
      }

      // Instant Type-to-Select keyboard navigation (RustyFiles / Finder style)
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.length === 1 &&
        /[\p{L}\p{N}_\- ]/u.test(e.key) &&
        (activeSection === 'drive' ||
          activeSection === 'recent' ||
          activeSection === 'favorites')
      ) {
        // Never hijack Space when buffer is empty (Space opens Quick Look)
        if (e.key === ' ' && !typeAheadStateRef.current.buffer) {
          return;
        }
        const now = Date.now();
        const nextBuffer = advanceTypeAheadBuffer(
          typeAheadStateRef.current.buffer,
          typeAheadStateRef.current.lastKeyAt,
          e.key,
          now
        );
        typeAheadStateRef.current = {
          buffer: nextBuffer.buffer,
          lastKeyAt: now,
        };
        const match = findTypeAheadMatch(
          displayedEntries.map((item) => ({ id: item.path, name: item.name })),
          nextBuffer.buffer,
          focusedEntryPath,
          nextBuffer.cycleSingleChar
        );
        setTypeAheadQuery(nextBuffer.buffer);
        if (typeAheadClearTimerRef.current) {
          clearTimeout(typeAheadClearTimerRef.current);
        }
        typeAheadClearTimerRef.current = setTimeout(() => {
          typeAheadStateRef.current = { buffer: '', lastKeyAt: 0 };
          setTypeAheadQuery('');
        }, 1150);
        if (match) {
          e.preventDefault();
          setFocusedEntryPath(match.id);
          const el = Array.from(
            document.querySelectorAll<HTMLElement>('[data-entry-path]')
          ).find((node) => node.dataset.entryPath === match.id);
          el?.scrollIntoView({ block: 'nearest' });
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
    activeConflict,
    activeSection,
    addToast,
    appShortcuts,
    batchDeleteOpen,
    batchFindReplaceOpen,
    batchMacroEntries.length,
    batchMoveOpen,
    batchRenameOpen,
    batchVideoEntries.length,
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
    folderOrganizerOpen,
    folderSyncOpen,
    handleExecuteRedo,
    handleExecuteUndo,
    handleGoBack,
    handleGoForward,
    handleGoUp,
    handleOpenEntry,
    handlePasteClipboard,
    integrityModalEntries,
    loadDirectoryContents,
    ocrTargetEntry,
    openEntry,
    pdfDossierEntries,
    permissionMode,
    pinnedFolders,
    quickLookEntry,
    redoStack.length,
    refreshRecursiveIndex,
    refreshTrashItems,
    renamingEntry,
    searchQuery,
    selectedEntries,
    selectedPaths.size,
    shortcutsModalOpen,
    singleMoveEntry,
    undoOp,
    undoStack.length,
    viewMode,
    storageAnalyzerOpen,
    vaultModalState,
    whiteboardOpen,
    calendarOpen,
    spatialBoardOpen,
    diskTreemapOpen,
  ]);

  const focusedEntry = useMemo(() => {
    if (focusedEntryPath) {
      return indexedByPath.get(focusedEntryPath) ?? null;
    }
    return selectedEntries[0] ?? null;
  }, [focusedEntryPath, indexedByPath, selectedEntries]);

  // Details panel stays open like the mockup: fall back to first item.
  const detailsEntry = focusedEntry ?? displayedEntries[0] ?? null;

  const focusedSiblingIndex = useMemo(() => {
    if (!focusedEntry) return -1;
    return displayedEntries.findIndex((e) => e.path === focusedEntry.path);
  }, [displayedEntries, focusedEntry]);

  const handleNavigateDetailsSibling = useCallback(
    (direction: -1 | 1) => {
      if (displayedEntries.length === 0) return;
      const currentIdx =
        focusedEntryPath !== null
          ? displayedEntries.findIndex((e) => e.path === focusedEntryPath)
          : -1;
      const nextIdx =
        currentIdx === -1
          ? 0
          : Math.max(
              0,
              Math.min(displayedEntries.length - 1, currentIdx + direction)
            );
      const target = displayedEntries[nextIdx];
      if (target) {
        setFocusedEntryPath(target.path);
        // Keep the list's selection on the item the panel shows.
        setSelectedPaths((prev) =>
          prev.size === 1 && focusedEntryPath && prev.has(focusedEntryPath)
            ? new Set([target.path])
            : prev
        );
      }
    },
    [displayedEntries, focusedEntryPath]
  );

  const handleLaunchBatchRename = useCallback(() => {
    if (permissionMode === 'disconnected') {
      addToast({
        type: 'warning',
        title: 'Nenhuma pasta conectada',
        description:
          'Conecte uma pasta local primeiro para usar Renomear em Lote.',
      });
      return;
    }
    if (selectedEntries.length === 0) {
      const candidates =
        displayedEntries.length > 0 ? displayedEntries : currentEntries;
      if (candidates.length === 0) {
        addToast({
          type: 'info',
          title: 'Nenhum item na pasta atual',
          description:
            'Abra uma pasta com arquivos ou selecione itens para renomear em lote.',
        });
        return;
      }
      setSelectedPaths(new Set(candidates.map((item) => item.path)));
    }
    setBatchRenameOpen(true);
  }, [
    addToast,
    currentEntries,
    displayedEntries,
    permissionMode,
    selectedEntries.length,
  ]);

  const handleLaunchBatchFindReplace = useCallback(() => {
    if (permissionMode === 'disconnected') {
      addToast({
        type: 'warning',
        title: 'Nenhuma pasta conectada',
        description:
          'Conecte uma pasta local primeiro para usar Busca e Substituição em Lote.',
      });
      return;
    }
    setBatchFindReplaceOpen(true);
  }, [addToast, permissionMode]);

  const handleLaunchBatchImageProcess = useCallback(() => {
    if (permissionMode === 'disconnected') {
      addToast({
        type: 'warning',
        title: 'Nenhuma pasta conectada',
        description:
          'Conecte uma pasta local primeiro para usar Processamento de Imagens em Lote.',
      });
      return;
    }
    if (selectedImageEntries.length > 0) {
      setBatchImageEntries(selectedImageEntries);
      return;
    }
    const visibleImages = displayedEntries.filter(
      (item) => item.kind === 'file' && isImageExtension(item.extension)
    );
    if (visibleImages.length > 0) {
      setBatchImageEntries(visibleImages);
      return;
    }
    const workspaceImages = (
      indexedEntries.length > 0 ? indexedEntries : currentEntries
    ).filter(
      (item) => item.kind === 'file' && isImageExtension(item.extension)
    );
    if (workspaceImages.length > 0) {
      setBatchImageEntries(workspaceImages.slice(0, 100));
      return;
    }
    addToast({
      type: 'info',
      title: 'Nenhuma imagem encontrada',
      description:
        'Selecione ou navegue até uma pasta com imagens (PNG, JPG, WEBP, AVIF, etc.) para processar em lote.',
    });
  }, [
    addToast,
    currentEntries,
    displayedEntries,
    indexedEntries,
    permissionMode,
    selectedImageEntries,
  ]);

  const shelfEntries = useMemo(() => {
    const out: LocalEntry[] = [];
    for (const p of shelfPaths) {
      const found =
        indexedByPath.get(p) ?? currentEntries.find((e) => e.path === p);
      if (found) out.push(found);
    }
    return out;
  }, [currentEntries, indexedByPath, shelfPaths]);

  const handleAddPathsToShelf = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      // Adding something shows the tray, even if it was toggled off.
      setShelfEnabled((prev) => {
        if (!prev) {
          try {
            localStorage.setItem('localdrive_shelf_enabled', '1');
          } catch {
            // ignore storage errors
          }
        }
        return true;
      });
      setShelfOpenSignal((n) => n + 1);
      setShelfPaths((prev) => Array.from(new Set([...prev, ...paths])));
      addToast({
        type: 'info',
        title: 'Adicionado à prateleira',
        description: `${paths.length} item(ns) guardado(s) na Prateleira persistente.`,
      });
    },
    [addToast]
  );

  const handleAddEntriesToShelf = useCallback(
    (entriesToAdd: LocalEntry[]) => {
      handleAddPathsToShelf(entriesToAdd.map((e) => e.path));
    },
    [handleAddPathsToShelf]
  );

  const handleZipShelfEntries = useCallback(async () => {
    if (shelfEntries.length === 0) return;
    const { taskId } = createTask(
      `Compactando ${shelfEntries.length} itens da Prateleira`,
      false
    );
    try {
      const zipBlob = await createZipFromEntries(
        rootHandle,
        shelfEntries,
        fallbackTree,
        {
          onProgress: (p) =>
            updateTask(taskId, { progress: p.progress, detail: p.detail }),
        }
      );
      const fileName = `Prateleira_${shelfEntries.length}_itens.zip`;
      updateTask(taskId, {
        status: 'done',
        progress: 100,
        detail: `${fileName} (${formatBytes(zipBlob.size)})`,
      });
      if (permissionMode === 'granted' && rootHandle) {
        await handleSaveCompanionFile(
          fileName,
          zipBlob,
          'application/zip',
          currentPath,
          { trackTask: false }
        );
      } else {
        downloadBlobAsFile(zipBlob, fileName, 'application/zip');
      }
      addToast({
        type: 'success',
        title: 'ZIP da prateleira criado',
        description: `${fileName} (${formatBytes(zipBlob.size)})`,
      });
    } catch (err) {
      updateTask(taskId, {
        status: 'error',
        detail: err instanceof Error ? err.message : 'Falha ao gerar ZIP.',
      });
      addToast({
        type: 'error',
        title: 'Erro ao compactar prateleira',
        description: err instanceof Error ? err.message : 'Erro inesperado.',
      });
    }
  }, [
    addToast,
    createTask,
    currentPath,
    fallbackTree,
    handleSaveCompanionFile,
    permissionMode,
    rootHandle,
    shelfEntries,
    updateTask,
  ]);

  const handleLaunchBatchPdf = useCallback(
    (override?: LocalEntry[]) => {
      if (permissionMode === 'disconnected') {
        addToast({
          type: 'warning',
          title: 'Nenhuma pasta conectada',
          description: 'Conecte uma pasta local primeiro para usar PDF em lote.',
        });
        return;
      }
      const candidates =
        override && override.length > 0
          ? override.filter(
              (e) => e.kind === 'file' && e.extension.toLowerCase() === 'pdf'
            )
          : selectedPdfEntries.length > 0
            ? selectedPdfEntries
            : displayedEntries.filter(
                (e) => e.kind === 'file' && e.extension.toLowerCase() === 'pdf'
              );
      const finalList =
        candidates.length > 0
          ? candidates
          : (indexedEntries.length > 0 ? indexedEntries : currentEntries)
              .filter(
                (e) => e.kind === 'file' && e.extension.toLowerCase() === 'pdf'
              )
              .slice(0, 60);
      if (finalList.length === 0) {
        addToast({
          type: 'info',
          title: 'Nenhum PDF encontrado',
          description:
            'Selecione ou navegue até uma pasta com arquivos PDF para usar PDF em Lote.',
        });
        return;
      }
      setBatchPdfEntries(finalList);
    },
    [
      addToast,
      currentEntries,
      displayedEntries,
      indexedEntries,
      permissionMode,
      selectedPdfEntries,
    ]
  );

  const handleLaunchBatchAudioTags = useCallback(
    (override?: LocalEntry[]) => {
      if (permissionMode === 'disconnected') {
        addToast({
          type: 'warning',
          title: 'Nenhuma pasta conectada',
          description:
            'Conecte uma pasta local primeiro para editar Tags MP3 em Lote.',
        });
        return;
      }
      const isMp3 = (e: LocalEntry) =>
        e.kind === 'file' && e.extension.toLowerCase() === 'mp3';
      const selectedMp3 = selectedEntries.filter(isMp3);
      const candidates =
        override && override.length > 0
          ? override.filter(isMp3)
          : selectedMp3.length > 0
            ? selectedMp3
            : displayedEntries.filter(isMp3);
      const finalList =
        candidates.length > 0
          ? candidates
          : (indexedEntries.length > 0 ? indexedEntries : currentEntries)
              .filter(isMp3)
              .slice(0, 80);
      if (finalList.length === 0) {
        addToast({
          type: 'info',
          title: 'Nenhum arquivo MP3 encontrado',
          description:
            'Selecione ou abra uma pasta com faixas .mp3 para editar tags ID3 em massa.',
        });
        return;
      }
      setBatchAudioEntries(finalList);
    },
    [
      addToast,
      currentEntries,
      displayedEntries,
      indexedEntries,
      permissionMode,
      selectedEntries,
    ]
  );

  const handleLaunchPhotoGallery = useCallback(
    (initialPath?: string) => {
      if (permissionMode === 'disconnected') {
        addToast({
          type: 'warning',
          title: 'Nenhuma pasta conectada',
          description:
            'Conecte uma pasta com fotos para abrir a Galeria Profissional.',
        });
        return;
      }
      const visibleImages = displayedEntries.filter(
        (e) => e.kind === 'file' && isImageExtension(e.extension)
      );
      const pool =
        visibleImages.length > 0
          ? visibleImages
          : (indexedEntries.length > 0 ? indexedEntries : currentEntries)
              .filter((e) => e.kind === 'file' && isImageExtension(e.extension))
              .slice(0, 160);
      if (pool.length === 0) {
        addToast({
          type: 'info',
          title: 'Nenhuma imagem encontrada',
          description:
            'Navegue até uma pasta com fotos para abrir a Galeria Profissional.',
        });
        return;
      }
      setPhotoGalleryState({ images: pool, initialPath });
    },
    [
      addToast,
      currentEntries,
      displayedEntries,
      indexedEntries,
      permissionMode,
    ]
  );

  const handleLaunchPrivacySanitizer = useCallback(
    (override?: LocalEntry[]) => {
      if (permissionMode === 'disconnected') {
        addToast({
          type: 'warning',
          title: 'Nenhuma pasta conectada',
          description:
            'Conecte uma pasta local primeiro para usar o Sanitizador de Privacidade.',
        });
        return;
      }
      const isSupported = (e: LocalEntry) =>
        e.kind === 'file' &&
        ['jpg', 'jpeg', 'png', 'webp', 'pdf', 'docx'].includes(
          e.extension.toLowerCase()
        );
      const selectedSupported = selectedEntries.filter(isSupported);
      const candidates =
        override && override.length > 0
          ? override.filter(isSupported)
          : selectedSupported.length > 0
            ? selectedSupported
            : displayedEntries.filter(isSupported);
      const finalList =
        candidates.length > 0
          ? candidates
          : (indexedEntries.length > 0 ? indexedEntries : currentEntries)
              .filter(isSupported)
              .slice(0, 80);
      if (finalList.length === 0) {
        addToast({
          type: 'info',
          title: 'Nenhum arquivo compatível encontrado',
          description:
            'O sanitizador suporta imagens (JPG, PNG, WEBP), PDFs e documentos Word (.docx).',
        });
        return;
      }
      setPrivacySanitizerEntries(finalList);
    },
    [
      addToast,
      currentEntries,
      displayedEntries,
      indexedEntries,
      permissionMode,
      selectedEntries,
    ]
  );

  const handleExecuteAppShortcut = useCallback(
    (shortcutId: AppShortcutId) => {
      switch (shortcutId) {
        case 'commandPalette':
          setCommandPaletteOpen(true);
          break;
        case 'searchFiles':
        case 'quickSearchSlash':
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
          break;
        case 'openShortcutsModal':
          setShortcutsModalOpen(true);
          break;
        case 'batchRename':
          handleLaunchBatchRename();
          break;
        case 'batchFindReplace':
          handleLaunchBatchFindReplace();
          break;
        case 'batchImageProcess':
          handleLaunchBatchImageProcess();
          break;
        case 'renameEntry': {
          const target =
            (focusedEntryPath
              ? displayedEntries.find((item) => item.path === focusedEntryPath)
              : null) ??
            (selectedEntries.length === 1 ? selectedEntries[0] : null) ??
            displayedEntries[0];
          if (target && permissionMode === 'granted') {
            setRenamingEntry(target);
          } else {
            addToast({
              type: 'info',
              title: 'Selecione um item para renomear',
              description:
                'Clique em um arquivo ou pasta na lista para renomear individualmente.',
            });
          }
          break;
        }
        case 'newFolder':
          if (permissionMode === 'granted') {
            setActiveSection('drive');
            setCreatingFolder(true);
          }
          break;
        case 'altCChord':
          altCChordRef.current = Date.now();
          addToast({
            type: 'info',
            title: 'Acorde Alt+C ativado (1,5s)',
            description:
              'Pressione F para Nova Pasta, U para Carregar Arquivo ou I para Carregar Pasta.',
          });
          break;
        case 'selectAll':
          if (displayedEntries.length > 0) {
            setSelectedPaths(new Set(displayedEntries.map((i) => i.path)));
          }
          break;
        case 'copyEntries': {
          const targets =
            selectedEntries.length > 0
              ? selectedEntries
              : focusedEntryPath
                ? displayedEntries.filter((i) => i.path === focusedEntryPath)
                : [];
          if (targets.length > 0) {
            setClipboard({ entries: targets, mode: 'copy' });
            addToast({
              type: 'info',
              title: `${targets.length} item(ns) copiado(s)`,
              description: `Use ${appShortcuts.pasteEntries} para colar na pasta de destino.`,
            });
          }
          break;
        }
        case 'cutEntries': {
          const targets =
            selectedEntries.length > 0
              ? selectedEntries
              : focusedEntryPath
                ? displayedEntries.filter((i) => i.path === focusedEntryPath)
                : [];
          if (targets.length > 0) {
            setClipboard({ entries: targets, mode: 'cut' });
            addToast({
              type: 'info',
              title: `${targets.length} item(ns) recortado(s)`,
              description: `Use ${appShortcuts.pasteEntries} para mover para a pasta de destino.`,
            });
          }
          break;
        }
        case 'pasteEntries':
          if (clipboard && clipboard.entries.length > 0) {
            void handlePasteClipboard();
          }
          break;
        case 'undoOperation':
          if (undoOp || undoStack.length > 0) {
            void handleExecuteUndo();
          }
          break;
        case 'quickLookSpace': {
          const target =
            (focusedEntryPath
              ? displayedEntries.find((i) => i.path === focusedEntryPath)
              : null) ??
            selectedEntries[0] ??
            displayedEntries[0];
          if (target && target.kind === 'file') {
            setQuickLookEntry(target);
          } else {
            setDetailsOpen((o) => !o);
          }
          break;
        }
        case 'focusMode':
          setFocusMode((prev) => {
            const next = !prev;
            if (next) {
              focusPrevLayoutRef.current = {
                sidebarCollapsed: latestActionsRef.current.sidebarCollapsed,
                detailsOpen: latestActionsRef.current.detailsOpen,
              };
              setSidebarCollapsed(true);
              setDetailsOpen(false);
            } else {
              const saved = focusPrevLayoutRef.current;
              focusPrevLayoutRef.current = null;
              setSidebarCollapsed(saved?.sidebarCollapsed ?? false);
              setDetailsOpen(saved?.detailsOpen ?? false);
            }
            return next;
          });
          break;
        case 'refreshFolder':
          if (permissionMode !== 'disconnected') {
            void loadDirectoryContents(currentPathRef.current);
            if (rootHandleRef.current) {
              void refreshRecursiveIndex(rootHandleRef.current);
              void refreshTrashItems(rootHandleRef.current);
            }
          }
          break;
      }
    },
    [
      addToast,
      appShortcuts.pasteEntries,
      clipboard,
      displayedEntries,
      focusedEntryPath,
      handleExecuteUndo,
      handleLaunchBatchFindReplace,
      handleLaunchBatchImageProcess,
      handleLaunchBatchRename,
      handlePasteClipboard,
      loadDirectoryContents,
      permissionMode,
      refreshRecursiveIndex,
      refreshTrashItems,
      selectedEntries,
      undoOp,
      undoStack.length,
    ]
  );

  // Stable refs & memoized callbacks so React.memo(FileExplorer/Sidebar) skip unrelated re-renders
  const latestActionsRef = useRef({
    handleConnectLocalFolder,
    handleSelectWorkspace,
    handleReauthorize,
    handleBatchDownloadZip,
    handleBatchFavorite,
    handleDownloadEntry,
    handleLaunchBatchRename,
    handleLaunchBatchFindReplace,
    handleLaunchBatchImageProcess,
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
    handleLaunchBatchRename,
    handleLaunchBatchFindReplace,
    handleLaunchBatchImageProcess,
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
  const handleOpenBatchDelete = useCallback(() => {
    setForcePermanentDelete(false);
    setBatchDeleteOpen(true);
  }, []);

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
    setDetailsOpen((o) => {
      const next = !o;
      if (next && typeof window !== 'undefined' && window.innerWidth < 1280) {
        setSplitViewOpen(false);
      }
      // Explicit toggle: on phones this is what summons/dismisses the overlay.
      setMobileDetailsOverlay(next);
      return next;
    });
  }, []);

  const handleFocusEntryStable = useCallback(
    (entry: LocalEntry, openPanel?: boolean) => {
      setFocusedEntryPath(entry.path);
      if (openPanel) {
        if (typeof window !== 'undefined' && window.innerWidth < 1280) {
          setSplitViewOpen(false);
        }
        setDetailsOpen(true);
        setMobileDetailsOverlay(true);
      }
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

  const handleRenameEntryRequest = useCallback(
    (entry: LocalEntry) => {
      if (
        requestUnlockIfLocked(entry.path, () => {
          setRenamingEntry(entry);
        })
      ) {
        return;
      }
      setRenamingEntry(entry);
    },
    [requestUnlockIfLocked]
  );

  const handleDeleteEntryRequest = useCallback(
    (entry: LocalEntry) => {
      if (
        requestUnlockIfLocked(entry.path, () => {
          setForcePermanentDelete(false);
          setDeletingEntry(entry);
        })
      ) {
        return;
      }
      setForcePermanentDelete(false);
      setDeletingEntry(entry);
    },
    [requestUnlockIfLocked]
  );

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

  const pinnedFolderPathSet = useMemo(
    () => new Set(pinnedFolders.map((p) => p.path)),
    [pinnedFolders]
  );

  const handleTogglePinFolder = useCallback(
    (entryOrPath: LocalEntry | string) => {
      const targetPath =
        typeof entryOrPath === 'string' ? entryOrPath : entryOrPath.path;
      const targetName =
        typeof entryOrPath === 'string'
          ? entryOrPath.split('/').pop() || rootName || 'Raiz'
          : entryOrPath.name;

      setPinnedFolders((prev) => {
        const exists = prev.some((p) => p.path === targetPath);
        if (exists) {
          const next = prev.filter((p) => p.path !== targetPath);
          void savePinnedFolders(workspaceKey, next);
          addToast({
            type: 'info',
            title: 'Atalho desafixado',
            description: `"${targetName}" removido dos atalhos rápidos.`,
          });
          return next;
        }
        if (prev.length >= 9) {
          addToast({
            type: 'warning',
            title: 'Limite de atalhos atingido',
            description:
              'Você pode fixar até 9 pastas (Alt+1 a Alt+9). Desafixe uma antes de adicionar outra.',
          });
          return prev;
        }
        const next: PinnedFolderShortcut[] = [
          ...prev,
          { path: targetPath, name: targetName, pinnedAt: Date.now() },
        ];
        void savePinnedFolders(workspaceKey, next);
        addToast({
          type: 'success',
          title: 'Pasta fixada nos atalhos',
          description: `"${targetName}" disponível via Alt+${next.length}.`,
        });
        return next;
      });
    },
    [addToast, rootName, workspaceKey]
  );

  const handleSelectPinnedFolder = useCallback(
    (path: string) => {
      setActiveSection('drive');
      setActiveFilter('all');
      setActiveTagId(null);
      setActiveSmartFolderId(null);
      void loadDirectoryContents(path);
    },
    [loadDirectoryContents]
  );

  // Sync active Quick Access folder highlight & relative paths for active HD
  useEffect(() => {
    let cancelled = false;
    async function syncQuickAccessMatches() {
      if (!rootHandle || fallbackTree || quickAccessFolders.length === 0) {
        if (!cancelled) {
          setActiveQuickAccessId(null);
          setQuickAccessPathSet(new Set());
        }
        return;
      }
      const pathSet = new Set<string>();
      let currentDirHandle: ExtendedFileSystemDirectoryHandle | null = null;
      if (activeSection === 'drive') {
        try {
          currentDirHandle = currentPath
            ? await resolveDirectoryByPath(rootHandle, currentPath)
            : rootHandle;
        } catch {
          currentDirHandle = null;
        }
      }

      let matchedActiveId: string | null = null;
      for (const qa of quickAccessFolders) {
        try {
          if (await qa.handle.isSameEntry(rootHandle)) {
            pathSet.add('');
          } else if (typeof rootHandle.resolve === 'function') {
            const rel = await rootHandle.resolve(qa.handle);
            if (Array.isArray(rel) && rel.length > 0) {
              pathSet.add(rel.join('/'));
            }
          }
          if (!matchedActiveId && currentDirHandle) {
            if (await qa.handle.isSameEntry(currentDirHandle)) {
              matchedActiveId = qa.id;
            }
          }
        } catch {
          // Ignore stale or unreachable handle comparison
        }
      }

      if (!cancelled) {
        setQuickAccessPathSet(pathSet);
        setActiveQuickAccessId(matchedActiveId);
      }
    }
    void syncQuickAccessMatches();
    return () => {
      cancelled = true;
    };
  }, [activeSection, currentPath, fallbackTree, quickAccessFolders, rootHandle]);

  const handleSelectQuickAccessFolder = useCallback(
    async (qa: QuickAccessFolder, opts?: { newTab?: boolean }) => {
      try {
        let qaPerm = await checkHandlePermission(qa.handle, 'readwrite');
        if (qaPerm !== 'granted') {
          qaPerm = await requestHandlePermission(qa.handle, 'readwrite');
        }
        if (qaPerm !== 'granted') {
          addToast({
            type: 'warning',
            title: 'Permissão necessária para abrir projeto',
            description: `Autorize o acesso à pasta "${qa.name}" quando solicitado pelo navegador.`,
          });
          return;
        }

        const existingWorkspaces = await deduplicateSavedWorkspaces();
        const overlap = await resolveWorkspaceOverlap(
          qa.handle,
          existingWorkspaces
        );

        let targetWs: WorkspaceRecord;
        let targetPath = '';

        if (overlap.kind === 'same') {
          targetWs = await upsertWorkspace(qa.handle);
        } else if (overlap.kind === 'child-of-existing') {
          targetWs = overlap.workspace;
          targetPath = normalizeFolderPath(overlap.relativePath);
        } else if (overlap.kind === 'parent-of-existing') {
          targetWs = await upsertWorkspace(qa.handle);
          const childMap = new Map(
            overlap.children.map((c) => [c.workspace.id, c.relativePath])
          );
          for (const child of overlap.children) {
            await removeWorkspace(child.workspace.id);
          }
          setTabs((prev) =>
            deduplicateAndOrderTabs(
              prev.map((tab) => {
                if (!tab.workspaceId || !childMap.has(tab.workspaceId)) return tab;
                const prefix = normalizeFolderPath(
                  childMap.get(tab.workspaceId) || ''
                );
                const sub = normalizeFolderPath(tab.path);
                const combined =
                  prefix && sub ? `${prefix}/${sub}` : prefix || sub;
                const leaf =
                  combined.split('/').filter(Boolean).pop() || targetWs.name;
                return {
                  ...tab,
                  workspaceId: targetWs.id,
                  workspaceName: targetWs.name,
                  path: combined,
                  title: leaf,
                };
              })
            )
          );
        } else {
          targetWs = await upsertWorkspace(qa.handle);
        }

        const sameActiveWorkspace =
          targetWs.id === activeWorkspaceIdRef.current &&
          !fallbackTreeRef.current &&
          !opts?.newTab;

        if (sameActiveWorkspace) {
          setActiveSection('drive');
          setActiveFilter('all');
          setActiveTagId(null);
          setActiveSmartFolderId(null);
          setSearchQuery('');
          setSelectedPaths(new Set());
          setFocusedEntryPath(null);

          let wsPerm = await checkHandlePermission(targetWs.handle, 'readwrite');
          if (wsPerm !== 'granted') {
            wsPerm = await requestHandlePermission(targetWs.handle, 'readwrite');
          }
          if (wsPerm === 'granted') {
            setPermissionMode('granted');
            focusOrOpenWorkspaceTab(targetWs.id, targetWs.name, targetPath);
            await loadDirectoryContents(targetPath, targetWs.handle, null);
          } else {
            setPermissionMode(wsPerm === 'denied' ? 'denied' : 'prompt');
          }
          return;
        }

        if (opts?.newTab) {
          const prevWorkspaceId = activeWorkspaceIdRef.current;
          const prevRootHandle = rootHandleRef.current;
          const prevFallbackTree = fallbackTreeRef.current;
          const prevTabId = activeTabIdRef.current;
          setTabs((prev) =>
            prev.map((tab) =>
              tab.id === prevTabId
                ? {
                    ...tab,
                    workspaceId: prevFallbackTree
                      ? null
                      : (tab.workspaceId ?? prevWorkspaceId),
                    workspaceName:
                      tab.workspaceName ??
                      prevRootHandle?.name ??
                      prevFallbackTree?.rootName ??
                      null,
                    fallbackTree: tab.fallbackTree ?? prevFallbackTree ?? null,
                    history: [...navHistoryRef.current],
                    historyIdx: navIdxRef.current,
                  }
                : tab
            )
          );
        }

        const updatedWorkspaces = await deduplicateSavedWorkspaces();
        await saveActiveWorkspaceId(targetWs.id);
        await saveRootDirectoryHandle(targetWs.handle);

        setWorkspaces(updatedWorkspaces);
        const tabId = focusOrOpenWorkspaceTab(
          targetWs.id,
          targetWs.name,
          targetPath,
          opts?.newTab ? { preferNewTab: true } : undefined
        );
        publishFsSyncEvent({
          type: 'workspace-connected',
          sourceTabId: tabId,
          workspaceId: targetWs.id,
          workspaceName: targetWs.name,
        });
        setFallbackTree(null);
        setActiveWorkspaceId(targetWs.id);
        setRootHandle(targetWs.handle);
        setCurrentPath(targetPath);
        setActiveSection('drive');
        setActiveFilter('all');
        setActiveTagId(null);
        setActiveSmartFolderId(null);
        setSearchQuery('');
        setSelectedPaths(new Set());
        setFocusedEntryPath(null);

        let perm = await checkHandlePermission(targetWs.handle, 'readwrite');
        if (perm !== 'granted') {
          perm = await requestHandlePermission(targetWs.handle, 'readwrite');
        }
        if (perm === 'granted') {
          setPermissionMode('granted');
          await loadDirectoryContents(targetPath, targetWs.handle, null);
          void refreshRecursiveIndex(targetWs.handle);
          void refreshTrashItems(targetWs.handle);
        } else {
          setCurrentEntries([]);
          setIndexedEntries([]);
          setTrashItems([]);
          contentSearchRef.current?.clear();
          setPermissionMode(perm === 'denied' ? 'denied' : 'prompt');
        }
      } catch (err) {
        addToast({
          type: 'error',
          title: `Não foi possível abrir "${qa.name}"`,
          description:
            err instanceof Error
              ? err.message
              : 'Verifique se a pasta ainda existe neste caminho do HD.',
        });
      }
    },
    [
      addToast,
      focusOrOpenWorkspaceTab,
      loadDirectoryContents,
      refreshRecursiveIndex,
      refreshTrashItems,
    ]
  );

  const pinDirectoryToQuickAccess = useCallback(
    async (
      dirHandle: ExtendedFileSystemDirectoryHandle,
      meta?: {
        parentWorkspaceName?: string;
        relativePath?: string;
        autoOpenIfEmpty?: boolean;
        toggleIfExists?: boolean;
      }
    ) => {
      const currentList = quickAccessFoldersRef.current;
      let existingItem: QuickAccessFolder | null = null;
      for (const item of currentList) {
        try {
          if (await item.handle.isSameEntry(dirHandle)) {
            existingItem = item;
            break;
          }
        } catch {
          // ignore stale comparison
        }
      }

      if (existingItem) {
        if (meta?.toggleIfExists) {
          const next = currentList.filter((i) => i.id !== existingItem.id);
          setQuickAccessFolders(next);
          await saveQuickAccessFolders(next);
          addToast({
            type: 'info',
            title: 'Removido do acesso rápido',
            description: `"${existingItem.name}" foi desafixado da barra lateral.`,
          });
          return;
        }
        addToast({
          type: 'info',
          title: 'Pasta já fixada no acesso rápido',
          description: `"${existingItem.name}" já está disponível na barra lateral.`,
          action: {
            label: 'Abrir agora',
            onClick: () => void handleSelectQuickAccessFolder(existingItem),
          },
        });
        return;
      }

      let parentWorkspaceName = meta?.parentWorkspaceName;
      let relativePath = meta?.relativePath;
      if (parentWorkspaceName === undefined && relativePath === undefined) {
        try {
          const overlap = await resolveWorkspaceOverlap(dirHandle);
          if (overlap.kind === 'child-of-existing') {
            parentWorkspaceName = overlap.workspace.name;
            relativePath = normalizeFolderPath(overlap.relativePath);
          }
        } catch {
          // ignore overlap lookup
        }
      }

      const created: QuickAccessFolder = {
        id: `qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: dirHandle.name,
        handle: dirHandle,
        parentWorkspaceName,
        relativePath,
        pinnedAt: Date.now(),
      };

      const next = [created, ...currentList].slice(0, 30);
      setQuickAccessFolders(next);
      await saveQuickAccessFolders(next);

      if (meta?.autoOpenIfEmpty && !rootHandleRef.current) {
        await handleSelectQuickAccessFolder(created);
        addToast({
          type: 'success',
          title: 'Projeto fixado e aberto',
          description: `"${created.name}" adicionado ao Acesso Rápido.`,
        });
        return;
      }

      addToast({
        type: 'success',
        title: 'Pasta fixada no acesso rápido',
        description: `Clique em "${created.name}" na barra lateral para alternar a qualquer momento.`,
        action: {
          label: 'Abrir agora',
          onClick: () => void handleSelectQuickAccessFolder(created),
        },
      });
    },
    [addToast, handleSelectQuickAccessFolder]
  );

  // Right-click on an Acesso rápido item (Fotos, Downloads...): choose a
  // new opening folder. The item keeps its label; the destination is
  // persisted with the other quick-access folders.
  const handleChangeQuickAccessFolder = useCallback(
    async (label: string, qaId?: string) => {
      if (!fsApiSupported) {
        addToast({
          type: 'warning',
          title: 'Seletor direto indisponível neste navegador',
          description:
            'Use Chrome, Edge ou Opera para alterar a pasta de abertura.',
        });
        return;
      }
      try {
        const { handle } = await pickLocalDirectory();
        const current = quickAccessFoldersRef.current;
        const replacement: QuickAccessFolder = {
          id: qaId ?? `qa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: label,
          handle,
          pinnedAt: Date.now(),
        };
        const next = qaId
          ? current.map((i) => (i.id === qaId ? replacement : i))
          : [...current.filter((i) => i.name !== label), replacement];
        setQuickAccessFolders(next);
        await saveQuickAccessFolders(next);
        addToast({
          type: 'success',
          title: 'Pasta de abertura alterada',
          description: `"${label}" agora abre "${handle.name}".`,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        addToast({
          type: 'error',
          title: 'Não foi possível alterar a pasta de abertura',
          description: 'Tente de novo escolhendo a nova pasta.',
        });
      }
    },
    [addToast, fsApiSupported]
  );

  const handlePinHdFolder = useCallback(async () => {
    if (!fsApiSupported) {
      addToast({
        type: 'warning',
        title: 'Seletor direto indisponível neste navegador',
        description:
          'Use Chrome, Edge ou Opera para fixar pastas reais do HD no Acesso Rápido.',
      });
      return;
    }
    try {
      const { handle } = await pickLocalDirectory();
      await pinDirectoryToQuickAccess(handle, { autoOpenIfEmpty: true });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (
        err instanceof DOMException &&
        (err.name === 'SecurityError' || err.name === 'NotAllowedError')
      ) {
        addToast({
          type: 'warning',
          title: 'Acesso direto restrito neste contexto',
          description:
            'O navegador restringiu showDirectoryPicker neste frame.',
        });
        return;
      }
      addToast({
        type: 'error',
        title: 'Não foi possível fixar a pasta do HD',
        description:
          err instanceof Error ? err.message : 'Tente novamente.',
      });
    }
  }, [addToast, fsApiSupported, pinDirectoryToQuickAccess]);

  const handleTogglePinCurrentFolderQuickAccess = useCallback(async () => {
    const activeRoot = rootHandleRef.current;
    if (!activeRoot || fallbackTreeRef.current) return;
    const norm = normalizeFolderPath(currentPathRef.current);
    try {
      const targetHandle = norm
        ? await resolveDirectoryByPath(activeRoot, norm)
        : activeRoot;
      await pinDirectoryToQuickAccess(targetHandle, {
        parentWorkspaceName: norm ? activeRoot.name : undefined,
        relativePath: norm || undefined,
        toggleIfExists: true,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Não foi possível fixar esta pasta',
        description:
          err instanceof Error ? err.message : 'Pasta inacessível no disco.',
      });
    }
  }, [addToast, pinDirectoryToQuickAccess]);

  const handleToggleEntryQuickAccess = useCallback(
    async (entry: LocalEntry) => {
      if (entry.kind !== 'directory') return;
      const activeRoot = rootHandleRef.current;
      if (!activeRoot || fallbackTreeRef.current) return;
      try {
        const dirHandle =
          entry.handle && entry.handle.kind === 'directory'
            ? (entry.handle as ExtendedFileSystemDirectoryHandle)
            : await resolveDirectoryByPath(activeRoot, entry.path);
        await pinDirectoryToQuickAccess(dirHandle, {
          parentWorkspaceName: activeRoot.name,
          relativePath: normalizeFolderPath(entry.path),
          toggleIfExists: true,
        });
      } catch (err) {
        addToast({
          type: 'error',
          title: `Não foi possível fixar "${entry.name}"`,
          description:
            err instanceof Error ? err.message : 'Pasta inacessível no disco.',
        });
      }
    },
    [addToast, pinDirectoryToQuickAccess]
  );

  const handleRemoveQuickAccessFolder = useCallback(
    async (id: string) => {
      const target = quickAccessFoldersRef.current.find((q) => q.id === id);
      const next = quickAccessFoldersRef.current.filter((q) => q.id !== id);
      setQuickAccessFolders(next);
      await saveQuickAccessFolders(next);
      if (target) {
        addToast({
          type: 'info',
          title: 'Removido do acesso rápido',
          description: `"${target.name}" foi removido da barra lateral (os arquivos no HD permanecem intactos).`,
        });
      }
    },
    [addToast]
  );

  // Sidebar (Este PC) right-click: open the folder organizer already
  // pointed at that workspace's root (selecting it first if needed).
  const handleOrganizeWorkspace = useCallback(
    async (ws: WorkspaceRecord, tab: 'organize' | 'watched' = 'organize') => {
      if (ws.id !== activeWorkspaceId) {
        await handleSelectWorkspace(ws);
      }
      if (currentPathRef.current !== '') {
        setActiveSection('drive');
        await loadDirectoryContents('', ws.handle, null);
      }
      setActiveSection('drive');
      setFolderOrganizerInitialTab(tab);
      setFolderOrganizerOpen(true);
    },
    [activeWorkspaceId, handleSelectWorkspace, loadDirectoryContents]
  );

  // Automatic routine (watched rule) on a workspace root, for the sidebar
  // menu: state read from the same store the organizer modal writes.
  const getWorkspaceAutomaticState = useCallback(
    (ws: WorkspaceRecord): { hasRule: boolean; enabled: boolean } => {
      const rootRules = loadWatchedFolderRules(ws.id).filter(
        (r) => !r.folderPath
      );
      return {
        hasRule: rootRules.length > 0,
        enabled: rootRules.some((r) => r.enabled),
      };
    },
    []
  );

  const handleToggleWorkspaceAutomatic = useCallback(
    (ws: WorkspaceRecord) => {
      const all = loadWatchedFolderRules(ws.id);
      const rootRules = all.filter((r) => !r.folderPath);
      if (rootRules.length === 0) return;
      const turnOn = !rootRules.some((r) => r.enabled);
      const next = all.map((r) =>
        !r.folderPath ? { ...r, enabled: turnOn } : r
      );
      saveWatchedFolderRules(ws.id, next);
      if (ws.id === activeWorkspaceId) {
        setWatchedRules(next);
      }
      addToast({
        type: 'info',
        title: turnOn
          ? 'Rotina automática ligada'
          : 'Rotina automática desligada',
        description: turnOn
          ? `Arquivos novos em "${ws.name}" serão organizados sozinhos.`
          : `Arquivos novos em "${ws.name}" ficam onde chegarem.`,
      });
    },
    [activeWorkspaceId, addToast]
  );

  const handleConvertVideoToMp3 = useCallback(
    async (entry: LocalEntry) => {
      const baseName = entry.name.replace(/\.[^.]+$/, '') || entry.name;
      const mp3FileName = `${baseName}.mp3`;
      const { taskId, signal } = createTask(
        `Extraindo áudio .MP3 de "${entry.name}"`,
        true
      );
      updateTask(taskId, {
        progress: 5,
        currentItemName: entry.name,
        detail: 'Lendo vídeo local...',
      });

      try {
        const file = await readEntryFile(entry);
        if (signal.aborted) {
          throw new DOMException('Conversão cancelada', 'AbortError');
        }
        updateTask(taskId, {
          progress: 15,
          currentItemName: entry.name,
          detail: 'Decodificando trilha de áudio...',
        });
        const { decodeMediaAudioBuffer, encodeAudioBufferToMp3Blob } =
          await import('./services/audioTools');
        const audioBuffer = await decodeMediaAudioBuffer(file);
        if (signal.aborted) {
          throw new DOMException('Conversão cancelada', 'AbortError');
        }
        const mp3Blob = await encodeAudioBufferToMp3Blob(audioBuffer, {
          kbps: 192,
          signal,
          onProgress: (pct) => {
            const scaled = Math.min(95, 25 + Math.round(pct * 0.7));
            updateTaskThrottled(taskId, {
              progress: scaled,
              currentItemName: mp3FileName,
              detail: `Codificando MP3 (${pct}%)...`,
            });
          },
        });
        if (signal.aborted) {
          throw new DOMException('Conversão cancelada', 'AbortError');
        }
        updateTask(taskId, {
          progress: 96,
          currentItemName: mp3FileName,
          detail: 'Gravando .mp3 na pasta do vídeo...',
        });
        await handleSaveCompanionFile(
          mp3FileName,
          mp3Blob,
          'audio/mpeg',
          entry.parentPath,
          { trackTask: false, forceGoogleDrive: isDriveLocalEntryPath(entry.path) }
        );
        updateTask(taskId, {
          status: 'done',
          progress: 100,
          bytesTransferred: mp3Blob.size,
          totalBytes: mp3Blob.size,
          currentItemName: undefined,
          detail: `${mp3FileName} (${formatBytes(mp3Blob.size)})`,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          updateTask(taskId, {
            status: 'cancelled',
            detail: 'Extração para .mp3 cancelada.',
          });
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Falha ao extrair áudio deste vídeo.';
        updateTask(taskId, {
          status: 'error',
          detail: message,
        });
        addToast({
          type: 'error',
          title: 'Não foi possível converter para .mp3',
          description: message,
        });
      }
    },
    [addToast, createTask, handleSaveCompanionFile, updateTask, updateTaskThrottled]
  );

  const handleChangeDensityStable = useCallback((next: ListDensity) => {
    setDensity(next);
    latestActionsRef.current.persistPrefs({ density: next });
  }, []);

  const handleToggleSidebarCollapse = useCallback(() => {
    const next = !latestActionsRef.current.sidebarCollapsed;
    setSidebarCollapsed(next);
    if (!next) setFocusMode(false);
    latestActionsRef.current.persistPrefs({ sidebarCollapsed: next });
  }, []);

  const handleToggleFocusMode = useCallback(() => {
    setFocusMode((prev) => {
      const next = !prev;
      if (next) {
        focusPrevLayoutRef.current = {
          sidebarCollapsed: latestActionsRef.current.sidebarCollapsed,
          detailsOpen: latestActionsRef.current.detailsOpen,
        };
        setSidebarCollapsed(true);
        setDetailsOpen(false);
      } else {
        const saved = focusPrevLayoutRef.current;
        focusPrevLayoutRef.current = null;
        setSidebarCollapsed(saved?.sidebarCollapsed ?? false);
        setDetailsOpen(saved?.detailsOpen ?? false);
      }
      return next;
    });
  }, []);

  const handleChangeSortFieldStable = useCallback((field: SortField) => {
    if (latestActionsRef.current.sortField === field) return;
    const sortDirection = defaultSortDirection(field);
    setSortField(field);
    setSortDirection(sortDirection);
    latestActionsRef.current.persistPrefs({ sortField: field, sortDirection });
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
      const sortDirection = defaultSortDirection(field);
      setSortField(field);
      setSortDirection(sortDirection);
      latestActionsRef.current.persistPrefs({ sortField: field, sortDirection });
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

  const handleOpenBatchVideoModalStable = useCallback(() => {
    if (selectedVideoEntries.length > 0) {
      setBatchVideoEntries(selectedVideoEntries);
    }
  }, [selectedVideoEntries]);

  const handleQuickLookEntryStable = useCallback((entry: LocalEntry) => {
    if (entry.kind === 'file') {
      setQuickLookEntry(entry);
    }
  }, []);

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
    // Folder + every subfolder, automatically: refresh the recursive index
    // so duplicates hiding in subfolders are found without entering each one.
    if (rootHandleRef.current) void refreshRecursiveIndex(rootHandleRef.current);
  }, [refreshRecursiveIndex]);

  const handlePlayAudioBackgroundStable = useCallback(
    async (entry: LocalEntry, mode: 'dock' | 'pip') => {
      let resolvedEntry = entry;
      if (
        !entry.handle &&
        !entry.fallbackFile &&
        entry.path.startsWith('gdrive://') &&
        gdriveTokenRef.current
      ) {
        const driveFile = driveSiblingFilesRef.current.get(entry.path);
        if (driveFile) {
          try {
            const mat = await materializeDriveFileAsLocalEntry(
              gdriveTokenRef.current,
              driveFile,
              'Google Drive'
            );
            resolvedEntry = mat.entry;
            gdrive.registerDriveOrigin(mat.entry.path, {
              driveFile,
              exportedFromWorkspace: mat.exportedFromWorkspace,
              parentFolderId: driveFile.parents?.[0] || 'root',
            });
          } catch {
            addToast({
              type: 'error',
              title: 'Não foi possível abrir o arquivo do Google Drive',
            });
            return;
          }
        }
      }
      if (!resolvedEntry.handle && !resolvedEntry.fallbackFile && rootHandle && !resolvedEntry.path.startsWith('gdrive://')) {
        const fresh = await resolveFileByPath(rootHandle, entry.path);
        if (!fresh) {
          addToast({
            type: 'error',
            title: 'Áudio não encontrado no HD',
            description: `"${entry.name}" não pôde ser localizado.`,
          });
          return;
        }
        resolvedEntry = fresh;
      }
      const queue = buildMediaQueue(resolvedEntry, 'audio');
      musicControls.playTrack(resolvedEntry, queue, {
        surfaceMode: mode,
        autoPlay: true,
      });
    },
    [addToast, buildMediaQueue, musicControls, rootHandle]
  );

  const handlePlayVideoPipStable = useCallback(
    async (entry: LocalEntry) => {
      let resolvedEntry = entry;
      if (
        !entry.handle &&
        !entry.fallbackFile &&
        entry.path.startsWith('gdrive://') &&
        gdriveTokenRef.current
      ) {
        const driveFile = driveSiblingFilesRef.current.get(entry.path);
        if (driveFile) {
          try {
            const mat = await materializeDriveFileAsLocalEntry(
              gdriveTokenRef.current,
              driveFile,
              'Google Drive'
            );
            resolvedEntry = mat.entry;
            gdrive.registerDriveOrigin(mat.entry.path, {
              driveFile,
              exportedFromWorkspace: mat.exportedFromWorkspace,
              parentFolderId: driveFile.parents?.[0] || 'root',
            });
          } catch {
            addToast({
              type: 'error',
              title: 'Não foi possível abrir o arquivo do Google Drive',
            });
            return;
          }
        }
      }
      if (!resolvedEntry.handle && !resolvedEntry.fallbackFile && rootHandle && !resolvedEntry.path.startsWith('gdrive://')) {
        const fresh = await resolveFileByPath(rootHandle, entry.path);
        if (!fresh) {
          addToast({
            type: 'error',
            title: 'Vídeo não encontrado no HD',
            description: `"${entry.name}" não pôde ser localizado.`,
          });
          return;
        }
        resolvedEntry = fresh;
      }
      const queue = buildMediaQueue(resolvedEntry, 'video');
      if (musicState.isPlaying) musicControls.togglePlay();
      setVideoPip({
        entry: resolvedEntry,
        queue,
        initialTime: 0,
        autoPlay: true,
        volume: 1,
        muted: false,
        playbackRate: 1,
        loopMedia: false,
      });
    },
    [addToast, buildMediaQueue, musicControls, musicState.isPlaying, rootHandle]
  );

  const isEditorOpenOnAudio = Boolean(
    openEntry && isAudioExtension(openEntry.extension)
  );
  const isMusicDockVisible = Boolean(
    musicState.activeTrack &&
      musicState.surfaceMode === 'dock' &&
      !isEditorOpenOnAudio
  );

  const allWorkspaceAudioEntries = useMemo(() => {
    return searchPool
      .filter((item) => item.kind === 'file' && isAudioExtension(item.extension))
      .sort((a, b) =>
        compareNames(a.name, b.name)
      );
  }, [searchPool]);

  const workspacePlaylistFiles = useMemo(() => {
    return searchPool.filter(
      (item) => item.kind === 'file' && ['m3u', 'm3u8'].includes(item.extension.toLowerCase())
    );
  }, [searchPool]);

  const watchedVideos = useWatchedVideos(workspaceKey);
  const videoProgressByPath = useMemo(() => {
    const map = new Map<string, { ratio: number; watched: boolean }>();
    for (const [path, rec] of Object.entries(mediaResumeMap ?? {})) {
      if (!rec || !rec.duration || !isVideoExtension(path.split('.').pop() ?? '')) continue;
      map.set(path, { ratio: Math.min(1, rec.position / rec.duration), watched: Boolean(watchedVideos[path]) });
    }
    for (const path of Object.keys(watchedVideos)) {
      map.set(path, { ratio: 1, watched: true });
    }
    return map;
  }, [mediaResumeMap, watchedVideos]);

  const allWorkspaceVideoEntries = useMemo(() => {
    return searchPool
      .filter((item) => item.kind === 'file' && isVideoExtension(item.extension))
      .sort((a, b) =>
        compareNames(a.name, b.name)
      );
  }, [searchPool]);

  // Fixed / Pinned folders for Video & Music libraries (avoids reading the entire HD)
  const [pinnedVideoFolder, setPinnedVideoFolder] = useState<string>(() =>
    loadPinnedMediaFolder(workspaceKey, 'video')
  );
  const [pinnedMusicFolder, setPinnedMusicFolder] = useState<string>(() =>
    loadPinnedMediaFolder(workspaceKey, 'music')
  );
  const [dedicatedVideoScope, setDedicatedVideoScope] = useState<{
    name: string;
    entries: LocalEntry[];
    allFiles: LocalEntry[];
  } | null>(null);
  const [dedicatedMusicScope, setDedicatedMusicScope] = useState<{
    name: string;
    entries: LocalEntry[];
    playlistFiles: LocalEntry[];
  } | null>(null);

  // Optional linked Google Drive folders for Video, Music & Photo libraries
  const [savedDriveVideoFolder, setSavedDriveVideoFolder] =
    useState<LinkedDriveMediaFolder | null>(() =>
      loadLinkedDriveMediaFolder('video')
    );
  const [savedDriveMusicFolder, setSavedDriveMusicFolder] =
    useState<LinkedDriveMediaFolder | null>(() =>
      loadLinkedDriveMediaFolder('music')
    );
  const [savedDrivePhotoFolder, setSavedDrivePhotoFolder] =
    useState<LinkedDriveMediaFolder | null>(() =>
      loadLinkedDriveMediaFolder('photo')
    );
  const [linkedDriveVideoScope, setLinkedDriveVideoScope] = useState<{
    folderId: string;
    folderName: string;
    entries: LocalEntry[];
    allFiles: LocalEntry[];
  } | null>(null);
  const [linkedDriveMusicScope, setLinkedDriveMusicScope] = useState<{
    folderId: string;
    folderName: string;
    entries: LocalEntry[];
    playlistFiles: LocalEntry[];
  } | null>(null);
  const [linkedDrivePhotoScope, setLinkedDrivePhotoScope] = useState<{
    folderId: string;
    folderName: string;
    entries: LocalEntry[];
    subfolders: DriveMediaSubfolder[];
  } | null>(null);
  const [driveMediaLoading, setDriveMediaLoading] = useState<{
    video: boolean;
    music: boolean;
    photo: boolean;
  }>({ video: false, music: false, photo: false });
  const [driveMediaPickerKind, setDriveMediaPickerKind] = useState<
    'video' | 'music' | 'photo' | null
  >(null);

  useEffect(() => {
    setPinnedVideoFolder(loadPinnedMediaFolder(workspaceKey, 'video'));
    setPinnedMusicFolder(loadPinnedMediaFolder(workspaceKey, 'music'));
  }, [workspaceKey]);

  const loadDedicatedDirIntoScope = useCallback(
    async (
      kind: 'video' | 'music',
      dirHandle: ExtendedFileSystemDirectoryHandle,
      allowPrompt: boolean
    ) => {
      const perm = allowPrompt
        ? await requestHandlePermission(dirHandle, 'read')
        : await checkHandlePermission(dirHandle, 'read');
      if (perm !== 'granted') return false;
      const indexed = await indexDirectoryRecursive(dirHandle, { maxDepth: 8, maxEntries: 8000 });
      if (kind === 'video') {
        const videos = indexed
          .filter((item) => item.kind === 'file' && isVideoExtension(item.extension))
          .sort((a, b) => compareNames(a.name, b.name));
        setDedicatedVideoScope({
          name: dirHandle.name,
          entries: videos,
          allFiles: indexed,
        });
      } else {
        const audios = indexed
          .filter((item) => item.kind === 'file' && isAudioExtension(item.extension))
          .sort((a, b) => compareNames(a.name, b.name));
        const playlists = indexed.filter(
          (item) =>
            item.kind === 'file' &&
            ['m3u', 'm3u8'].includes(item.extension.toLowerCase())
        );
        setDedicatedMusicScope({
          name: dirHandle.name,
          entries: audios,
          playlistFiles: playlists,
        });
      }
      return true;
    },
    []
  );

  // Restore saved dedicated OS folder when opening VideoLibrary or MusicLibrary
  useEffect(() => {
    if (!videoLibraryOpen || dedicatedVideoScope) return;
    let cancelled = false;
    void loadDedicatedMediaDirHandle('video').then((handle) => {
      if (!cancelled && handle) {
        void loadDedicatedDirIntoScope('video', handle, false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [dedicatedVideoScope, loadDedicatedDirIntoScope, videoLibraryOpen]);

  useEffect(() => {
    if (!musicLibraryOpen || dedicatedMusicScope) return;
    let cancelled = false;
    void loadDedicatedMediaDirHandle('music').then((handle) => {
      if (!cancelled && handle) {
        void loadDedicatedDirIntoScope('music', handle, false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [dedicatedMusicScope, loadDedicatedDirIntoScope, musicLibraryOpen]);

  const handleSelectPinnedVideoFolder = useCallback(
    (folderPath: string) => {
      setPinnedVideoFolder(folderPath);
      savePinnedMediaFolder(workspaceKey, 'video', folderPath);
    },
    [workspaceKey]
  );

  const handleSelectPinnedMusicFolder = useCallback(
    (folderPath: string) => {
      setPinnedMusicFolder(folderPath);
      savePinnedMediaFolder(workspaceKey, 'music', folderPath);
    },
    [workspaceKey]
  );

  const handlePickDedicatedMediaFolder = useCallback(
    async (kind: 'video' | 'music') => {
      try {
        const picked = await pickLocalDirectory();
        if (!picked) return;
        await saveDedicatedMediaDirHandle(kind, picked.handle);
        const ok = await loadDedicatedDirIntoScope(kind, picked.handle, true);
        if (ok) {
          addToast({
            type: 'success',
            title:
              kind === 'video'
                ? 'Pasta fixa de vídeos definida'
                : 'Pasta fixa de músicas definida',
            description: `Lendo somente "${picked.handle.name}".`,
          });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        addToast({
          type: 'error',
          title: 'Não foi possível selecionar a pasta',
          description:
            err instanceof Error ? err.message : 'Verifique as permissões.',
        });
      }
    },
    [addToast, loadDedicatedDirIntoScope]
  );

  const loadDriveMediaIntoScope = useCallback(
    async (
      kind: 'video' | 'music' | 'photo',
      folder: LinkedDriveMediaFolder,
      notify: boolean
    ) => {
      if (!gdriveTokenRef.current) return false;
      setDriveMediaLoading((prev) => ({ ...prev, [kind]: true }));
      try {
        const res = await listDriveFolderMediaScope({
          getToken: () => gdriveTokenRef.current,
          folderId: folder.folderId,
          folderName: folder.folderName,
          kind,
        });
        if (kind === 'video') {
          setLinkedDriveVideoScope({
            folderId: res.folderId,
            folderName: res.folderName,
            entries: res.entries,
            allFiles: res.allFiles,
          });
          setDedicatedVideoScope(null);
        } else if (kind === 'photo') {
          setLinkedDrivePhotoScope({
            folderId: res.folderId,
            folderName: res.folderName,
            entries: res.entries,
            subfolders: res.subfolders,
          });
          setDedicatedPhotoScope(null);
        } else {
          setLinkedDriveMusicScope({
            folderId: res.folderId,
            folderName: res.folderName,
            entries: res.entries,
            playlistFiles: res.playlistFiles,
          });
          setDedicatedMusicScope(null);
        }
        if (notify) {
          addToast({
            type: 'success',
            title:
              kind === 'video'
                ? 'Pasta do Google Drive associada aos Vídeos'
                : kind === 'photo'
                  ? 'Pasta do Google Drive associada às Fotos'
                  : 'Pasta do Google Drive associada às Músicas',
            description: `${res.entries.length} ${
              res.entries.length === 1 ? 'arquivo encontrado' : 'arquivos encontrados'
            } em "${res.folderName}".`,
          });
        }
        return true;
      } catch (err) {
        if (err instanceof DriveAuthError) {
          gdrive.handleAuthExpired(err.message);
        } else if (notify) {
          addToast({
            type: 'error',
            title: 'Não foi possível ler a pasta do Google Drive',
            description: err instanceof Error ? err.message : undefined,
          });
        }
        return false;
      } finally {
        setDriveMediaLoading((prev) => ({ ...prev, [kind]: false }));
      }
    },
    [addToast, gdrive]
  );

  // Restore saved Google Drive media folder when library opens & token is active
  useEffect(() => {
    if (
      !videoLibraryOpen ||
      !savedDriveVideoFolder ||
      !gdrive.accessToken ||
      linkedDriveVideoScope?.folderId === savedDriveVideoFolder.folderId
    ) {
      return;
    }
    void loadDriveMediaIntoScope('video', savedDriveVideoFolder, false);
  }, [
    gdrive.accessToken,
    linkedDriveVideoScope?.folderId,
    loadDriveMediaIntoScope,
    savedDriveVideoFolder,
    videoLibraryOpen,
  ]);

  useEffect(() => {
    if (
      !musicLibraryOpen ||
      !savedDriveMusicFolder ||
      !gdrive.accessToken ||
      linkedDriveMusicScope?.folderId === savedDriveMusicFolder.folderId
    ) {
      return;
    }
    void loadDriveMediaIntoScope('music', savedDriveMusicFolder, false);
  }, [
    gdrive.accessToken,
    linkedDriveMusicScope?.folderId,
    loadDriveMediaIntoScope,
    musicLibraryOpen,
    savedDriveMusicFolder,
  ]);

  useEffect(() => {
    if (
      !photoLibraryOpen ||
      !savedDrivePhotoFolder ||
      !gdrive.accessToken ||
      linkedDrivePhotoScope?.folderId === savedDrivePhotoFolder.folderId
    ) {
      return;
    }
    void loadDriveMediaIntoScope('photo', savedDrivePhotoFolder, false);
  }, [
    gdrive.accessToken,
    linkedDrivePhotoScope?.folderId,
    loadDriveMediaIntoScope,
    photoLibraryOpen,
    savedDrivePhotoFolder,
  ]);

  const handleSelectLinkedDriveMediaFolder = useCallback(
    async (kind: 'video' | 'music' | 'photo', folder: LinkedDriveMediaFolder) => {
      saveLinkedDriveMediaFolder(kind, folder);
      if (kind === 'video') {
        setSavedDriveVideoFolder(folder);
      } else if (kind === 'photo') {
        setSavedDrivePhotoFolder(folder);
        void saveDedicatedMediaDirHandle('photo', null);
      } else {
        setSavedDriveMusicFolder(folder);
      }
      await loadDriveMediaIntoScope(kind, folder, true);
    },
    [loadDriveMediaIntoScope]
  );

  const handleClearLinkedDriveMediaFolder = useCallback(
    (kind: 'video' | 'music' | 'photo') => {
      saveLinkedDriveMediaFolder(kind, null);
      if (kind === 'video') {
        setSavedDriveVideoFolder(null);
        setLinkedDriveVideoScope(null);
      } else if (kind === 'photo') {
        setSavedDrivePhotoFolder(null);
        setLinkedDrivePhotoScope(null);
      } else {
        setSavedDriveMusicFolder(null);
        setLinkedDriveMusicScope(null);
      }
    },
    []
  );

  const handleClearDedicatedMediaFolder = useCallback((kind: 'video' | 'music') => {
    void saveDedicatedMediaDirHandle(kind, null);
    if (kind === 'video') setDedicatedVideoScope(null);
    else setDedicatedMusicScope(null);
  }, []);

  const videoFolderOptions = useMemo(
    () => countMediaEntriesByFolder(allWorkspaceVideoEntries, allFolderPaths),
    [allFolderPaths, allWorkspaceVideoEntries]
  );

  const musicFolderOptions = useMemo(
    () => countMediaEntriesByFolder(allWorkspaceAudioEntries, allFolderPaths),
    [allFolderPaths, allWorkspaceAudioEntries]
  );

  const scopedVideoEntries = useMemo(() => {
    if (linkedDriveVideoScope) return linkedDriveVideoScope.entries;
    if (dedicatedVideoScope) return dedicatedVideoScope.entries;
    return filterEntriesByPinnedFolder(
      allWorkspaceVideoEntries,
      pinnedVideoFolder
    );
  }, [
    allWorkspaceVideoEntries,
    dedicatedVideoScope,
    linkedDriveVideoScope,
    pinnedVideoFolder,
  ]);

  const scopedVideoCompanionFiles = useMemo(() => {
    if (linkedDriveVideoScope) return linkedDriveVideoScope.allFiles;
    if (dedicatedVideoScope) return dedicatedVideoScope.allFiles;
    return filterEntriesByPinnedFolder(searchPool, pinnedVideoFolder);
  }, [dedicatedVideoScope, linkedDriveVideoScope, pinnedVideoFolder, searchPool]);

  const scopedMusicEntries = useMemo(() => {
    if (linkedDriveMusicScope) return linkedDriveMusicScope.entries;
    if (dedicatedMusicScope) return dedicatedMusicScope.entries;
    return filterEntriesByPinnedFolder(
      allWorkspaceAudioEntries,
      pinnedMusicFolder
    );
  }, [
    allWorkspaceAudioEntries,
    dedicatedMusicScope,
    linkedDriveMusicScope,
    pinnedMusicFolder,
  ]);

  const scopedMusicPlaylistFiles = useMemo(() => {
    if (linkedDriveMusicScope) return linkedDriveMusicScope.playlistFiles;
    if (dedicatedMusicScope) return dedicatedMusicScope.playlistFiles;
    return filterEntriesByPinnedFolder(workspacePlaylistFiles, pinnedMusicFolder);
  }, [
    dedicatedMusicScope,
    linkedDriveMusicScope,
    pinnedMusicFolder,
    workspacePlaylistFiles,
  ]);

  // Photo Library dedicated/pinned folder scope & save handler
  const [pinnedPhotoFolder, setPinnedPhotoFolder] = useState<string>(() =>
    loadPinnedMediaFolder(workspaceKey, 'photo')
  );
  const [dedicatedPhotoScope, setDedicatedPhotoScope] = useState<{
    name: string;
    dirHandle: ExtendedFileSystemDirectoryHandle;
    entries: LocalEntry[];
    subfolders: Array<{ path: string; name: string }>;
  } | null>(null);

  useEffect(() => {
    setPinnedPhotoFolder(loadPinnedMediaFolder(workspaceKey, 'photo'));
  }, [workspaceKey]);

  const loadDedicatedPhotoDir = useCallback(
    async (
      dirHandle: ExtendedFileSystemDirectoryHandle,
      allowPrompt: boolean
    ) => {
      const perm = allowPrompt
        ? await requestHandlePermission(dirHandle, 'read')
        : await checkHandlePermission(dirHandle, 'read');
      if (perm !== 'granted') return false;
      const indexed = await indexDirectoryRecursive(dirHandle, { maxDepth: 8, maxEntries: 8000 });
      const photos = indexed
        .filter((item) => item.kind === 'file' && isImageExtension(item.extension))
        .sort((a, b) => b.lastModified - a.lastModified);
      const subfolders = indexed
        .filter((item) => item.kind === 'directory')
        .map((item) => ({ path: item.path, name: item.name }))
        .sort((a, b) => compareNames(a.path, b.path));
      setDedicatedPhotoScope({
        name: dirHandle.name,
        dirHandle,
        entries: photos,
        subfolders,
      });
      return true;
    },
    []
  );

  useEffect(() => {
    if (
      !photoLibraryOpen ||
      dedicatedPhotoScope ||
      savedDrivePhotoFolder ||
      linkedDrivePhotoScope
    ) {
      return;
    }
    let cancelled = false;
    void loadDedicatedMediaDirHandle('photo').then((handle) => {
      if (!cancelled && handle) {
        void loadDedicatedPhotoDir(handle, false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    dedicatedPhotoScope,
    linkedDrivePhotoScope,
    loadDedicatedPhotoDir,
    photoLibraryOpen,
    savedDrivePhotoFolder,
  ]);

  const allWorkspacePhotoEntries = useMemo(() => {
    return searchPool
      .filter((item) => item.kind === 'file' && isImageExtension(item.extension))
      .sort((a, b) => b.lastModified - a.lastModified);
  }, [searchPool]);

  const scopedPhotoEntries = useMemo(() => {
    if (linkedDrivePhotoScope) return linkedDrivePhotoScope.entries;
    if (dedicatedPhotoScope) return dedicatedPhotoScope.entries;
    return filterEntriesByPinnedFolder(allWorkspacePhotoEntries, pinnedPhotoFolder);
  }, [
    allWorkspacePhotoEntries,
    dedicatedPhotoScope,
    linkedDrivePhotoScope,
    pinnedPhotoFolder,
  ]);

  const photoFolderOptions = useMemo(
    () => countMediaEntriesByFolder(allWorkspacePhotoEntries, allFolderPaths),
    [allFolderPaths, allWorkspacePhotoEntries]
  );

  const photoAvailableAlbums = useMemo(() => {
    if (linkedDrivePhotoScope) {
      return linkedDrivePhotoScope.subfolders.map((sub) => ({
        path: sub.path,
        name: sub.name,
      }));
    }
    if (dedicatedPhotoScope) {
      return dedicatedPhotoScope.subfolders;
    }
    const prefix = pinnedPhotoFolder ? `${pinnedPhotoFolder}/` : '';
    return allFolderPaths
      .filter((fp) => {
        if (!fp) return false;
        if (!pinnedPhotoFolder) return true;
        return fp === pinnedPhotoFolder || fp.startsWith(prefix);
      })
      .map((fp) => ({
        path: fp,
        name: fp.split('/').pop() || fp,
      }));
  }, [
    allFolderPaths,
    dedicatedPhotoScope,
    linkedDrivePhotoScope,
    pinnedPhotoFolder,
  ]);

  const handleSelectPinnedPhotoFolder = useCallback(
    (folderPath: string) => {
      setPinnedPhotoFolder(folderPath);
      savePinnedMediaFolder(workspaceKey, 'photo', folderPath);
      if (linkedDrivePhotoScope || savedDrivePhotoFolder) {
        saveLinkedDriveMediaFolder('photo', null);
        setSavedDrivePhotoFolder(null);
        setLinkedDrivePhotoScope(null);
      }
      if (dedicatedPhotoScope) {
        setDedicatedPhotoScope(null);
        void saveDedicatedMediaDirHandle('photo', null);
      }
    },
    [
      dedicatedPhotoScope,
      linkedDrivePhotoScope,
      savedDrivePhotoFolder,
      workspaceKey,
    ]
  );

  const handlePickDedicatedPhotoFolder = useCallback(async () => {
    try {
      const { handle: picked } = await pickLocalDirectory();
      const ok = await loadDedicatedPhotoDir(picked, true);
      if (ok) {
        await saveDedicatedMediaDirHandle('photo', picked);
        saveLinkedDriveMediaFolder('photo', null);
        setSavedDrivePhotoFolder(null);
        setLinkedDrivePhotoScope(null);
        addToast({
          type: 'success',
          title: 'Pasta de Fotos conectada',
          description: `Mostrando fotos de "${picked.name}".`,
        });
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      addToast({
        type: 'error',
        title: 'Não foi possível abrir a pasta de Fotos',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }, [addToast, loadDedicatedPhotoDir]);

  const handleClearDedicatedPhotoFolder = useCallback(async () => {
    setDedicatedPhotoScope(null);
    await saveDedicatedMediaDirHandle('photo', null);
  }, []);

  const handleSaveEnhancedPhoto = useCallback(
    async (
      entry: LocalEntry,
      blob: Blob,
      mode: 'copy' | 'overwrite',
      suggestedName: string
    ) => {
      // Save back into linked Google Drive photo folder
      if (isDriveLocalEntryPath(entry.path) && entry.driveFileId) {
        const token = gdriveTokenRef.current;
        if (!token) {
          downloadBlobAsFile(blob, suggestedName);
          addToast({
            type: 'info',
            title: 'Imagem melhorada baixada',
            description: 'Conecte o Google Drive para salvar diretamente na nuvem.',
          });
          return;
        }
        try {
          if (mode === 'overwrite') {
            await updateDriveFileContent(
              token,
              entry.driveFileId,
              blob,
              blob.type || 'image/jpeg'
            );
          } else if (linkedDrivePhotoScope) {
            const file = new File([blob], suggestedName, {
              type: blob.type || 'image/jpeg',
              lastModified: Date.now(),
            });
            const relPath = entry.parentPath
              ? `${entry.parentPath}/${suggestedName}`
              : suggestedName;
            await uploadDriveFileWithPath(
              token,
              file,
              linkedDrivePhotoScope.folderId,
              relPath
            );
          } else {
            downloadBlobAsFile(blob, suggestedName);
            return;
          }
          if (savedDrivePhotoFolder) {
            void loadDriveMediaIntoScope('photo', savedDrivePhotoFolder, false);
          }
          addToast({
            type: 'success',
            title:
              mode === 'overwrite'
                ? 'Foto atualizada no Google Drive'
                : 'Cópia HD salva no Google Drive',
            description: mode === 'overwrite' ? entry.name : suggestedName,
          });
          return;
        } catch (err) {
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
          }
          downloadBlobAsFile(blob, suggestedName);
          addToast({
            type: 'error',
            title: 'Falha ao salvar no Google Drive',
            description: 'A imagem melhorada foi baixada no seu dispositivo.',
          });
          return;
        }
      }

      const activeRoot = dedicatedPhotoScope?.dirHandle ?? rootHandle;
      if (!activeRoot) {
        downloadBlobAsFile(blob, suggestedName);
        return;
      }
      const perm = await requestHandlePermission(activeRoot, 'readwrite');
      if (perm !== 'granted') {
        downloadBlobAsFile(blob, suggestedName);
        addToast({
          type: 'info',
          title: 'Imagem melhorada baixada',
          description: `Sem permissão de escrita direta; "${suggestedName}" foi baixado.`,
        });
        return;
      }
      const targetDir = await resolveDirectoryByPath(activeRoot, entry.parentPath || '');
      const targetName = mode === 'overwrite' ? entry.name : suggestedName;
      const fh = await targetDir.getFileHandle(targetName, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();

      if (dedicatedPhotoScope) {
        await loadDedicatedPhotoDir(dedicatedPhotoScope.dirHandle, false);
      } else {
        await loadDirectoryContents(currentPath);
        if (rootHandle) void refreshRecursiveIndex(rootHandle);
      }
      addToast({
        type: 'success',
        title: mode === 'overwrite' ? 'Foto atualizada em alta qualidade' : 'Cópia HD salva na pasta',
        description: targetName,
      });
    },
    [
      addToast,
      currentPath,
      dedicatedPhotoScope,
      gdrive,
      linkedDrivePhotoScope,
      loadDedicatedPhotoDir,
      loadDirectoryContents,
      loadDriveMediaIntoScope,
      refreshRecursiveIndex,
      rootHandle,
      savedDrivePhotoFolder,
    ]
  );

  const handleRenamePhoto = useCallback(
    async (entry: LocalEntry, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed || trimmed === entry.name) return;

      if (isDriveLocalEntryPath(entry.path) && entry.driveFileId) {
        const token = gdriveTokenRef.current;
        if (!token) {
          addToast({
            type: 'error',
            title: 'Google Drive desconectado',
            description: 'Conecte sua conta para renomear arquivos na nuvem.',
          });
          return;
        }
        try {
          await renameDriveFile(token, entry.driveFileId, trimmed);
          setLinkedDrivePhotoScope((prev) =>
            prev
              ? {
                  ...prev,
                  entries: prev.entries.map((item) =>
                    item.path === entry.path
                      ? {
                          ...item,
                          name: trimmed,
                          extension: getExtension(trimmed),
                        }
                      : item
                  ),
                }
              : prev
          );
          if (savedDrivePhotoFolder) {
            void loadDriveMediaIntoScope('photo', savedDrivePhotoFolder, false);
          }
          addToast({
            type: 'success',
            title: 'Foto renomeada no Google Drive',
            description: trimmed,
          });
        } catch (err) {
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
          } else {
            addToast({
              type: 'error',
              title: 'Não foi possível renomear a foto',
              description: err instanceof Error ? err.message : undefined,
            });
          }
        }
        return;
      }

      const activeRoot = dedicatedPhotoScope?.dirHandle ?? rootHandle;
      if (!activeRoot) return;
      try {
        const perm = await requestHandlePermission(activeRoot, 'readwrite');
        if (perm !== 'granted') {
          addToast({
            type: 'error',
            title: 'Sem permissão de escrita',
            description: 'Autorize edição na pasta para renomear arquivos.',
          });
          return;
        }
        const parentDir = await resolveDirectoryByPath(activeRoot, entry.parentPath || '');
        await renameEntryInDirectory(parentDir, entry, trimmed);
        if (dedicatedPhotoScope) {
          await loadDedicatedPhotoDir(dedicatedPhotoScope.dirHandle, false);
        } else {
          await loadDirectoryContents(currentPath);
          if (rootHandle) void refreshRecursiveIndex(rootHandle);
        }
        addToast({
          type: 'success',
          title: 'Foto renomeada',
          description: trimmed,
        });
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Não foi possível renomear a foto',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [
      addToast,
      currentPath,
      dedicatedPhotoScope,
      gdrive,
      loadDedicatedPhotoDir,
      loadDirectoryContents,
      loadDriveMediaIntoScope,
      refreshRecursiveIndex,
      rootHandle,
      savedDrivePhotoFolder,
    ]
  );

  const handleDeletePhotos = useCallback(
    async (targets: LocalEntry[]) => {
      if (targets.length === 0) return;

      const driveTargets = targets.filter(
        (item) => isDriveLocalEntryPath(item.path) && Boolean(item.driveFileId)
      );
      if (driveTargets.length > 0) {
        const token = gdriveTokenRef.current;
        if (!token) {
          addToast({
            type: 'error',
            title: 'Google Drive desconectado',
            description: 'Conecte sua conta para mover fotos para a lixeira.',
          });
          return;
        }
        try {
          const trashedPaths = new Set<string>();
          for (const item of driveTargets) {
            if (!item.driveFileId) continue;
            await trashDriveFile(token, item.driveFileId, true);
            trashedPaths.add(item.path);
          }
          setLinkedDrivePhotoScope((prev) =>
            prev
              ? {
                  ...prev,
                  entries: prev.entries.filter((item) => !trashedPaths.has(item.path)),
                }
              : prev
          );
          addToast({
            type: 'success',
            title:
              trashedPaths.size === 1
                ? 'Foto movida para a lixeira do Drive'
                : `${trashedPaths.size} fotos movidas para a lixeira do Drive`,
          });
        } catch (err) {
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
          } else {
            addToast({
              type: 'error',
              title: 'Não foi possível excluir do Google Drive',
              description: err instanceof Error ? err.message : undefined,
            });
          }
        }
        return;
      }

      const activeRoot = dedicatedPhotoScope?.dirHandle ?? rootHandle;
      if (!activeRoot) return;
      try {
        const perm = await requestHandlePermission(activeRoot, 'readwrite');
        if (perm !== 'granted') {
          addToast({
            type: 'error',
            title: 'Sem permissão de escrita',
            description: 'Autorize edição na pasta para excluir arquivos.',
          });
          return;
        }
        let deletedCount = 0;
        for (const item of targets) {
          const parentDir = await resolveDirectoryByPath(activeRoot, item.parentPath || '');
          await deleteEntryFromDirectory(parentDir, item);
          deletedCount += 1;
        }
        if (dedicatedPhotoScope) {
          await loadDedicatedPhotoDir(dedicatedPhotoScope.dirHandle, false);
        } else {
          await loadDirectoryContents(currentPath);
          if (rootHandle) void refreshRecursiveIndex(rootHandle);
        }
        addToast({
          type: 'success',
          title:
            deletedCount === 1
              ? 'Foto excluída'
              : `${deletedCount} fotos excluídas`,
        });
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Não foi possível excluir',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [
      addToast,
      currentPath,
      dedicatedPhotoScope,
      gdrive,
      loadDedicatedPhotoDir,
      loadDirectoryContents,
      refreshRecursiveIndex,
      rootHandle,
    ]
  );

  const handleUploadPhotos = useCallback(
    async (files: File[], targetAlbumPath: string) => {
      if (files.length === 0) return;

      if (linkedDrivePhotoScope) {
        const token = gdriveTokenRef.current;
        if (!token) {
          addToast({
            type: 'error',
            title: 'Google Drive desconectado',
            description: 'Conecte sua conta para enviar fotos para a nuvem.',
          });
          return;
        }
        try {
          const folderCache = new Map<string, string>();
          for (const sub of linkedDrivePhotoScope.subfolders) {
            folderCache.set(sub.path, sub.id);
          }
          const cleanTarget = targetAlbumPath.replace(/^\/+|\/+$/g, '');
          let uploadedCount = 0;
          for (const file of files) {
            const relPath = cleanTarget ? `${cleanTarget}/${file.name}` : file.name;
            await uploadDriveFileWithPath(
              token,
              file,
              linkedDrivePhotoScope.folderId,
              relPath,
              folderCache
            );
            uploadedCount += 1;
          }
          if (savedDrivePhotoFolder) {
            await loadDriveMediaIntoScope('photo', savedDrivePhotoFolder, false);
          }
          addToast({
            type: 'success',
            title:
              uploadedCount === 1
                ? 'Foto enviada para o Google Drive'
                : `${uploadedCount} fotos enviadas para o Google Drive`,
            description: cleanTarget
              ? `Álbum: ${cleanTarget}`
              : linkedDrivePhotoScope.folderName,
          });
        } catch (err) {
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
          } else {
            addToast({
              type: 'error',
              title: 'Falha ao enviar fotos para o Google Drive',
              description: err instanceof Error ? err.message : undefined,
            });
          }
        }
        return;
      }

      const activeRoot = dedicatedPhotoScope?.dirHandle ?? rootHandle;
      if (!activeRoot) {
        addToast({
          type: 'error',
          title: 'Nenhuma pasta conectada',
          description: 'Conecte uma pasta local ou do Google Drive para enviar fotos.',
        });
        return;
      }
      try {
        const perm = await requestHandlePermission(activeRoot, 'readwrite');
        if (perm !== 'granted') {
          addToast({
            type: 'error',
            title: 'Sem permissão de escrita',
            description: 'Autorize edição na pasta para adicionar novas fotos.',
          });
          return;
        }
        const cleanTarget =
          targetAlbumPath.replace(/^\/+|\/+$/g, '') ||
          (!dedicatedPhotoScope ? pinnedPhotoFolder : '');
        const targetDir = await resolveDirectoryByPath(activeRoot, cleanTarget);
        let uploadedCount = 0;
        for (const file of files) {
          let finalName = file.name;
          if (await entryExistsInDirectory(targetDir, finalName)) {
            const dot = finalName.lastIndexOf('.');
            const base = dot > 0 ? finalName.slice(0, dot) : finalName;
            const ext = dot > 0 ? finalName.slice(dot) : '';
            let n = 2;
            while (await entryExistsInDirectory(targetDir, `${base} (${n})${ext}`)) {
              n += 1;
            }
            finalName = `${base} (${n})${ext}`;
          }
          const fh = await targetDir.getFileHandle(finalName, { create: true });
          const writable = await fh.createWritable();
          await writable.write(file);
          await writable.close();
          uploadedCount += 1;
        }
        if (dedicatedPhotoScope) {
          await loadDedicatedPhotoDir(dedicatedPhotoScope.dirHandle, false);
        } else {
          await loadDirectoryContents(currentPath);
          if (rootHandle) void refreshRecursiveIndex(rootHandle);
        }
        addToast({
          type: 'success',
          title:
            uploadedCount === 1
              ? 'Foto adicionada à biblioteca'
              : `${uploadedCount} fotos adicionadas à biblioteca`,
          description: cleanTarget || activeRoot.name,
        });
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Não foi possível adicionar as fotos',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [
      addToast,
      currentPath,
      dedicatedPhotoScope,
      gdrive,
      linkedDrivePhotoScope,
      loadDedicatedPhotoDir,
      loadDirectoryContents,
      loadDriveMediaIntoScope,
      pinnedPhotoFolder,
      refreshRecursiveIndex,
      rootHandle,
      savedDrivePhotoFolder,
    ]
  );

  const handleCreatePhotoAlbum = useCallback(
    async (albumName: string, parentPath?: string): Promise<string | null> => {
      const cleanName = albumName
        .trim()
        .replace(/[\\/:"*?<>|]+/g, '-')
        .replace(/^\.+|\.+$/g, '')
        .trim();
      if (!cleanName) return null;

      if (linkedDrivePhotoScope) {
        const token = gdriveTokenRef.current;
        if (!token) {
          addToast({
            type: 'error',
            title: 'Google Drive desconectado',
            description: 'Conecte sua conta para criar álbuns na nuvem.',
          });
          return null;
        }
        try {
          const cleanParent = (parentPath || '').replace(/^\/+|\/+$/g, '');
          const parentSub = cleanParent
            ? linkedDrivePhotoScope.subfolders.find((s) => s.path === cleanParent)
            : null;
          const parentId = parentSub?.id ?? linkedDrivePhotoScope.folderId;
          const created = await createDriveFolder(token, cleanName, parentId);
          const newPath = cleanParent ? `${cleanParent}/${cleanName}` : cleanName;
          setLinkedDrivePhotoScope((prev) => {
            if (!prev) return prev;
            if (prev.subfolders.some((s) => s.path === newPath)) return prev;
            const nextSubs = [
              ...prev.subfolders,
              { id: created.id, name: created.name || cleanName, path: newPath },
            ].sort((a, b) => compareNames(a.path, b.path));
            return { ...prev, subfolders: nextSubs };
          });
          addToast({
            type: 'success',
            title: 'Álbum criado no Google Drive',
            description: newPath,
          });
          return newPath;
        } catch (err) {
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
          } else {
            addToast({
              type: 'error',
              title: 'Não foi possível criar o álbum',
              description: err instanceof Error ? err.message : undefined,
            });
          }
          return null;
        }
      }

      const activeRoot = dedicatedPhotoScope?.dirHandle ?? rootHandle;
      if (!activeRoot) {
        addToast({
          type: 'error',
          title: 'Nenhuma pasta conectada',
          description: 'Conecte uma pasta local ou do Google Drive para criar álbuns.',
        });
        return null;
      }
      try {
        const cleanParent =
          (parentPath || '').replace(/^\/+|\/+$/g, '') ||
          (!dedicatedPhotoScope ? pinnedPhotoFolder : '');
        const parentDir = await resolveDirectoryByPath(activeRoot, cleanParent);
        await createFolderInDirectory(parentDir, cleanParent, cleanName);
        const newPath = cleanParent ? `${cleanParent}/${cleanName}` : cleanName;
        if (dedicatedPhotoScope) {
          await loadDedicatedPhotoDir(dedicatedPhotoScope.dirHandle, false);
        } else {
          await loadDirectoryContents(currentPath);
          if (rootHandle) void refreshRecursiveIndex(rootHandle);
        }
        addToast({
          type: 'success',
          title: 'Álbum criado',
          description: newPath,
        });
        return newPath;
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Não foi possível criar o álbum',
          description: err instanceof Error ? err.message : undefined,
        });
        return null;
      }
    },
    [
      addToast,
      currentPath,
      dedicatedPhotoScope,
      gdrive,
      linkedDrivePhotoScope,
      loadDedicatedPhotoDir,
      loadDirectoryContents,
      pinnedPhotoFolder,
      refreshRecursiveIndex,
      rootHandle,
    ]
  );

  const handleMovePhotosToAlbum = useCallback(
    async (targets: LocalEntry[], targetAlbumPath: string) => {
      if (targets.length === 0) return;

      if (linkedDrivePhotoScope) {
        const token = gdriveTokenRef.current;
        if (!token) {
          addToast({
            type: 'error',
            title: 'Google Drive desconectado',
            description: 'Conecte sua conta para mover fotos na nuvem.',
          });
          return;
        }
        try {
          const cleanTarget = targetAlbumPath.replace(/^\/+|\/+$/g, '');
          let targetFolderId = linkedDrivePhotoScope.folderId;
          if (cleanTarget) {
            const found = linkedDrivePhotoScope.subfolders.find(
              (s) => s.path === cleanTarget
            );
            if (found) {
              targetFolderId = found.id;
            } else {
              const created = await createDriveFolder(
                token,
                cleanTarget.split('/').pop() || cleanTarget,
                linkedDrivePhotoScope.folderId
              );
              targetFolderId = created.id;
            }
          }

          let movedCount = 0;
          for (const item of targets) {
            if (!item.driveFileId) continue;
            const currentParentId =
              item.driveParentId || linkedDrivePhotoScope.folderId;
            if (currentParentId === targetFolderId) continue;
            await moveDriveFile(
              token,
              item.driveFileId,
              [currentParentId],
              targetFolderId
            );
            movedCount += 1;
          }
          if (savedDrivePhotoFolder) {
            await loadDriveMediaIntoScope('photo', savedDrivePhotoFolder, false);
          }
          if (movedCount > 0) {
            addToast({
              type: 'success',
              title:
                movedCount === 1
                  ? 'Foto movida no Google Drive'
                  : `${movedCount} fotos movidas no Google Drive`,
              description: cleanTarget || linkedDrivePhotoScope.folderName,
            });
          }
        } catch (err) {
          if (err instanceof DriveAuthError) {
            gdrive.handleAuthExpired(err.message);
          } else {
            addToast({
              type: 'error',
              title: 'Não foi possível mover as fotos',
              description: err instanceof Error ? err.message : undefined,
            });
          }
        }
        return;
      }

      const activeRoot = dedicatedPhotoScope?.dirHandle ?? rootHandle;
      if (!activeRoot) return;
      try {
        const perm = await requestHandlePermission(activeRoot, 'readwrite');
        if (perm !== 'granted') {
          addToast({
            type: 'error',
            title: 'Sem permissão de escrita',
            description: 'Autorize edição na pasta para mover fotos.',
          });
          return;
        }
        const cleanTarget =
          targetAlbumPath.replace(/^\/+|\/+$/g, '') ||
          (!dedicatedPhotoScope ? pinnedPhotoFolder : '');
        let movedCount = 0;
        for (const item of targets) {
          if (item.parentPath === cleanTarget) continue;
          await moveOrCopyEntryToDirectory(activeRoot, item, cleanTarget, 'move', {
            conflictResolution: 'keep-both',
            skipPermissionCheck: true,
          });
          movedCount += 1;
        }
        if (dedicatedPhotoScope) {
          await loadDedicatedPhotoDir(dedicatedPhotoScope.dirHandle, false);
        } else {
          await loadDirectoryContents(currentPath);
          if (rootHandle) void refreshRecursiveIndex(rootHandle);
        }
        if (movedCount > 0) {
          addToast({
            type: 'success',
            title:
              movedCount === 1
                ? 'Foto movida de álbum'
                : `${movedCount} fotos movidas de álbum`,
            description: cleanTarget || activeRoot.name,
          });
        }
      } catch (err) {
        addToast({
          type: 'error',
          title: 'Não foi possível mover as fotos',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [
      addToast,
      currentPath,
      dedicatedPhotoScope,
      gdrive,
      linkedDrivePhotoScope,
      loadDedicatedPhotoDir,
      loadDirectoryContents,
      loadDriveMediaIntoScope,
      pinnedPhotoFolder,
      refreshRecursiveIndex,
      rootHandle,
      savedDrivePhotoFolder,
    ]
  );

  // Open isolated sidebar streaming apps without conflicting with the explorer's players
  const openMusicLibraryExclusive = useCallback(() => {
    if (musicState.isPlaying) {
      musicControls.togglePlay();
    }
    setVideoPip(null);
    setNowPlayingOpen(false);
    setVideoLibraryOpen(false);
    setPhotoLibraryOpen(false);
    setMusicLibraryOpen(true);
  }, [musicControls, musicState.isPlaying]);

  const openVideoLibraryExclusive = useCallback(() => {
    if (musicState.isPlaying) {
      musicControls.togglePlay();
    }
    setVideoPip(null);
    setNowPlayingOpen(false);
    setMusicLibraryOpen(false);
    setPhotoLibraryOpen(false);
    setVideoLibraryOpen(true);
  }, [musicControls, musicState.isPlaying]);

  const openPhotoLibraryExclusive = useCallback(() => {
    setMusicLibraryOpen(false);
    setVideoLibraryOpen(false);
    setPhotoLibraryOpen(true);
  }, []);

  const handleBrowseAudioDirectory = useCallback(
    async (dirPath: string): Promise<LocalEntry[]> => {
      const cleaned = dirPath
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '');
      const fallback = fallbackTreeRef.current;
      const handle = rootHandleRef.current;

      if (fallback && !handle) {
        const list = [...(fallback.directories.get(cleaned) ?? [])];
        list.sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
          return compareNames(a.name, b.name);
        });
        return list;
      }

      if (handle) {
        const targetDir = await resolveDirectoryByPath(handle, cleaned);
        const list = await listDirectoryEntries(targetDir, cleaned);
        list.sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
          return compareNames(a.name, b.name);
        });
        return list;
      }

      return [];
    },
    []
  );

  const renderTopBar = (variant: 'bar' | 'command') => (
    <TopBar
          variant={variant}
          currentFolderName={currentPath ? currentPath.split('/').pop() : rootName || undefined}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      searchMode={searchMode}
      onSearchModeChange={setSearchMode}
      contentIndexing={contentIndexing}
      indexedContentCount={indexedContentCount}
      searchInputRef={searchInputRef}
      theme={theme}
      onToggleTheme={() => {
        const next: ThemeMode = theme === 'light' ? 'dark' : 'light';
        setTheme(next);
        persistPrefs({ theme: next });
      }}
      onSelectTheme={(next) => {
        setTheme(next);
        persistPrefs({ theme: next });
      }}
      appearancePrefs={appearancePrefs}
      onChangeAppearancePrefs={(patch) =>
        setAppearancePrefs((prev) => ({ ...prev, ...patch }))
      }
      canCreateInActiveDir={permissionMode === 'granted'}
      onRequestNewFolder={() => {
        setActiveSection('drive');
        setCreatingFolderMode('single');
        setCreatingFolder(true);
      }}
      onRequestBatchFolders={() => {
        setActiveSection('drive');
        setCreatingFolderMode('batch');
        setCreatingFolder(true);
      }}
      onRequestNewFile={(type) => {
        setActiveSection('drive');
        setCreatingFileType(type);
      }}
      onOpenCommandPalette={() => setCommandPaletteOpen(true)}
      onOpenMobileMenu={() => setMobileMenuOpen(true)}
      onQuickSearchChip={(chip) => {
        setActiveSection('drive');
        setActiveTagId(null);
        setActiveSmartFolderId(null);
        if (chip === 'today') {
          setActiveFilter('all');
          setAdvancedFilters({
            sizeRange: 'any',
            dateRange: 'today',
            extension: '',
            tagIds: [],
            tagMatchMode: 'any',
          });
        } else if (chip === 'large_videos') {
          setActiveFilter('media');
          setAdvancedFilters({
            sizeRange: 'large',
            dateRange: 'any',
            extension: 'mp4',
            tagIds: [],
            tagMatchMode: 'any',
          });
        } else if (chip === 'pdf') {
          setActiveFilter('pdf');
          setAdvancedFilters(DEFAULT_ADVANCED_FILTERS);
        } else if (chip === 'docx') {
          setActiveFilter('document');
          setAdvancedFilters(DEFAULT_ADVANCED_FILTERS);
        } else if (chip === 'sheets') {
          setActiveFilter('spreadsheet');
          setAdvancedFilters(DEFAULT_ADVANCED_FILTERS);
        } else if (chip === 'images') {
          setActiveFilter('media');
          setAdvancedFilters({
            sizeRange: 'any',
            dateRange: 'any',
            extension: 'png',
            tagIds: [],
            tagMatchMode: 'any',
          });
        } else if (chip === 'audio') {
          setActiveFilter('media');
          setAdvancedFilters({
            sizeRange: 'any',
            dateRange: 'any',
            extension: 'mp3',
            tagIds: [],
            tagMatchMode: 'any',
          });
        }
      }}
      operationHistory={operationHistory}
      onClearOperationHistory={handleClearOperationHistory}
      focusMode={focusMode}
      onToggleFocusMode={handleToggleFocusMode}
      uiProfile={uiProfile}
      onChangeUiProfile={handleChangeUiProfile}
      shortcuts={appShortcuts}
      onOpenShortcutsModal={() => setShortcutsModalOpen(true)}
      tags={customTags}
      onSaveSmartSearchAsFolder={handleSaveSmartSearchAsFolder}
    />
  );
  const isExplorerSection = !['dashboard','google-drive','network-hd','organizer','notes'].includes(activeSection);
  const showExplorerBars =
    isExplorerSection &&
    Boolean(rootName) &&
    permissionMode !== 'prompt' &&
    permissionMode !== 'denied' &&
    permissionMode !== 'disconnected';
  const showDetailsHeaderSlot =
    showExplorerBars && isLgViewport && detailsOpen && Boolean(detailsEntry);

  return (
    <div data-explorer-section={isExplorerSection ? '1' : undefined} className="h-screen w-screen overflow-hidden flex flex-col ld-app-backdrop text-slate-900 dark:text-slate-100">
      {/* Bar (a): logo + folder tabs, full width (mockup). The window itself
          is native (Electron without frame:false), so no window controls
          are duplicated here. */}
      <div className="ld-bar-brandtabs flex items-stretch min-w-0 shrink-0 border-b ld-tab-strip relative z-40">
        <div className="flex items-center gap-2 px-3 shrink-0">
          <BrandMark className="w-6 h-6" />
          <span className="font-display text-[15px] font-semibold tracking-tight whitespace-nowrap">
            LocalDrive <span className="text-blue-500">Studio</span>
          </span>
        </div>
        <div ref={setTabsSlot} className="flex-1 min-w-0 flex items-stretch" />
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="lg:hidden self-center mr-2 p-1.5 rounded-md text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] shrink-0"
          title="Abrir navegação"
          aria-label="Abrir navegação"
        >
          <PanelLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={handleToggleSidebarCollapse}
          className="hidden lg:inline-flex self-center mr-2 p-1.5 rounded-md text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.07] shrink-0"
          title={sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
          aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
        >
          <PanelLeft className="w-4 h-4" />
        </button>
      </div>
      {/* Bar (b): back/forward/up + path, with the details header aligned
          on the right when the panel is open (mockup). */}
      {showExplorerBars && (
        <div className="ld-row-address flex items-stretch min-w-0 shrink-0 relative z-[35]">
          <div ref={setAddressSlot} className="flex-1 min-w-0" />
          {showDetailsHeaderSlot && (
            <div
              ref={setDetailsHeaderSlot}
              className="ld-details-header-slot shrink-0 border-l border-slate-200/75 dark:border-white/[0.07] ld-glass-panel-right"
            />
          )}
        </div>
      )}
      <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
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

      {/* Startup Brand Splash Intro */}
      {showSplashIntro && (
        <AppSplashIntro onComplete={() => setShowSplashIntro(false)} />
      )}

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
        favoriteFolders={favoriteFolderList}
        onToggleFavoriteFolder={(path) => {
          setFavorites((prev) => {
            const next = toggleFavoritePath(prev, path);
            void saveFavorites(next);
            return next;
          });
        }}
        trashCount={trashItems.length}
        studyNotesCount={activeStudyNotesCount}
        isOpenMobile={mobileMenuOpen}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleSidebarCollapse}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectWorkspace={handleSelectWorkspaceStable}
        onOpenWorkspaceInNewTab={(ws) => void handleOpenWorkspaceInNewTab(ws)}
        onRemoveWorkspace={(id) => void handleRemoveWorkspace(id)}
        onOrganizeWorkspace={(ws, tab) => void handleOrganizeWorkspace(ws, tab)}
        onToggleWorkspaceQuickAccess={(ws) =>
          void pinDirectoryToQuickAccess(ws.handle, { toggleIfExists: true })
        }
        getWorkspaceAutomaticState={getWorkspaceAutomaticState}
        onToggleWorkspaceAutomatic={handleToggleWorkspaceAutomatic}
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
        pinnedFolders={pinnedFolders}
        currentPath={currentPath}
        folderPaths={allFolderPaths}
        pinnedTabPaths={pinnedTabPaths}
        lockedFolderPaths={lockedFolderPathSet}
        onSelectPinnedFolder={handleSelectPinnedFolder}
        onPinFolderToTab={handlePinFolderToTab}
        onUnpinFolder={(path) => handleTogglePinFolder(path)}
        quickAccessFolders={quickAccessFolders}
        activeQuickAccessId={activeQuickAccessId}
        isCurrentFolderInQuickAccess={Boolean(activeQuickAccessId)}
        fsApiSupported={fsApiSupported}
        onSelectQuickAccessFolder={(qa) =>
          void handleSelectQuickAccessFolder(qa)
        }
        onOpenQuickAccessInNewTab={(qa) =>
          void handleSelectQuickAccessFolder(qa, { newTab: true })
        }
        onPinHdFolder={() => void handlePinHdFolder()}
        onTogglePinCurrentFolderQuickAccess={() =>
          void handleTogglePinCurrentFolderQuickAccess()
        }
        onRemoveQuickAccessFolder={(id) =>
          void handleRemoveQuickAccessFolder(id)
        }
        onChangeQuickAccessFolder={(label, qaId) =>
          void handleChangeQuickAccessFolder(label, qaId)
        }
        onOpenStorageAnalyzer={handleOpenStorageAnalyzerStable}
        onConnectFolder={() => void handleConnectLocalFolder()}
        onFallbackFolder={() => fallbackDirInputRef.current?.click()}
        onReauthorize={() => void handleReauthorize()}
        uiProfile={uiProfile}
        canMutate={permissionMode === 'granted'}
        onDropEntriesOnFolder={handleDropEntriesOnSidebarFolder}
        shortcuts={appShortcuts}
        onOpenBatchRename={handleLaunchBatchRename}
        onOpenBatchFindReplace={handleLaunchBatchFindReplace}
        onOpenBatchImageModal={handleLaunchBatchImageProcess}
        onOpenBatchPdf={() => handleLaunchBatchPdf()}
        onOpenBatchAudioTags={() => handleLaunchBatchAudioTags()}
        onOpenPhotoGallery={() => handleLaunchPhotoGallery()}
        onOpenPrivacySanitizer={() => handleLaunchPrivacySanitizer()}
        onOpenShortcutsModal={() => setShortcutsModalOpen(true)}
        onOpenToolsHub={() => setToolsHubOpen(true)}
        onOpenMusicLibrary={openMusicLibraryExclusive}
        onOpenVideoLibrary={openVideoLibraryExclusive}
        onOpenPhotoLibrary={openPhotoLibraryExclusive}
        onOpenShelf={() => {
          if (!shelfEnabled) handleToggleShelf();
          else setShelfOpenSignal((n) => n + 1);
        }}
        googleDriveConnected={gdrive.isConnected}
        networkHdPeersCount={networkHdPeersCount}
        onDropEntriesOnGoogleDrive={(paths) =>
          void handleDropEntriesOnSidebarGoogleDrive(paths)
        }
        onDropExternalFilesOnGoogleDrive={(e) => {
          const captured = captureExternalDropPayload(e.dataTransfer);
          void handleDropExternalFilesOnSidebarGoogleDrive(captured);
        }}
      />

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Bar (c): commands + search (explorer) or the section top bar. */}
        <div className="flex items-stretch shrink-0 min-w-0">
        <div className="flex-1 min-w-0 flex flex-col">
        {showExplorerBars ? (
          <div ref={setCommandsSlot} className="ld-row-commands shrink-0 relative z-20" />
        ) : (
          !isExplorerSection && renderTopBar('bar')
        )}

        {/* Persistent Open File Tabs Strip in Main Explorer (always visible when any file tab is open) */}
        {openEditorTabs.length > 0 && (
          <div
            className="flex items-center justify-between gap-2 px-3 py-1.5 ld-glass-strip border-b shrink-0"
            role="navigation"
            aria-label="Guias de arquivos abertos"
          >
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-1.5 shrink-0">
                Guias abertas ({openEditorTabs.length})
              </span>
              {openEditorTabs.map((tab) => {
                const isTabAudio =
                  tab.editorKind === 'media' && isAudioExtension(tab.extension);
                const displayTabName =
                  isTabAudio && musicState.activeTrack
                    ? musicState.activeTrack.name
                    : tab.name;
                const isCurrentlyOpen = openEntry?.path === tab.path;
                return (
                  <div
                    key={tab.path}
                    className={`group inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg border text-xs font-medium transition-all shrink-0 max-w-[240px] ${
                      isCurrentlyOpen
                        ? 'ld-tab-active font-semibold'
                        : 'bg-white/65 dark:bg-slate-800/60 border-slate-200/80 dark:border-white/[0.08] text-slate-700 dark:text-slate-200 hover:bg-white/90 dark:hover:bg-slate-800/90 hover:border-blue-400/50 dark:hover:border-blue-400/40 hover:text-blue-700 dark:hover:text-blue-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setOpenHistoryOnMount(false);
                        setMediaLaunchOpts({});
                        setOpenEntry(tab);
                      }}
                      className="flex items-center gap-1.5 truncate text-left flex-1 min-w-0"
                      title={`Clique para voltar a ${displayTabName} (${tab.path})`}
                    >
                      <FileTypeIcon
                        category={tab.category}
                        extension={tab.extension}
                        className="w-3.5 h-3.5 shrink-0"
                      />
                      <span className="truncate">{displayTabName}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenEditorTabs((prev) => {
                          const next = prev.filter((t) => t.path !== tab.path);
                          if (openEntry?.path === tab.path) {
                            setOpenEntry(next[next.length - 1] ?? null);
                          }
                          if (splitEditorEntry?.path === tab.path) {
                            setSplitEditorEntry(null);
                          }
                          return next;
                        });
                      }}
                      className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors shrink-0"
                      title={`Fechar guia ${displayTabName}`}
                      aria-label={`Fechar guia ${displayTabName}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {openEditorTabs.length > 1 && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const left = openEditorTabs[0];
                    const right = openEditorTabs[1];
                    if (left && right) {
                      void handleOpenSideBySide(left, right);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/50 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors whitespace-nowrap"
                  title="Abrir as duas primeiras guias lado a lado ao mesmo tempo"
                >
                  <Columns2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Abrir lado a lado</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenEditorTabs([]);
                    setOpenEntry(null);
                    setSplitEditorEntry(null);
                    setOpenSplitPickerOnMount(false);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors shrink-0"
                  title="Fechar todas as guias abertas"
                >
                  <X className="w-3 h-3" />
                  <span className="hidden sm:inline">Fechar todas</span>
                </button>
              </div>
            )}
          </div>
        )}
        </div>
        {showDetailsHeaderSlot && (
          // The details column runs from its title to the bottom: the bars
          // above the file list stop where it starts.
          <div
            aria-hidden="true"
            className="ld-details-header-slot ld-details-panel shrink-0 border-l border-slate-200/75 dark:border-white/[0.07] ld-glass-panel-right"
          />
        )}
        </div>

        <div className="flex-1 flex flex-col lg:flex-row min-w-0 min-h-0 overflow-hidden">
          {activeSection === 'dashboard' ? (
            <DashboardPanel
              rootName={rootName}
              permissionMode={permissionMode}
              indexedEntries={indexedEntries}
              indexing={indexingTree}
              recents={recents}
              activityMap={activityMap}
              trashItems={trashItems}
              studyNotes={studyNotes}
              searchQuery={searchQuery}
              onConnectFolder={handleConnectFolderStable}
              onFallbackFolder={handleFallbackFolderStable}
              onRefresh={handleRefreshStable}
              onOpenEntry={handleOpenEntryStable}
              onNavigateToFolder={(folderPath) => {
                setActiveSection('drive');
                setActiveFilter('all');
                setActiveTagId(null);
                setActiveSmartFolderId(null);
                handleNavigatePathStable(folderPath);
              }}
              onSelectCategoryFilter={(filter) => {
                setActiveFilter(filter);
                setActiveTagId(null);
                setActiveSmartFolderId(null);
                setActiveSection('drive');
              }}
              onOpenStorageAnalyzer={handleOpenStorageAnalyzerStable}
              onOpenDiskTreemap={() => setDiskTreemapOpen(true)}
              onOpenStudyNotes={(noteId) => {
                if (noteId) setSelectedStudyNoteId(noteId);
                setActiveSection('notes');
              }}
              onOpenTrash={() => setActiveSection('trash')}
              onOpenGoogleDrive={() => setActiveSection('google-drive')}
            />
          ) : activeSection === 'google-drive' ? (
            <>
              <SafeSuspense>
                <GoogleDriveView
                  onNotify={addToast}
                  canSaveToLocalHd={permissionMode === 'granted' && Boolean(rootHandle)}
                  localRootName={rootName}
                  onSaveBlobToLocalHd={async (blob, fileName) => {
                    if (!rootHandle) {
                      throw new Error('Nenhuma pasta local conectada.');
                    }
                    const targetDir = await resolveDirectoryByPath(
                      rootHandle,
                      currentPath
                    );
                    await writeNewBinaryFileInDirectory(
                      targetDir,
                      currentPath,
                      fileName,
                      blob
                    );
                  }}
                  onOpenEntryInStudio={(entry, origin) => {
                    gdrive.registerDriveOrigin(entry.path, origin);
                    if (origin.siblingEntries && origin.siblingDriveFiles) {
                      driveSiblingFilesRef.current = new Map(
                        origin.siblingDriveFiles.map((f) => [
                          `gdrive://${f.id}/${f.name}`,
                          f,
                        ])
                      );
                      setDriveViewerSiblings(origin.siblingEntries);
                    }
                    if (isAudioExtension(entry.extension)) {
                      driveAudioEntriesRef.current.set(entry.path, entry);
                    }
                    void handleOpenEntry(entry);
                  }}
                  onOpenEntrySideBySide={(entry, origin) => {
                    gdrive.registerDriveOrigin(entry.path, origin);
                    if (isAudioExtension(entry.extension)) {
                      driveAudioEntriesRef.current.set(entry.path, entry);
                    }
                    void handleOpenEntrySideBySide(entry);
                  }}
                  onPlayDriveAudio={(entry, queue, mode = 'dock') => {
                    for (const track of queue) {
                      driveAudioEntriesRef.current.set(track.path, track);
                    }
                    driveAudioEntriesRef.current.set(entry.path, entry);
                    musicControls.playTrack(entry, queue, {
                      autoPlay: true,
                      surfaceMode: mode,
                    });
                  }}
                  onEnqueueDriveAudio={(entries, position) => {
                    if (entries.length === 0) return;
                    for (const track of entries) {
                      driveAudioEntriesRef.current.set(track.path, track);
                    }
                    if (!musicState.activeTrack) {
                      musicControls.playTrack(entries[0], entries, {
                        autoPlay: true,
                        surfaceMode: 'dock',
                      });
                    } else {
                      musicControls.enqueueTracks(entries, { position });
                    }
                  }}
                  onPlayDriveVideoPip={(entry) => {
                    setVideoPip({
                      entry,
                      queue: [entry],
                      initialTime: 0,
                      autoPlay: true,
                      volume: 1,
                      muted: false,
                      playbackRate: 1,
                      loopMedia: false,
                    });
                  }}
                  onConvertDriveEntry={(entry, targetExt) =>
                    void handleConvertEntry(entry, targetExt)
                  }
                  onOptimizeDriveEntry={(entry) =>
                    void handleOptimizeEntry(entry)
                  }
                  onConvertDriveVideoToMp3={(entry) =>
                    void handleConvertVideoToMp3(entry)
                  }
                  serverCaps={serverCaps}
                  onOpenDrivePhotoGallery={(images, initialPath) => {
                    setPhotoGalleryState({ images, initialPath });
                  }}
                  onOpenDriveBatchImages={(entries) => {
                    setBatchImageEntries(entries);
                  }}
                  onOpenDriveBatchPdf={(entries) => {
                    setBatchPdfEntries(entries);
                  }}
                  onOpenDriveOcr={(entry) => {
                    setOcrTargetEntry(entry);
                  }}
                  onOpenDrivePrivacySanitizer={(entries) => {
                    setPrivacySanitizerEntries(entries);
                  }}
                  onOpenDriveIntegrity={(entries) => {
                    setIntegrityModalEntries(entries);
                  }}
                  onOpenDriveCompare={(pair) => {
                    setCompareEntries(pair);
                  }}
                  onOpenDriveVault={(entry) => {
                    setVaultModalState({
                      entry,
                      mode:
                        entry.extension.toLowerCase() === 'ldenc'
                          ? 'decrypt'
                          : 'encrypt',
                    });
                  }}
                  onOpenDriveDossier={(entries) => {
                    setPdfDossierEntries(entries);
                  }}
                  splitViewOpen={splitViewOpen}
                  onToggleSplitWithLocal={() => {
                    setSplitViewOpen((prev) => {
                      const next = !prev;
                      if (next) {
                        setSplitPaneSource('local');
                        setSplitPaneWorkspaceId((cur) => cur ?? activeWorkspaceId);
                      }
                      return next;
                    });
                  }}
                  onDropLocalPathsFromPane={(
                    paths,
                    sourceWsId,
                    targetFolderId,
                    targetFolderName
                  ) => {
                    void handleDropLocalPathsToDriveFolder(
                      paths,
                      sourceWsId,
                      targetFolderId,
                      targetFolderName
                    );
                  }}
                />
              </SafeSuspense>

              {splitViewOpen && (
                <SafeSuspense>
                  <SplitPaneExplorer
                    source={splitPaneSource}
                    onChangeSource={setSplitPaneSource}
                    mainPanelSource="google-drive"
                    mainDriveFolder={gdrive.currentDriveFolder}
                    onSwapSides={handleSwapSplitSides}
                    workspaceId={effectiveSplitWorkspaceId}
                    mainWorkspaceId={activeWorkspaceId}
                    workspaces={workspaces}
                    rootName={effectiveSplitRootName}
                    rootHandle={effectiveSplitRootHandle}
                    fallbackTree={
                      effectiveSplitWorkspaceId === activeWorkspaceId
                        ? fallbackTree
                        : null
                    }
                    permissionMode={permissionMode}
                    panePath={splitPanePath}
                    mainPath={currentPath}
                    refreshSignal={splitRefreshSignal}
                    onChangePanePath={setSplitPanePath}
                    onChangePaneWorkspace={(wsId) => {
                      setSplitPaneWorkspaceId(wsId);
                      setSplitPanePath('');
                    }}
                    onConnectNewPaneWorkspace={() =>
                      void handleConnectFolderForSplitPane()
                    }
                    onOpenEntry={(entry) => void handleOpenEntry(entry)}
                    onTransferEntries={(entries, targetDirPath, op, srcHandle) =>
                      handleMoveOrCopyEntries(entries, targetDirPath, op, {
                        sourceRootHandle: srcHandle ?? effectiveSplitRootHandle,
                        destRootHandle: rootHandle,
                        sourceWorkspaceId: effectiveSplitWorkspaceId,
                        destWorkspaceId: activeWorkspaceId,
                      })
                    }
                    onOpenMoveCopyModal={(
                      items,
                      srcHandle,
                      srcWorkspaceId,
                      srcRootName
                    ) => {
                      setSplitPaneMoveState({
                        entries: items,
                        sourceHandle: srcHandle,
                        sourceWorkspaceId: srcWorkspaceId,
                        sourceRootName: srcRootName,
                      });
                    }}
                    onOpenDriveFileInStudio={handleOpenDriveFileInStudioFromPane}
                    onCopyDriveFilesToLocalFolder={async (
                      files,
                      targetRoot,
                      targetDirPath,
                      targetWsId,
                      targetRootLabel
                    ) => {
                      await executeDriveToLocalCopy({
                        files,
                        targetRootHandle: targetRoot ?? rootHandle,
                        targetDirPath,
                        targetWorkspaceId: targetWsId ?? activeWorkspaceId,
                        targetRootName: targetRootLabel ?? rootName,
                      });
                    }}
                    onRequestMoveDriveFilesToLocalFolder={(
                      files,
                      targetRoot,
                      targetDirPath,
                      targetWsId,
                      targetRootLabel
                    ) => {
                      setDriveToLocalTransferState({
                        files,
                        targetRootHandle: targetRoot ?? rootHandle,
                        targetDirPath,
                        targetWorkspaceId: targetWsId ?? activeWorkspaceId,
                        targetRootName: targetRootLabel ?? rootName,
                        defaultOp: 'move',
                      });
                    }}
                    onImportExternalDropToPane={handleImportExternalDropToSplitPane}
                    onDropLocalPathsFromMainToDrive={handleDropLocalPathsToDriveFolder}
                    lockedFolderPaths={lockedFolderPathSet}
                    unlockedFolderPaths={unlockedFolderPaths}
                    onRequestUnlockFolder={(folderPath, onUnlocked) => {
                      requestUnlockIfLocked(folderPath, onUnlocked);
                    }}
                    onNotify={addToast}
                    onClose={() => setSplitViewOpen(false)}
                  />
                </SafeSuspense>
              )}
            </>
          ) : activeSection === 'network-hd' ? (
            <NetworkHdView
              onNotify={addToast}
              onOpenEntryInStudio={(entry) => void handleOpenEntry(entry)}
              onOpenEntrySideBySide={(entry) => void handleOpenEntrySideBySide(entry)}
              onOpenPhotoGallery={(images, initialPath) => {
                setPhotoGalleryState({ images, initialPath });
              }}
              onOpenShareThisPc={() => setRemoteAccessOpen(true)}
              canSaveToLocalHd={permissionMode === 'granted' && Boolean(rootHandle)}
              localRootName={rootName}
              onSaveBlobToLocalHd={async (blob, fileName) => {
                if (!rootHandle) {
                  throw new Error('Nenhuma pasta local conectada.');
                }
                const targetDir = await resolveDirectoryByPath(rootHandle, currentPath);
                await writeNewBinaryFileInDirectory(targetDir, currentPath, fileName, blob);
              }}
              onPeersCountChange={setNetworkHdPeersCount}
              initialWebPairCode={pendingWebHdPairCode}
              onConsumedInitialWebPairCode={() => setPendingWebHdPairCode(null)}
            />
          ) : activeSection === 'organizer' ? (
            <SafeSuspense>
              <OrganizerView onNotify={addToast} />
            </SafeSuspense>
          ) : activeSection === 'notes' ? (
            <StudyKeepBoard
              rootName={rootName}
              permissionMode={permissionMode}
              notes={studyNotes}
              loading={loadingStudyNotes}
              savingNoteIds={savingStudyNoteIds}
              hasUnsyncedDrafts={hasUnsyncedStudyDrafts}
              indexedEntries={indexedEntries}
              initialSelectedNoteId={selectedStudyNoteId}
              onClearInitialSelectedNote={() => setSelectedStudyNoteId(null)}
              onCreateNote={handleCreateStudyNote}
              onUpdateNote={handleUpdateStudyNote}
              onDeleteNotePermanently={handleDeleteStudyNotePermanently}
              onReloadFromDisk={reloadStudyNotesFromSource}
              onSyncDraftsToDisk={handleSyncStudyDraftsToDisk}
              onConnectFolder={handleConnectFolderStable}
              onOpenLinkedEntry={handleOpenEntryStable}
              onSavedFile={handleFileSaved}
              onNotify={addToast}
            />
          ) : (
            <>
              <ErrorBoundary resetKey={currentPath}>
              <FileExplorer
                workspaceKey={workspaceKey}
                rootName={rootName}
                currentPath={currentPath}
                entries={displayedEntries}
                indexedEntries={indexedEntries}
                canUndo={Boolean(undoOp || undoStack.length > 0)}
                undoLabel={(undoOp ?? undoStack[undoStack.length - 1])?.label}
                onUndo={permissionMode === 'granted' ? () => void handleExecuteUndo() : undefined}
                canRedo={redoStack.length > 0}
                redoLabel={redoStack[redoStack.length - 1]?.label}
                onRedo={permissionMode === 'granted' ? () => void handleExecuteRedo() : undefined}
                typeAheadQuery={typeAheadQuery}
                onExtractVirtualZipFiles={handleExtractVirtualZipFiles}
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
                commandBarExtra={renderTopBar('command')}
                barSlots={{
                  tabs: tabsSlot,
                  commands: commandsSlot,
                  address: addressSlot,
                  status: statusSlot,
                }}
                exportingZip={exportingZip}
                canCompareSelected={Boolean(comparablePair)}
                onToggleSelectEntry={handleToggleSelectEntry}
                onSelectOnly={handleSelectOnly}
                onToggleSelectAll={handleToggleSelectAll}
                onClearSelection={handleClearSelection}
                onBatchDownloadZip={handleBatchDownloadZipStable}
                onBatchMoveCopy={handleOpenBatchMove}
                onBatchRename={handleOpenBatchRename}
                onCompareSelected={handleCompareSelectedStable}
                onOpenSideBySide={(left, right) => {
                  void handleOpenSideBySide(left, right);
                }}
                onOpenEntrySideBySide={(entry) => {
                  void handleOpenEntrySideBySide(entry);
                }}
                onOpenInSystem={isDesktopApp() && rootHandle ? handleOpenInSystem : undefined}
                onOpenInViewer={
                  playerAvailable && nativePlayerEnabled()
                    ? (entry) => void handleOpenEntry(entry, { inViewer: true })
                    : undefined
                }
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
                onImportExternalDrop={handleImportExternalDrop}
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
                onCleanOldTrash={(days) => void handleCleanOldTrash(days)}
                onPreviewTrashItem={(item) => void handlePreviewTrashItem(item)}
                tabs={rootName ? tabs : []}
                activeTabId={activeTabId}
                onSelectTab={handleSelectTab}
                onAddTab={handleAddTab}
                onOpenFolderInNewTab={() => void handleOpenFolderInNewTab()}
                onOpenWorkspaceInNewTab={(ws) => void handleOpenWorkspaceInNewTab(ws)}
                onCloseTab={handleCloseTab}
                onCloseOtherTabs={handleCloseOtherTabs}
                onCloseTabsToRight={handleCloseTabsToRight}
                onReopenClosedTab={handleReopenClosedTab}
                closedTabsCount={closedTabsCount}
                onPrefetchFolder={handlePrefetchFolder}
                onTogglePinTab={handleTogglePinTab}
                onReorderTabs={handleReorderTabs}
                onPinFolderToTab={handlePinFolderToTab}
                onTogglePinCurrentFolderTab={handleTogglePinCurrentFolderTab}
                isCurrentFolderPinnedAsTab={isCurrentFolderPinnedAsTab}
                pinnedTabPaths={pinnedTabPaths}
                onDropEntriesOnTab={handleDropEntriesOnTab}
                sessionProfiles={sessionProfiles}
                onSaveSessionProfile={handleSaveSessionProfile}
                onLoadSessionProfile={(profile) =>
                  void handleLoadSessionProfile(profile)
                }
                onDeleteSessionProfile={handleDeleteSessionProfile}
                osLiveSyncEnabled={osLiveSyncEnabled}
                osWatcherMode={osWatcherMode}
                osNotifyExternal={osNotifyExternal}
                osRecentExternalChanges={osRecentExternalChanges}
                onToggleOsLiveSync={handleToggleOsLiveSync}
                onToggleOsNotifyExternal={handleToggleOsNotifyExternal}
                onTriggerOsSyncNow={() => void handleTriggerOsSyncNow()}
                onClearOsExternalChanges={handleClearOsExternalChanges}
                splitViewOpen={splitViewOpen}
                splitPaneSource={splitPaneSource}
                onToggleSplitView={() => {
                  setSplitViewOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      setSplitPaneWorkspaceId((cur) => cur ?? activeWorkspaceId);
                      setSplitPanePath((cur) =>
                        splitPaneWorkspaceId &&
                        splitPaneWorkspaceId !== activeWorkspaceId
                          ? cur
                          : currentPath
                      );
                      setDetailsOpen(false);
                    }
                    return next;
                  });
                }}
                onOpenSplitWithGoogleDrive={() => {
                  if (splitViewOpen && splitPaneSource === 'google-drive') {
                    setSplitViewOpen(false);
                  } else {
                    setSplitPaneSource('google-drive');
                    setSplitViewOpen(true);
                    setDetailsOpen(false);
                  }
                }}
                onDropDriveFilesFromPane={(files, targetDirPath) => {
                  setDriveToLocalTransferState({
                    files,
                    targetRootHandle: rootHandle,
                    targetDirPath,
                    targetWorkspaceId: activeWorkspaceId,
                    targetRootName: rootName,
                    defaultOp: 'copy',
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
                canBatchImagesToPdf={selectedImageEntries.length >= 1}
                canBatchProcessImages={selectedImageEntries.length >= 1}
                canBatchProcessVideos={selectedVideoEntries.length >= 1}
                onBatchMergePdfs={() => void handleBatchMergePdfs()}
                onBatchImagesToPdf={() => void handleBatchImagesToPdf()}
                onOpenBatchImageModal={handleOpenBatchImageModalStable}
                onOpenBatchVideoModal={handleOpenBatchVideoModalStable}
                onSwitchToContentSearch={() => setSearchMode('content')}
                onQuickLookEntry={handleQuickLookEntryStable}
                onConvertEntry={(entry, targetExt) =>
                  void handleConvertEntry(entry, targetExt)
                }
                onOptimizeEntry={(entry) => void handleOptimizeEntry(entry)}
                onExtractZipEntry={(entry) => void handleExtractZipEntry(entry)}
                onOpenEntryHistory={handleOpenEntryHistoryStable}
                onPlayAudioBackground={(entry, mode) =>
                  void handlePlayAudioBackgroundStable(entry, mode)
                }
                videoProgressByPath={videoProgressByPath}
                onEnqueueAudio={(entries, position) => {
                  if (entries.length === 0) return;
                  if (!musicState.activeTrack) {
                    musicControls.playTrack(entries[0], entries, { autoPlay: true, surfaceMode: 'dock' });
                  } else {
                    musicControls.enqueueTracks(entries, { position });
                  }
                }}
                onPlayVideoPip={(entry) => void handlePlayVideoPipStable(entry)}
                uiProfile={uiProfile}
                onOpenFolderOrganizer={() => { setFolderOrganizerInitialTab('organize'); setFolderOrganizerOpen(true); }}
                onOpenBatchMacro={() => setBatchMacroEntries(selectedEntries)}
                onOpenIntegrityChecker={(items) =>
                  setIntegrityModalEntries(
                    items && items.length > 0
                      ? items
                      : displayedEntries.filter((e) => e.kind === 'file')
                  )
                }
                onOpenFolderSync={() => setFolderSyncOpen(true)}
                onOpenBatchFindReplace={() => setBatchFindReplaceOpen(true)}
                onOpenPdfDossier={(entries) => {
                  if (entries && entries.length > 0) {
                    setPdfDossierEntries(entries);
                  } else {
                    const compatible = displayedEntries.filter(isDossierCompatibleEntry);
                    setPdfDossierEntries(compatible.slice(0, 6));
                  }
                }}
                onConvertVideoToMp3={(entry) => void handleConvertVideoToMp3(entry)}
                onOpenOcr={(entry) => setOcrTargetEntry(entry ?? null)}
                onOpenWhiteboard={() => setWhiteboardOpen(true)}
                onOpenCalendarTimeline={() => setCalendarOpen(true)}
                onOpenSpatialBoard={() => setSpatialBoardOpen(true)}
                onOpenDiskTreemap={() => setDiskTreemapOpen(true)}
                onOpenToolsHub={() => setToolsHubOpen(true)}
                onSendToDevice={() => setLanTransfer({ mode: 'send', entries: selectedEntries })}
                pinnedFolderPaths={pinnedFolderPathSet}
                onTogglePinFolder={handleTogglePinFolder}
                quickAccessFolderPaths={quickAccessPathSet}
                onToggleQuickAccessFolder={(entry) =>
                  void handleToggleEntryQuickAccess(entry)
                }
                lockedFolderPaths={lockedFolderPathSet}
                unlockedFolderPaths={unlockedFolderPaths}
                activeProtectedFolderPath={activeProtectedFolderPath}
                onManageFolderLock={handleManageFolderLock}
                onRelockFolder={handleRelockFolder}
                onBatchCutSelected={handleBatchCutSelected}
                onMoveAllCurrentEntries={handleMoveAllCurrentEntries}
                onSelectFilesOnly={handleSelectFilesOnly}
                onAddEntriesToShelf={handleAddEntriesToShelf}
                shelfEnabled={shelfEnabled}
                shelfCount={shelfPaths.length}
                onToggleShelf={handleToggleShelf}
                onOpenPhotoGallery={handleLaunchPhotoGallery}
                onOpenPrivacySanitizer={handleLaunchPrivacySanitizer}
                onSendEntriesToGoogleDrive={(entries) =>
                  void handleSendEntriesToGoogleDrive(entries)
                }
              />
              </ErrorBoundary>

              {/* Secondary Split View Folder Pane (supports independent browsing of HD Local OR Google Drive) */}
              {splitViewOpen && (
                <SafeSuspense>
                  <SplitPaneExplorer
                    source={splitPaneSource}
                    onChangeSource={setSplitPaneSource}
                    mainPanelSource="local"
                    mainDriveFolder={gdrive.currentDriveFolder}
                    onSwapSides={handleSwapSplitSides}
                    workspaceId={effectiveSplitWorkspaceId}
                    mainWorkspaceId={activeWorkspaceId}
                    workspaces={workspaces}
                    rootName={effectiveSplitRootName}
                    rootHandle={effectiveSplitRootHandle}
                    fallbackTree={
                      effectiveSplitWorkspaceId === activeWorkspaceId
                        ? fallbackTree
                        : null
                    }
                    permissionMode={permissionMode}
                    panePath={splitPanePath}
                    mainPath={currentPath}
                    refreshSignal={splitRefreshSignal}
                    onChangePanePath={setSplitPanePath}
                    onChangePaneWorkspace={(wsId) => {
                      setSplitPaneWorkspaceId(wsId);
                      setSplitPanePath('');
                    }}
                    onConnectNewPaneWorkspace={() =>
                      void handleConnectFolderForSplitPane()
                    }
                    onOpenEntry={(entry) => void handleOpenEntry(entry)}
                    onTransferEntries={(entries, targetDirPath, op, srcHandle) =>
                      handleMoveOrCopyEntries(entries, targetDirPath, op, {
                        sourceRootHandle: srcHandle ?? effectiveSplitRootHandle,
                        destRootHandle: rootHandle,
                        sourceWorkspaceId: effectiveSplitWorkspaceId,
                        destWorkspaceId: activeWorkspaceId,
                      })
                    }
                    onOpenMoveCopyModal={(
                      items,
                      srcHandle,
                      srcWorkspaceId,
                      srcRootName
                    ) => {
                      setSplitPaneMoveState({
                        entries: items,
                        sourceHandle: srcHandle,
                        sourceWorkspaceId: srcWorkspaceId,
                        sourceRootName: srcRootName,
                      });
                    }}
                    onOpenDriveFileInStudio={handleOpenDriveFileInStudioFromPane}
                    onCopyDriveFilesToLocalFolder={async (
                      files,
                      targetRoot,
                      targetDirPath,
                      targetWsId,
                      targetRootLabel
                    ) => {
                      await executeDriveToLocalCopy({
                        files,
                        targetRootHandle: targetRoot ?? rootHandle,
                        targetDirPath,
                        targetWorkspaceId: targetWsId ?? activeWorkspaceId,
                        targetRootName: targetRootLabel ?? rootName,
                      });
                    }}
                    onRequestMoveDriveFilesToLocalFolder={(
                      files,
                      targetRoot,
                      targetDirPath,
                      targetWsId,
                      targetRootLabel
                    ) => {
                      setDriveToLocalTransferState({
                        files,
                        targetRootHandle: targetRoot ?? rootHandle,
                        targetDirPath,
                        targetWorkspaceId: targetWsId ?? activeWorkspaceId,
                        targetRootName: targetRootLabel ?? rootName,
                        defaultOp: 'move',
                      });
                    }}
                    onImportExternalDropToPane={handleImportExternalDropToSplitPane}
                    onDropLocalPathsFromMainToDrive={handleDropLocalPathsToDriveFolder}
                    lockedFolderPaths={lockedFolderPathSet}
                    unlockedFolderPaths={unlockedFolderPaths}
                    onRequestUnlockFolder={(folderPath, onUnlocked) => {
                      requestUnlockIfLocked(folderPath, onUnlocked);
                    }}
                    onNotify={addToast}
                    onClose={() => setSplitViewOpen(false)}
                  />
                </SafeSuspense>
              )}

              {/* Right Quick Preview, Tags, Notes & Metadata Details Panel */}
              {detailsOpen && selectedEntries.length >= 2 && (
                <SelectionDetailsPanel
                  entries={selectedEntries}
                  headerSlot={isLgViewport ? detailsHeaderSlot : null}
                  overlayOnMobile={mobileDetailsOverlay}
                  canMutate={permissionMode === 'granted'}
                  zipping={exportingZip}
                  onClose={() => { setMobileDetailsOverlay(false); setDetailsOpen(false); }}
                  onShare={() => setLanTransfer({ mode: 'send', entries: selectedEntries })}
                  onDownloadZip={handleBatchDownloadZipStable}
                  onMoveCopy={handleOpenBatchMove}
                  onFavorite={handleBatchFavoriteStable}
                  onDelete={handleOpenBatchDelete}
                  onClear={handleClearSelection}
                />
              )}
              {detailsOpen && detailsEntry && selectedEntries.length < 2 && (
                <DetailsPanel
                  headerSlot={isLgViewport ? detailsHeaderSlot : null}
                  entry={detailsEntry}
                  workspaceKey={workspaceKey}
                  isFavorite={favoritesSet.has(detailsEntry.path)}
                  canMutate={permissionMode === 'granted'}
                  availableTags={customTags}
                  entryMeta={annotationsMap[detailsEntry.path]}
                  activityEvents={activityMap[detailsEntry.path] ?? []}
                  onClearActivity={handleClearFileActivity}
                  onOpenVersionHistory={(entry) => {
                    setOpenHistoryOnMount(true);
                    void handleOpenEntry(entry, { inViewer: true });
                  }}
                  onClose={() => { setMobileDetailsOverlay(false); setDetailsOpen(false); }}
                  onOpenEditor={(entry) => void handleOpenEntry(entry)}
                  onToggleFavorite={handleToggleFavorite}
                  onDownload={(entry) => void handleDownloadEntry(entry)}
                  onShare={(entry) => setLanTransfer({ mode: 'send', entries: [entry] })}
                  overlayOnMobile={mobileDetailsOverlay}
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
                  canGoPrev={focusedSiblingIndex > 0}
                  canGoNext={
                    focusedSiblingIndex !== -1 &&
                    focusedSiblingIndex < displayedEntries.length - 1
                  }
                  siblingPositionLabel={
                    focusedSiblingIndex !== -1
                      ? `${focusedSiblingIndex + 1} / ${displayedEntries.length}`
                      : undefined
                  }
                  onNavigateSibling={handleNavigateDetailsSibling}
                  onVerifyIntegrity={(entry) => setIntegrityModalEntries([entry])}
                />
              )}
            </>
          )}
        </div>
      </div>
      </div>
      {isExplorerSection && (
        <div ref={setStatusSlot} className="shrink-0 relative z-20" />
      )}

      {/* Persistent Cross-Tab Bottom Music Dock (only for explorer playback; hidden inside sidebar Music/Video modes) */}
      {!isEditorOpenOnAudio && !musicLibraryOpen && !videoLibraryOpen && (
        <MusicDock
          musicState={musicState}
          musicControls={musicControls}
          onOpenLibrary={openMusicLibraryExclusive}
          onOpenNowPlaying={() => setNowPlayingOpen(true)}
          canMutate={permissionMode === 'granted'}
          onMoveTrack={(entry) => setSingleMoveEntry(entry)}
          onDeleteTrack={handleDeleteEntryRequest}
        />
      )}

      {/* Phone / small tablet navigation */}
      {!openEntry && (
        <MobileBottomNav
          activeSection={activeSection}
          onSelectSection={(section) => {
            setActiveTagId(null);
            setActiveSection(section);
          }}
          onSearch={() => searchInputRef.current?.focus()}
          onOpenTools={() => setToolsHubOpen(true)}
          onOpenMore={() => setMobileMenuOpen(true)}
        />
      )}

      {/* Integrated Document/Media Editor Modal */}
      {openEntry && (
        <EditorModal
          entry={openEntry}
          openTabs={openEditorTabs}
          onCloseTabEntry={(tabPath) => {
            setOpenEditorTabs((prev) => {
              const next = prev.filter((t) => t.path !== tabPath);
              if (openEntry.path === tabPath) {
                const nextActive = next[next.length - 1] ?? null;
                setOpenHistoryOnMount(false);
                setMediaLaunchOpts({});
                setOpenEntry(nextActive);
              }
              if (splitEditorEntry?.path === tabPath) {
                setSplitEditorEntry(null);
              }
              return next;
            });
          }}
          onCloseOtherTabs={(keepPath) => {
            setOpenEditorTabs((prev) => {
              const kept = prev.filter((t) => t.path === keepPath);
              if (openEntry.path !== keepPath) {
                setOpenHistoryOnMount(false);
                setMediaLaunchOpts({});
                setOpenEntry(kept[0] ?? null);
              }
              if (splitEditorEntry && splitEditorEntry.path !== keepPath) {
                setSplitEditorEntry(null);
              }
              return kept;
            });
          }}
          onCloseTabsToRight={(tabPath) => {
            setOpenEditorTabs((prev) => {
              const idx = prev.findIndex((t) => t.path === tabPath);
              if (idx === -1) return prev;
              const next = prev.slice(0, idx + 1);
              if (!next.some((t) => t.path === openEntry.path)) {
                setOpenHistoryOnMount(false);
                setMediaLaunchOpts({});
                setOpenEntry(next[next.length - 1] ?? null);
              }
              if (splitEditorEntry && !next.some((t) => t.path === splitEditorEntry.path)) {
                setSplitEditorEntry(null);
              }
              return next;
            });
          }}
          onCloseAllTabs={() => {
            setOpenEditorTabs([]);
            setOpenHistoryOnMount(false);
            setOpenSplitPickerOnMount(false);
            setMediaLaunchOpts({});
            setOpenEntry(null);
            setSplitEditorEntry(null);
          }}
          siblings={
            openEntry.path.startsWith('gdrive://') && driveViewerSiblings
              ? driveViewerSiblings
              : displayedEntries.filter((e) => e.kind === 'file')
          }
          allWorkspaceFiles={indexedEntries.length > 0 ? indexedEntries : currentEntries}
          secondaryEntry={splitEditorEntry}
          initialOpenSplitPicker={openSplitPickerOnMount}
          onChangeSecondaryEntry={(nextSecondary) => {
            setOpenSplitPickerOnMount(false);
            setSplitEditorEntry(nextSecondary);
            if (nextSecondary) {
              setOpenEditorTabs((prev) => {
                if (prev.some((t) => t.path === nextSecondary.path)) return prev;
                return [...prev, nextSecondary].slice(-12);
              });
            }
          }}
          onSwapSplitEntries={handleSwapSplitEntries}
          initialShowHistory={openHistoryOnMount}
          onNavigateEntry={(next, opts) => {
            setOpenHistoryOnMount(false);
            void handleOpenEntry(next, { ...opts, inViewer: true });
          }}
          onStepEntry={(next) => {
            setOpenHistoryOnMount(false);
            setOpenEditorTabs((prev) => tabsAfterStepping(prev, openEntry, next));
            void handleOpenEntry(next, { inViewer: true });
          }}
          workspaceKey={workspaceKey}
          permissionMode={permissionMode}
          onRequestMoveEntry={(entry) => setSingleMoveEntry(entry)}
          onRequestDeleteEntry={handleDeleteEntryRequest}
          onClose={() => {
            setOpenHistoryOnMount(false);
            setOpenSplitPickerOnMount(false);
            setMediaLaunchOpts({});
            // Photos (and audio/video) are ephemeral: leaving the viewer
            // closes their tab automatically, like Explorer. Other files
            // keep their tab; tabs for other files are never touched.
            setOpenEditorTabs((prev) => tabsAfterLeavingViewer(prev, openEntry));
            if (isVideoExtension(openEntry.extension)) resumeMusicAfterVideoRef.current();
            setOpenEntry(null);
            setSplitEditorEntry(null);
          }}
          onSaved={handleFileSaved}
          onSaveCompanionFile={(name, data, mime) =>
            handleSaveCompanionFile(name, data, mime, openEntry.parentPath)
          }
          onExtractZipFiles={(archiveName, items) =>
            handleExtractZipFiles(archiveName, items, openEntry.parentPath)
          }
          onNativeExtractArchive={
            isDesktopApp() && rootHandle ? (archiveEntry) => extractArchiveNative(archiveEntry) : undefined
          }
          onNotify={addToast}
          autoPlayNextVideo={autoPlayNextVideo}
          onToggleAutoPlayNextVideo={handleToggleAutoPlayNextVideo}
          mediaAutoPlayOnLoad={Boolean(mediaLaunchOpts.autoPlay)}
          mediaInitialSeekTime={mediaLaunchOpts.seekTime ?? null}
          onEnterVideoPip={(payload) => {
            const queue = buildMediaQueue(payload.entry, 'video');
            setVideoPip({
              entry: payload.entry,
              queue,
              initialTime: payload.currentTime,
              autoPlay: payload.isPlaying,
              volume: payload.volume,
              muted: payload.muted,
              playbackRate: payload.playbackRate,
              loopMedia: payload.loopMedia,
              overrideStreamUrl: payload.overrideStreamUrl,
              overrideStreamSessionId: payload.overrideStreamSessionId,
            });
            setOpenHistoryOnMount(false);
            setMediaLaunchOpts({});
            setOpenEntry(null);
          }}
          musicState={musicState}
          musicControls={musicControls}
          onMinimizeMusicEditor={() => {
            setOpenHistoryOnMount(false);
            setMediaLaunchOpts({});
            setOpenEntry(null);
          }}
          mediaResumeMap={mediaResumeMap}
          onSaveMediaResume={handleSaveMediaResume}
          rootName={rootName}
          studyNotes={studyNotes}
          savingStudyNoteIds={savingStudyNoteIds}
          onCreateStudyNote={handleCreateStudyNote}
          onUpdateStudyNote={handleUpdateStudyNote}
          onDeleteStudyNotePermanently={handleDeleteStudyNotePermanently}
          onConnectFolder={handleConnectFolderStable}
          browseFolderPaths={allFolderPaths}
          allAudioEntries={allWorkspaceAudioEntries}
          allVideoEntries={allWorkspaceVideoEntries}
          onBrowseAudioDirectory={handleBrowseAudioDirectory}
          onOpenMusicLibrary={openMusicLibraryExclusive}
          onOpenNowPlaying={() => setNowPlayingOpen(true)}
          onMinimizeToExplorer={() => {
            setOpenHistoryOnMount(false);
            setMediaLaunchOpts({});
            setOpenEntry(null);
          }}
          isGoogleDriveEntry={isDriveLocalEntryPath(openEntry.path)}
          onSaveToGoogleDrive={handleSaveToGoogleDrive}
          onSendCopyToGoogleDrive={handleSendCopyFromEditorToDrive}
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

      {/* Batch Video Converter Modal (FLV/AVI/MKV/WMV -> MP4/MP3) */}
      {batchVideoEntries.length > 0 && (
        <BatchVideoModal
          entries={batchVideoEntries}
          onSaveConvertedFile={handleSaveConvertedVideoFile}
          onClose={() => setBatchVideoEntries([])}
        />
      )}

      {/* macOS-style Space Quick Look Modal */}
      {quickLookEntry && (
        <QuickLookModal
          entry={quickLookEntry}
          siblings={displayedEntries}
          onNavigate={(next) => {
            setQuickLookEntry(next);
            setFocusedEntryPath(next.path);
          }}
          onOpenEditor={(entry) => {
            setQuickLookEntry(null);
            void handleOpenEntry(entry);
          }}
          onDownload={(entry) => void handleDownloadEntry(entry)}
          onClose={() => setQuickLookEntry(null)}
        />
      )}

      {/* File Conflict Resolution Modal (Replace / Keep Both / Skip) */}
      {activeConflict && <FileConflictModal conflict={activeConflict} />}

      {/* Installed app: phone browses / streams / edits shared folders */}
      {updateOpen && <UpdateModal onClose={() => setUpdateOpen(false)} />}
      {/* Installed app: discreet "Verificando atualizações..." card at startup */}
      {!updateOpen && <UpdateStatusIndicator onOpen={() => setUpdateOpen(true)} />}
      {remoteAccessOpen && (
        <RemoteAccessModal
          onClose={() => setRemoteAccessOpen(false)}
          connectedRoot={rootHandle}
          onOpenNetworkHd={() => setActiveSection('network-hd')}
        />
      )}

      {/* Send/receive files with a phone on the same Wi-Fi */}
      {lanTransfer && (
        <LanTransferModal
          initialMode={lanTransfer.mode}
          entries={lanTransfer.entries}
          destinationLabel={currentPath ? `${rootName}/${currentPath}` : rootName || 'a pasta aberta'}
          onReceiveFiles={handleImportExternalFiles}
          onClose={() => setLanTransfer(null)}
        />
      )}

      {/* Isolated Spotify-style Music Library (own audio engine & full-screen Now Playing) */}
      {musicLibraryOpen && (
        <MusicLibrary
          open
          onClose={() => setMusicLibraryOpen(false)}
          workspaceKey={
            linkedDriveMusicScope
              ? `gdrive-music::${linkedDriveMusicScope.folderId}`
              : dedicatedMusicScope
                ? `dedicated-music::${dedicatedMusicScope.name}`
                : workspaceKey
          }
          entries={scopedMusicEntries}
          playlistFiles={scopedMusicPlaylistFiles}
          musicState={musicState}
          musicControls={musicControls}
          onNotify={addToast}
          pinnedFolderPath={pinnedMusicFolder}
          dedicatedFolderName={dedicatedMusicScope?.name ?? null}
          driveFolderName={
            linkedDriveMusicScope?.folderName ??
            savedDriveMusicFolder?.folderName ??
            null
          }
          driveLoading={driveMediaLoading.music}
          folderOptions={musicFolderOptions}
          totalHdAudioCount={allWorkspaceAudioEntries.length}
          rootName={rootName}
          onSelectPinnedFolder={handleSelectPinnedMusicFolder}
          onPickDedicatedOsFolder={
            fsApiSupported
              ? () => void handlePickDedicatedMediaFolder('music')
              : undefined
          }
          onClearDedicatedOsFolder={() =>
            handleClearDedicatedMediaFolder('music')
          }
          onPickDriveFolder={() => setDriveMediaPickerKind('music')}
          onClearDriveFolder={() => handleClearLinkedDriveMediaFolder('music')}
          onRefreshDriveFolder={() => {
            if (!gdrive.accessToken) {
              void gdrive.signIn();
              return;
            }
            if (savedDriveMusicFolder) {
              void loadDriveMediaIntoScope('music', savedDriveMusicFolder, true);
            } else {
              setDriveMediaPickerKind('music');
            }
          }}
        />
      )}

      {/* Isolated Netflix-style Video Library (own dedicated StreamingVideoPlayer) */}
      {videoLibraryOpen && (
        <VideoLibrary
          open
          onClose={() => setVideoLibraryOpen(false)}
          workspaceKey={
            linkedDriveVideoScope
              ? `gdrive-video::${linkedDriveVideoScope.folderId}`
              : dedicatedVideoScope
                ? `dedicated-video::${dedicatedVideoScope.name}`
                : workspaceKey
          }
          entries={scopedVideoEntries}
          allWorkspaceFiles={scopedVideoCompanionFiles}
          resumeMap={mediaResumeMap ?? {}}
          watched={watchedVideos}
          onPlayExternal={
            playerAvailable && nativePlayerEnabled()
              ? (entry, queue, fromStart) => playInPlayerWindow(entry, queue, workspaceKey, fromStart ? 0 : null)
              : undefined
          }
          onSaveMediaResume={handleSaveMediaResume}
          onSetWatched={(path, value) => {
            setVideoWatched(workspaceKey, path, value);
            if (!value) handleSaveMediaResume({ path, remove: true });
          }}
          pinnedFolderPath={pinnedVideoFolder}
          dedicatedFolderName={dedicatedVideoScope?.name ?? null}
          driveFolderName={
            linkedDriveVideoScope?.folderName ??
            savedDriveVideoFolder?.folderName ??
            null
          }
          driveLoading={driveMediaLoading.video}
          folderOptions={videoFolderOptions}
          totalHdVideoCount={allWorkspaceVideoEntries.length}
          rootName={rootName}
          onSelectPinnedFolder={handleSelectPinnedVideoFolder}
          onPickDedicatedOsFolder={
            fsApiSupported
              ? () => void handlePickDedicatedMediaFolder('video')
              : undefined
          }
          onClearDedicatedOsFolder={() =>
            handleClearDedicatedMediaFolder('video')
          }
          onPickDriveFolder={() => setDriveMediaPickerKind('video')}
          onClearDriveFolder={() => handleClearLinkedDriveMediaFolder('video')}
          onRefreshDriveFolder={() => {
            if (!gdrive.accessToken) {
              void gdrive.signIn();
              return;
            }
            if (savedDriveVideoFolder) {
              void loadDriveMediaIntoScope('video', savedDriveVideoFolder, true);
            } else {
              setDriveMediaPickerKind('video');
            }
          }}
        />
      )}

      {photoLibraryOpen && (
        <PhotoLibrary
          open
          onClose={() => setPhotoLibraryOpen(false)}
          workspaceKey={
            linkedDrivePhotoScope
              ? `gdrive-photo::${linkedDrivePhotoScope.folderId}`
              : dedicatedPhotoScope
                ? `dedicated-photo::${dedicatedPhotoScope.name}`
                : workspaceKey
          }
          entries={scopedPhotoEntries}
          pinnedFolderPath={pinnedPhotoFolder}
          dedicatedFolderName={dedicatedPhotoScope?.name ?? null}
          driveFolderName={
            linkedDrivePhotoScope?.folderName ??
            savedDrivePhotoFolder?.folderName ??
            null
          }
          driveLoading={driveMediaLoading.photo}
          folderOptions={photoFolderOptions}
          availableAlbums={photoAvailableAlbums}
          totalHdPhotoCount={allWorkspacePhotoEntries.length}
          rootName={rootName || ''}
          canWriteDirect={
            Boolean(linkedDrivePhotoScope && gdrive.accessToken) ||
            Boolean(dedicatedPhotoScope) ||
            permissionMode === 'granted'
          }
          onSelectPinnedFolder={handleSelectPinnedPhotoFolder}
          onPickDedicatedOsFolder={
            fsApiSupported ? () => void handlePickDedicatedPhotoFolder() : undefined
          }
          onClearDedicatedOsFolder={
            dedicatedPhotoScope ? () => void handleClearDedicatedPhotoFolder() : undefined
          }
          onPickDriveFolder={() => setDriveMediaPickerKind('photo')}
          onClearDriveFolder={
            linkedDrivePhotoScope || savedDrivePhotoFolder
              ? () => handleClearLinkedDriveMediaFolder('photo')
              : undefined
          }
          onRefreshDriveFolder={
            savedDrivePhotoFolder
              ? () => {
                  if (gdrive.accessToken) {
                    void loadDriveMediaIntoScope(
                      'photo',
                      savedDrivePhotoFolder,
                      true
                    );
                  } else {
                    setDriveMediaPickerKind('photo');
                  }
                }
              : undefined
          }
          onUploadPhotos={handleUploadPhotos}
          onCreateAlbum={handleCreatePhotoAlbum}
          onMovePhotosToAlbum={handleMovePhotosToAlbum}
          onSaveEnhancedImage={handleSaveEnhancedPhoto}
          onRenamePhoto={handleRenamePhoto}
          onDeletePhotos={handleDeletePhotos}
          onNotify={addToast}
        />
      )}

      {/* Optional Google Drive Folder Picker for Music, Video & Photo libraries */}
      {driveMediaPickerKind && (
        <GoogleDriveFolderPickerModal
          open
          kind={driveMediaPickerKind}
          accessToken={gdrive.accessToken}
          authBusy={gdrive.authBusy}
          initialFolderId={
            driveMediaPickerKind === 'video'
              ? savedDriveVideoFolder?.folderId ?? null
              : driveMediaPickerKind === 'photo'
                ? savedDrivePhotoFolder?.folderId ?? null
                : savedDriveMusicFolder?.folderId ?? null
          }
          onSignIn={() => void gdrive.signIn()}
          onAuthExpired={(msg) => gdrive.handleAuthExpired(msg)}
          onSelectFolder={(folder) =>
            void handleSelectLinkedDriveMediaFolder(driveMediaPickerKind, folder)
          }
          onClose={() => setDriveMediaPickerKind(null)}
        />
      )}

      {nowPlayingOpen && musicState.activeTrack && (
        <NowPlayingView
          open
          onClose={() => setNowPlayingOpen(false)}
          musicState={musicState}
          musicControls={musicControls}
          loadCompanionText={loadMusicCompanionText}
        />
      )}

      {toolsHubOpen && (
        <ToolsHubModal
          onClose={() => setToolsHubOpen(false)}
          tools={(() => {
            const hasFolder = Boolean(rootName) && permissionMode !== 'disconnected';
            const canWrite = permissionMode === 'granted';
            const needFolder = hasFolder ? undefined : 'Abra uma pasta primeiro.';
            const needWrite = !hasFolder
              ? 'Abra uma pasta primeiro.'
              : canWrite
                ? undefined
                : 'Precisa de gravação direta; a pasta está em modo cópia.';
            const ic = 'w-4 h-4';
            const items: ToolsHubItem[] = [
              { id: 'batch-folders', category: 'Organizar', label: 'Criar várias pastas de uma vez', desc: 'Crie listas de pastas, subpastas aninhadas ou sequências numeradas em lote.', keywords: 'criar varias pastas lote multiplas subpastas sequencia', icon: <FolderPlus className={ic} />, unavailableReason: needWrite, onRun: () => { setActiveSection('drive'); setCreatingFolderMode('batch'); setCreatingFolder(true); } },
              { id: 'organizer', category: 'Organizar', label: 'Organizar arquivos', desc: 'Cria pastas por tipo, extensão ou data e move os arquivos.', keywords: 'organizer regras pastas vigiadas', icon: <FolderTree className={ic} />, unavailableReason: needWrite, onRun: () => { setActiveSection('drive'); setFolderOrganizerInitialTab('organize'); setFolderOrganizerOpen(true); } },
              { id: 'rename', category: 'Organizar', label: 'Renomear vários arquivos', desc: 'Prefixo, sufixo, numeração e troca de texto nos nomes.', keywords: 'batch rename lote', icon: <Edit3 className={ic} />, unavailableReason: needWrite, onRun: handleLaunchBatchRename },
              { id: 'find-replace', category: 'Organizar', label: 'Buscar e substituir em vários arquivos', desc: 'Troca um texto ou regex dentro de muitos arquivos de uma vez.', keywords: 'batch find replace regex', icon: <Replace className={ic} />, unavailableReason: needWrite, onRun: handleLaunchBatchFindReplace },
              { id: 'sync', category: 'Organizar', label: 'Copiar alterações para outra pasta', desc: 'Backup incremental: só copia o que mudou.', keywords: 'sync backup espelhar', icon: <FolderSync className={ic} />, unavailableReason: needWrite, onRun: () => { setActiveSection('drive'); setFolderSyncOpen(true); } },
              { id: 'storage', category: 'Organizar', label: 'Analisar espaço e duplicados', desc: 'Mostra o que ocupa mais espaço e arquivos repetidos.', keywords: 'armazenamento duplicados sha', icon: <ScanSearch className={ic} />, unavailableReason: needFolder, onRun: () => setStorageAnalyzerOpen(true) },
              { id: 'treemap', category: 'Organizar', label: 'Mapa de espaço em disco', desc: 'Retângulos proporcionais ao tamanho de cada pasta.', keywords: 'treemap disco', icon: <MapIcon className={ic} />, unavailableReason: needFolder, onRun: () => setDiskTreemapOpen(true) },
              { id: 'calendar', category: 'Organizar', label: 'Encontrar pela data de edição', desc: 'Calendário com o que você alterou em cada dia.', keywords: 'calendário linha do tempo timeline', icon: <CalendarDays className={ic} />, unavailableReason: needFolder, onRun: () => setCalendarOpen(true) },
              { id: 'images', category: 'Converter e editar', label: 'Converter e redimensionar imagens', desc: 'WebP, PNG ou JPEG, com tamanho e qualidade ajustáveis.', keywords: 'bulk image batch webp png jpeg', icon: <ImageIcon className={ic} />, unavailableReason: needFolder, onRun: handleLaunchBatchImageProcess },
              { id: 'pdf', category: 'Converter e editar', label: 'Unir, dividir e girar PDFs', desc: 'Também aplica marca d’água e reduz o tamanho.', keywords: 'pdf lote merge split', icon: <FileStack className={ic} />, unavailableReason: needFolder, onRun: () => handleLaunchBatchPdf() },
              { id: 'dossier', category: 'Converter e editar', label: 'Juntar PDFs, imagens e notas em um PDF', desc: 'Monta um único PDF com capa e numeração.', keywords: 'dossiê dossie', icon: <FileStack className={ic} />, unavailableReason: needFolder, onRun: () => { const sel = selectedEntries.filter(isDossierCompatibleEntry); setPdfDossierEntries(sel.length > 0 ? sel : displayedEntries.filter(isDossierCompatibleEntry).slice(0, 6)); } },
              { id: 'ocr', category: 'Converter e editar', label: 'Extrair texto de imagem ou PDF', desc: 'Reconhecimento de texto (OCR) feito no seu computador.', keywords: 'ocr tesseract', icon: <ScanText className={ic} />, onRun: () => setOcrTargetEntry(null) },
              { id: 'audio-tags', category: 'Converter e editar', label: 'Editar tags de músicas', desc: 'Artista, álbum, ano e capa em vários MP3 de uma vez.', keywords: 'id3 mp3 tags', icon: <Music2 className={ic} />, unavailableReason: needFolder, onRun: () => handleLaunchBatchAudioTags() },
              { id: 'privacy', category: 'Privacidade e segurança', label: 'Remover metadados e localização', desc: 'Limpa dados de câmera, GPS e autor de fotos, PDFs e DOCX.', keywords: 'exif gps sanitizar privacidade', icon: <ShieldOff className={ic} />, unavailableReason: needFolder, onRun: () => handleLaunchPrivacySanitizer() },
              { id: 'integrity', category: 'Privacidade e segurança', label: 'Verificar integridade dos arquivos', desc: 'Gera ou confere códigos SHA-256 para detectar alterações.', keywords: 'sha-256 hash checksum', icon: <ShieldCheck className={ic} />, unavailableReason: needFolder, onRun: () => setIntegrityModalEntries(displayedEntries.filter((e) => e.kind === 'file')) },
              { id: 'video-library', category: 'Estudar e criar', label: 'Biblioteca de vídeos (Streaming)', desc: 'Séries, animes por temporada, filmes e continuar assistindo.', keywords: 'vídeo filme série anime episódio temporada assistir streaming netflix', icon: <Clapperboard className={ic} />, unavailableReason: needFolder, onRun: openVideoLibraryExclusive },
              { id: 'photo-library', category: 'Estudar e criar', label: 'Fotos (Galeria fluida e melhoria HD)', desc: 'Linha do tempo, álbuns, zoom fluido e melhoria de nitidez/qualidade integrada.', keywords: 'fotos imagens galeria melhorar qualidade hd nitidez upscale', icon: <ImageIcon className={ic} />, onRun: openPhotoLibraryExclusive },
              { id: 'music-library', category: 'Estudar e criar', label: 'Biblioteca de músicas (Spotify)', desc: 'Artistas, discografia, álbuns, gêneros, Daily Mixes e playlists.', keywords: 'música player artista álbum playlist m3u spotify streaming', icon: <Music2 className={ic} />, unavailableReason: needFolder, onRun: openMusicLibraryExclusive },
              { id: 'google-drive', category: 'Enviar e receber', label: 'Google Drive', desc: 'Conecte sua conta Google para visualizar, enviar, baixar e organizar arquivos na nuvem.', keywords: 'google drive nuvem cloud conta sincronizar gdrive', icon: <Cloud className={ic} />, onRun: () => setActiveSection('google-drive') },
              { id: 'network-hd', category: 'Enviar e receber', label: 'HD na Rede (outro PC)', desc: 'Conecte-se ao HD compartilhado de outro computador na mesma rede Wi-Fi ou cabo.', keywords: 'hd rede lan outro computador pc compartilhar remoto wifi', icon: <Network className={ic} />, onRun: () => setActiveSection('network-hd') },
              { id: 'organizer', category: 'Estudar e criar', label: 'Organizador', desc: 'Calendário e quadro de tarefas salvos numa pasta só para isso.', keywords: 'organizador calendario agenda trello kanban tarefas datas importantes', icon: <CalendarDays className={ic} />, onRun: () => setActiveSection('organizer') },
              { id: 'notes', category: 'Estudar e criar', label: 'Notas de estudo', desc: 'Notas em Markdown salvas numa pasta do seu disco.', keywords: 'keep notas', icon: <StickyNote className={ic} />, onRun: () => setActiveSection('notes') },
              { id: 'gallery', category: 'Estudar e criar', label: 'Ver fotos em galeria', desc: 'Tela cheia, dados EXIF e comparação antes/depois.', keywords: 'lightbox fotos', icon: <Images className={ic} />, unavailableReason: needFolder, onRun: () => handleLaunchPhotoGallery() },
              { id: 'whiteboard', category: 'Estudar e criar', label: 'Quadro branco', desc: 'Desenhe e salve como SVG.', keywords: 'whiteboard svg desenho', icon: <PenTool className={ic} />, onRun: () => setWhiteboardOpen(true) },
              { id: 'spatial', category: 'Estudar e criar', label: 'Mesa de projetos', desc: 'Espalhe arquivos e notas numa área livre.', keywords: 'canvas mesa infinita', icon: <LayoutDashboard className={ic} />, onRun: () => setSpatialBoardOpen(true) },
              ...(isDesktopApp()
                ? [{ id: 'app-update', category: 'Enviar e receber' as const, label: 'Verificar atualizações', desc: 'Baixe e instale a versão nova sem desinstalar.', keywords: 'atualizar atualização versão nova update instalar', icon: <RefreshCw className={ic} />, onRun: () => setUpdateOpen(true) }]
                : []),
              { id: 'remote-access', category: 'Enviar e receber', label: 'Compartilhar HD na rede (PC e celular)', desc: 'Compartilhe pastas deste computador na rede local para outros PCs e celulares.', keywords: 'compartilhar hd rede lan pc celular remoto streaming assistir editar wifi qr acesso telefone', icon: <Network className={ic} />, onRun: () => setRemoteAccessOpen(true) },
              { id: 'lan-send', category: 'Enviar e receber', label: 'Enviar para outro aparelho', desc: 'Para um celular ou tablet no mesmo Wi-Fi, por QR code.', keywords: 'celular wifi qr compartilhar rede local transferir', icon: <Smartphone className={ic} />, onRun: () => setLanTransfer({ mode: 'send', entries: selectedEntries }) },
              { id: 'lan-receive', category: 'Enviar e receber', label: 'Receber de outro aparelho', desc: 'Fotos e arquivos do celular direto para a pasta aberta.', keywords: 'celular wifi qr receber rede local importar', icon: <Download className={ic} />, unavailableReason: needFolder, onRun: () => setLanTransfer({ mode: 'receive', entries: [] }) },
              { id: 'shortcuts', category: 'Estudar e criar', label: 'Atalhos de teclado', desc: 'Veja e personalize as teclas de cada ação.', keywords: 'atalhos teclas keyboard', icon: <Keyboard className={ic} />, onRun: () => setShortcutsModalOpen(true) },
            ];
            return items;
          })()}
        />
      )}

      {/* Command Palette Modal (Ctrl+K) */}
      {commandPaletteOpen && (
        <CommandPaletteModal
          onOpenOrganizerCard={(id) => {
            setCommandPaletteOpen(false);
            openOrganizerCard(id);
          }}
          entries={indexedEntries.length > 0 ? indexedEntries : currentEntries}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          canMutate={permissionMode === 'granted'}
          theme={theme}
          viewMode={viewMode}
          uiProfile={uiProfile}
          onChangeUiProfile={handleChangeUiProfile}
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
          onOpenStorageAnalyzer={handleOpenStorageAnalyzerStable}
          onOpenFolderOrganizer={() => {
            setActiveSection('drive');
            setFolderOrganizerInitialTab('organize');
            setFolderOrganizerOpen(true);
          }}
          onOpenIntegrityChecker={() =>
            setIntegrityModalEntries(
              displayedEntries.filter((e) => e.kind === 'file')
            )
          }
          onOpenFolderSync={() => {
            setActiveSection('drive');
            setFolderSyncOpen(true);
          }}
          onOpenBatchRename={handleLaunchBatchRename}
          onOpenBatchFindReplace={handleLaunchBatchFindReplace}
          onOpenBatchImageModal={handleLaunchBatchImageProcess}
          onOpenBatchPdf={() => handleLaunchBatchPdf()}
          onOpenBatchAudioTags={() => handleLaunchBatchAudioTags()}
          onOpenPhotoGallery={() => handleLaunchPhotoGallery()}
          onOpenPrivacySanitizer={() => handleLaunchPrivacySanitizer()}
          onOpenShortcutsModal={() => setShortcutsModalOpen(true)}
          shortcuts={appShortcuts}
          onOpenPdfDossier={() => {
            const selectedCompatible = selectedEntries.filter(
              isDossierCompatibleEntry
            );
            setPdfDossierEntries(
              selectedCompatible.length > 0
                ? selectedCompatible
                : displayedEntries.filter(isDossierCompatibleEntry).slice(0, 6)
            );
          }}
          onOpenOcr={() => setOcrTargetEntry(null)}
          onOpenWhiteboard={() => setWhiteboardOpen(true)}
          onOpenCalendarTimeline={() => setCalendarOpen(true)}
          onOpenSpatialBoard={() => setSpatialBoardOpen(true)}
          onOpenDiskTreemap={() => setDiskTreemapOpen(true)}
          onOpenToolsHub={() => setToolsHubOpen(true)}
          onSendToDevice={() => setLanTransfer({ mode: 'send', entries: selectedEntries })}
          onReceiveFromDevice={() => setLanTransfer({ mode: 'receive', entries: [] })}
          pinnedFolders={pinnedFolders}
          onNavigatePath={handleSelectPinnedFolder}
          onToggleTheme={() => {
            const next: ThemeMode = theme === 'light' ? 'dark' : 'light';
            setTheme(next);
            persistPrefs({ theme: next });
          }}
          onSelectTheme={(next) => {
            setTheme(next);
            persistPrefs({ theme: next });
          }}
          onToggleViewMode={() => {
            const next = viewMode === 'list' ? 'grid' : 'list';
            setViewMode(next);
            persistPrefs({ viewMode: next });
          }}
          onToggleDetails={() => setDetailsOpen((o) => !o)}
          focusMode={focusMode}
          onToggleFocusMode={handleToggleFocusMode}
        />
      )}

      {/* App Shortcuts Modal (Dynamic Display & Key Rebinding) */}
      {shortcutsModalOpen && (
        <AppShortcutsModal
          shortcuts={appShortcuts}
          onUpdateShortcuts={handleUpdateAppShortcuts}
          onClose={() => setShortcutsModalOpen(false)}
          onTriggerShortcutAction={handleExecuteAppShortcut}
        />
      )}

      {/* Batch Rename Modal */}
      {batchRenameOpen && selectedEntries.length >= 1 && (
        <BatchRenameModal
          entries={selectedEntries}
          onConfirm={handleBatchRename}
          onCancel={() => setBatchRenameOpen(false)}
        />
      )}

      {/* Storage Analyzer & Duplicate Detector Modal */}
      {storageAnalyzerOpen && (
        <SafeSuspense>
          <StorageAnalyzerModal
            entries={
              indexedEntries.length > 0
                ? entriesInSubtree(indexedEntries, currentPath)
                : currentEntries
            }
            scopePath={currentPath}
            treeScanning={indexingTree}
            workspaceKey={workspaceKey}
            canMutate={permissionMode === 'granted'}
            recentPaths={new Set(recents.map((r) => r.path))}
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
        </SafeSuspense>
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
        <SafeSuspense>
          <FileCompareModal
            leftEntry={compareEntries[0]}
            rightEntry={compareEntries[1]}
            onClose={() => setCompareEntries(null)}
          />
        </SafeSuspense>
      )}

      {/* Automatic Folder Organizer Modal */}
      {folderOrganizerOpen && (
        <SafeSuspense>
          <FolderOrganizerModal
            workspaceKey={workspaceKey}
            currentFolderPath={currentPath}
            currentFolderLabel={currentPath || rootName || 'Raiz'}
            entries={currentEntries}
            allWorkspaceEntries={indexedEntries}
            selectedEntries={selectedEntries}
            initialTab={folderOrganizerInitialTab}
            onClose={() => setFolderOrganizerOpen(false)}
            onOrganize={handleOrganizeCurrentFolder}
            onRevertHistoryRecord={handleRevertOrganizeHistory}
            onWatchedRulesChanged={setWatchedRules}
          />
        </SafeSuspense>
      )}

      {/* Batch PDF Operations Modal */}
      {batchPdfEntries.length > 0 && (
        <SafeSuspense>
          <BatchPdfModal
            entries={batchPdfEntries}
            currentFolderLabel={currentPath || rootName || 'Raiz'}
            canWriteDirect={permissionMode === 'granted'}
            onClose={() => setBatchPdfEntries([])}
            onSaveOutputFile={async (fileName, data, mimeType, parentPath) => {
              await handleSaveCompanionFile(
                fileName,
                data,
                mimeType,
                parentPath ?? currentPath
              );
            }}
            onNotify={addToast}
          />
        </SafeSuspense>
      )}

      {/* Batch Audio / MP3 ID3 Tag Editor Modal */}
      {batchAudioEntries.length > 0 && (
        <SafeSuspense>
          <BatchAudioTagsModal
            entries={batchAudioEntries}
            canWriteDirect={permissionMode === 'granted'}
            onClose={() => setBatchAudioEntries([])}
            onSaveAudioEntry={async (entry, updatedBlob) => {
              if (permissionMode === 'granted' && rootHandle) {
                lastInternalMutationAtRef.current = Date.now();
                await writeEntryToDisk(entry, updatedBlob);
                await loadDirectoryContents(currentPath);
                void refreshRecursiveIndex(rootHandle);
              } else {
                downloadBlobAsFile(updatedBlob, entry.name, 'audio/mpeg');
              }
            }}
            onNotify={addToast}
          />
        </SafeSuspense>
      )}

      {/* Pro Photo Gallery Lightbox Modal (EXIF, GPS, Before/After, Triage) */}
      {photoGalleryState && (
        <SafeSuspense>
          <PhotoGalleryLightboxModal
            workspaceKey={workspaceKey}
            images={photoGalleryState.images}
            initialPath={photoGalleryState.initialPath}
            canWriteDirect={permissionMode === 'granted'}
            onClose={() => setPhotoGalleryState(null)}
            onSaveCleanImage={async (fileName, blob, parentPath) => {
              await handleSaveCompanionFile(
                fileName,
                blob,
                blob.type || 'image/jpeg',
                parentPath ?? currentPath
              );
            }}
            onNotify={addToast}
          />
        </SafeSuspense>
      )}

      {/* Privacy & Metadata Sanitizer Modal */}
      {privacySanitizerEntries.length > 0 && (
        <SafeSuspense>
          <PrivacySanitizerModal
            entries={privacySanitizerEntries}
            canWriteDirect={permissionMode === 'granted'}
            onClose={() => setPrivacySanitizerEntries([])}
            onSaveSanitized={async (entry, blob, mode) => {
              if (mode === 'overwrite' && permissionMode === 'granted' && rootHandle) {
                lastInternalMutationAtRef.current = Date.now();
                await writeEntryToDisk(entry, blob);
                await loadDirectoryContents(currentPath);
                void refreshRecursiveIndex(rootHandle);
              } else {
                const dotIdx = entry.name.lastIndexOf('.');
                const base = dotIdx > 0 ? entry.name.slice(0, dotIdx) : entry.name;
                const ext = dotIdx > 0 ? entry.name.slice(dotIdx) : '';
                const copyName = `${base}_limpo${ext}`;
                await handleSaveCompanionFile(
                  copyName,
                  blob,
                  entry.mimeType || blob.type || 'application/octet-stream',
                  entry.parentPath
                );
              }
            }}
            onNotify={addToast}
          />
        </SafeSuspense>
      )}

      {/* Batch Macro Workflow Modal */}
      {batchMacroEntries.length > 0 && (
        <SafeSuspense>
          <BatchMacroModal
            entries={batchMacroEntries}
            tags={customTags}
            canMutate={permissionMode === 'granted'}
            onClose={() => setBatchMacroEntries([])}
            onRun={handleRunBatchMacro}
          />
        </SafeSuspense>
      )}

      {/* SHA-256 Integrity Checker Modal */}
      {integrityModalEntries && (
        <SafeSuspense>
          <IntegrityCheckerModal
            targetEntries={integrityModalEntries}
            allWorkspaceEntries={
              indexedEntries.length > 0 ? indexedEntries : currentEntries
            }
            canWriteDirect={permissionMode === 'granted'}
            onClose={() => setIntegrityModalEntries(null)}
            onSaveManifestFile={(fileName, data, mimeType) =>
              handleSaveCompanionFile(fileName, data, mimeType, currentPath)
            }
          />
        </SafeSuspense>
      )}

      {/* Local Incremental Folder Sync Modal */}
      {folderSyncOpen && rootHandle && rootName && (
        <SafeSuspense>
          <FolderSyncModal
            rootHandle={rootHandle}
            rootName={rootName}
            currentPath={currentPath}
            onClose={() => setFolderSyncOpen(false)}
            onExecuteSync={handleExecuteFolderSync}
          />
        </SafeSuspense>
      )}

      {/* Multi-file Regex Find & Replace Modal */}
      {batchFindReplaceOpen && (
        <SafeSuspense>
          <BatchFindReplaceModal
            entries={
              indexedEntries.length > 0 ? indexedEntries : currentEntries
            }
            canMutate={permissionMode === 'granted'}
            onClose={() => setBatchFindReplaceOpen(false)}
            onExecuteReplace={handleExecuteBatchReplace}
          />
        </SafeSuspense>
      )}

      {/* Mixed PDF Dossier Builder Modal */}
      {pdfDossierEntries !== null && (
        <SafeSuspense>
          <PdfDossierModal
            initialEntries={pdfDossierEntries}
            allWorkspaceEntries={
              indexedEntries.length > 0 ? indexedEntries : currentEntries
            }
            onClose={() => setPdfDossierEntries(null)}
            onSaveDossier={(fileName, pdfBytes) =>
              handleSaveCompanionFile(
                fileName,
                pdfBytes,
                'application/pdf',
                currentPath
              )
            }
          />
        </SafeSuspense>
      )}

      {/* Local Offline OCR Modal */}
      {ocrTargetEntry !== undefined && (
        <SafeSuspense>
          <OcrModal
            initialEntry={ocrTargetEntry}
            candidateEntries={
              displayedEntries.some((e) => e.kind === 'file')
                ? displayedEntries
                : indexedEntries
            }
            onClose={() => setOcrTargetEntry(undefined)}
            onSaveCompanionFile={(fileName, data, mimeType, parentPath) =>
              handleSaveCompanionFile(
                fileName,
                data,
                mimeType,
                parentPath ?? currentPath
              )
            }
            onNotify={addToast}
          />
        </SafeSuspense>
      )}

      {/* Vector SVG Whiteboard Modal */}
      {whiteboardOpen && (
        <SafeSuspense>
          <VectorWhiteboardModal
            currentFolderLabel={currentPath || rootName || 'Raiz'}
            canWriteDirect={permissionMode === 'granted'}
            onClose={() => setWhiteboardOpen(false)}
            onSaveFile={(fileName, data, mimeType) =>
              handleSaveCompanionFile(fileName, data, mimeType, currentPath)
            }
          />
        </SafeSuspense>
      )}

      {/* Calendar & Timeline ("Achar pelo Dia em que Editei") */}
      {calendarOpen && rootName && (
        <SafeSuspense>
          <CalendarTimelineModal
            rootName={rootName}
            entries={indexedEntries.length > 0 ? indexedEntries : currentEntries}
            canMutate={permissionMode === 'granted'}
            onClose={() => setCalendarOpen(false)}
            onOpenEntry={(entry) => {
              setCalendarOpen(false);
              void handleOpenEntry(entry);
            }}
            onNavigateFolder={(folderPath) => {
              setCalendarOpen(false);
              handleSelectPinnedFolder(folderPath);
            }}
            onDeleteEntry={handleDeleteEntryRequest}
          />
        </SafeSuspense>
      )}

      {/* Infinite Visual Project Canvas (Mesa Infinita Visual) */}
      {spatialBoardOpen && rootName && (
        <SafeSuspense>
          <SpatialCanvasModal
            workspaceKey={workspaceKey}
            rootName={rootName}
            currentPath={currentPath}
            allEntries={indexedEntries.length > 0 ? indexedEntries : currentEntries}
            canMutate={permissionMode === 'granted'}
            onClose={() => setSpatialBoardOpen(false)}
            onOpenEntry={(entry) => void handleOpenEntry(entry)}
            onNavigateFolder={(folderPath) => {
              setSpatialBoardOpen(false);
              handleSelectPinnedFolder(folderPath);
            }}
            onDeleteEntry={handleDeleteEntryRequest}
          />
        </SafeSuspense>
      )}

      {/* Visual Disk Space Mapper (Treemap Interativo por Tamanho) */}
      {diskTreemapOpen && rootName && (
        <SafeSuspense>
          <DiskTreemapModal
            rootName={rootName}
            initialScopePath={currentPath}
            entries={indexedEntries.length > 0 ? indexedEntries : currentEntries}
            canMutate={permissionMode === 'granted'}
            onClose={() => setDiskTreemapOpen(false)}
            onOpenEntry={(entry) => void handleOpenEntry(entry)}
            onNavigateFolder={(folderPath) => {
              setDiskTreemapOpen(false);
              handleSelectPinnedFolder(folderPath);
            }}
            onDeleteEntry={handleDeleteEntryRequest}
          />
        </SafeSuspense>
      )}

      {/* Create New Folder(s) Dialog */}
      {creatingFolder && (
        <CreateFoldersDialog
          title="Nova pasta no HD local"
          destinationLabel={currentPath || rootName || 'Pasta atual'}
          initialMode={creatingFolderMode}
          onCreateSingle={handleCreateFolder}
          onCreateBatch={handleCreateFoldersBatch}
          onCancel={() => setCreatingFolder(false)}
        />
      )}

      {/* Create New Project Dialog */}
      {passwordRequest && (
        <PasswordPromptDialog
          key={`${passwordRequest.entry.path}:${passwordRequest.wrong}`}
          fileName={passwordRequest.entry.name}
          wrong={passwordRequest.wrong}
          onConfirm={(password) => {
            const { entry } = passwordRequest;
            setPasswordRequest(null);
            void extractArchiveNative(entry, password);
          }}
          onCancel={() => setPasswordRequest(null)}
        />
      )}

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
          canMoveToTrash={
            !forcePermanentDelete &&
            Boolean(rootHandle && permissionMode === 'granted')
          }
          onConfirm={(mode) => {
            setForcePermanentDelete(false);
            void handleDeleteEntry(mode);
          }}
          onCancel={() => {
            setForcePermanentDelete(false);
            setDeletingEntry(null);
          }}
        />
      )}

      {/* Confirm Batch Delete Dialog */}
      {batchDeleteOpen && selectedEntries.length > 0 && (
        <ConfirmBatchDeleteDialog
          count={selectedEntries.length}
          canMoveToTrash={
            !forcePermanentDelete &&
            Boolean(rootHandle && permissionMode === 'granted')
          }
          onConfirm={(mode) => {
            setForcePermanentDelete(false);
            void handleBatchDelete(mode);
          }}
          onCancel={() => {
            setForcePermanentDelete(false);
            setBatchDeleteOpen(false);
          }}
        />
      )}

      {/* Batch Move / Cut / Copy Folder Picker Dialog */}
      {batchMoveOpen && selectedEntries.length > 0 && rootName && (
        <FolderPickerDialog
          rootName={rootName}
          folderPaths={allFolderPaths}
          selectedCount={selectedEntries.length}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          lockedFolderPaths={lockedFolderPathSet}
          canPickExternalFolder={isFileSystemAccessSupported()}
          onCutToClipboard={handleBatchCutSelected}
          onCreateSubfolder={handleCreateSubfolderInPicker}
          onConfirm={async (
            targetDirPath,
            operation,
            targetRootOverride?: FolderPickerExternalTarget
          ) => {
            setBatchMoveOpen(false);
            if (targetRootOverride) {
              await handleMoveOrCopyEntries(
                selectedEntries,
                targetDirPath,
                operation,
                {
                  sourceRootHandle: rootHandle,
                  destRootHandle: targetRootOverride.handle,
                  sourceWorkspaceId: activeWorkspaceId,
                  destWorkspaceId: targetRootOverride.workspaceId ?? null,
                  destLabelOverride: targetRootOverride.label,
                }
              );
            } else {
              await handleMoveOrCopyEntries(
                selectedEntries,
                targetDirPath,
                operation
              );
            }
          }}
          onCancel={() => setBatchMoveOpen(false)}
        />
      )}

      {/* Split Pane Move / Cut / Copy Folder Picker Dialog */}
      {splitPaneMoveState &&
        splitPaneMoveState.entries.length > 0 &&
        rootName && (
          <FolderPickerDialog
            rootName={rootName}
            folderPaths={allFolderPaths}
            selectedCount={splitPaneMoveState.entries.length}
            workspaces={workspaces}
            activeWorkspaceId={activeWorkspaceId}
            lockedFolderPaths={lockedFolderPathSet}
            canPickExternalFolder={isFileSystemAccessSupported()}
            onCreateSubfolder={handleCreateSubfolderInPicker}
            onConfirm={async (
              targetDirPath,
              operation,
              targetRootOverride?: FolderPickerExternalTarget
            ) => {
              const pending = splitPaneMoveState;
              setSplitPaneMoveState(null);
              await handleMoveOrCopyEntries(
                pending.entries,
                targetDirPath,
                operation,
                {
                  sourceRootHandle: pending.sourceHandle ?? rootHandle,
                  destRootHandle: targetRootOverride?.handle ?? rootHandle,
                  sourceWorkspaceId: pending.sourceWorkspaceId,
                  destWorkspaceId:
                    targetRootOverride !== undefined
                      ? (targetRootOverride.workspaceId ?? null)
                      : activeWorkspaceId,
                  destLabelOverride: targetRootOverride?.label,
                }
              );
              setSplitRefreshSignal((n) => n + 1);
            }}
            onCancel={() => setSplitPaneMoveState(null)}
          />
        )}

      {/* Confirmation Modal for Google Drive -> Local HD transfers */}
      {driveToLocalTransferState && (
        <div
          className="fixed inset-0 z-[115] bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() =>
            !driveToLocalBusy && setDriveToLocalTransferState(null)
          }
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Download className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Transferir do Google Drive para o HD Local
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  Destino:{' '}
                  {driveToLocalTransferState.targetDirPath ||
                    driveToLocalTransferState.targetRootName ||
                    rootName ||
                    'HD Local'}
                </p>
              </div>
            </div>

            <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 divide-y divide-slate-200/70 dark:divide-slate-800">
              {driveToLocalTransferState.files.map((f) => (
                <div
                  key={f.id}
                  className="px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 truncate"
                >
                  {f.name}
                </div>
              ))}
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Escolha se deseja apenas salvar uma cópia no HD Local ou mover os
              itens (salva no HD Local e envia os originais para a lixeira do
              Google Drive).
            </p>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={driveToLocalBusy}
                onClick={() => setDriveToLocalTransferState(null)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={driveToLocalBusy}
                onClick={() => void handleConfirmDriveToLocalTransfer('copy')}
                className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 ${
                  driveToLocalTransferState.defaultOp === 'copy'
                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                    : 'border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50'
                }`}
              >
                {driveToLocalBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Copiar p/ HD</span>
              </button>
              <button
                type="button"
                disabled={driveToLocalBusy}
                onClick={() => void handleConfirmDriveToLocalTransfer('move')}
                className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 ${
                  driveToLocalTransferState.defaultOp === 'move'
                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                    : 'border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                }`}
              >
                {driveToLocalBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Mover p/ HD (Lixeira Drive)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Item Move / Cut / Copy Folder Picker Dialog (from Right-Click Menu) */}
      {singleMoveEntry && rootName && (
        <FolderPickerDialog
          rootName={rootName}
          folderPaths={allFolderPaths}
          selectedCount={1}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          lockedFolderPaths={lockedFolderPathSet}
          canPickExternalFolder={isFileSystemAccessSupported()}
          onCutToClipboard={() => handleCopyOrCutEntry(singleMoveEntry, 'cut')}
          onCreateSubfolder={handleCreateSubfolderInPicker}
          onConfirm={async (
            targetDirPath,
            operation,
            targetRootOverride?: FolderPickerExternalTarget
          ) => {
            const target = singleMoveEntry;
            setSingleMoveEntry(null);
            if (targetRootOverride) {
              await handleMoveOrCopyEntries([target], targetDirPath, operation, {
                sourceRootHandle: rootHandle,
                destRootHandle: targetRootOverride.handle,
                sourceWorkspaceId: activeWorkspaceId,
                destWorkspaceId: targetRootOverride.workspaceId ?? null,
                destLabelOverride: targetRootOverride.label,
              });
            } else {
              await handleMoveOrCopyEntries([target], targetDirPath, operation);
            }
          }}
          onCancel={() => setSingleMoveEntry(null)}
        />
      )}

      {/* Folder Password Lock Modal (Set / Unlock / Manage) */}
      {folderLockModal && (
        <FolderLockModal
          mode={folderLockModal.mode}
          folderPath={folderLockModal.folderPath}
          folderName={folderLockModal.folderName}
          existingRecord={folderLocks[folderLockModal.folderPath] ?? null}
          isCurrentlyUnlocked={unlockedFolderPaths.has(
            folderLockModal.folderPath
          )}
          onSetPassword={async (password, hint) => {
            const record = await createFolderLockRecord(
              folderLockModal.folderPath,
              password,
              hint
            );
            const nextLocks = {
              ...folderLocksRef.current,
              [record.folderPath]: record,
            };
            persistFolderLocks(nextLocks);
            // Lock immediately (remove from unlocked session set)
            setUnlockedFolderPaths((prev) => {
              const next = new Set(prev);
              next.delete(record.folderPath);
              return next;
            });
            await writeDiskFolderLockMarker(rootHandle, record);
            addToast({
              type: 'success',
              title: 'Pasta protegida com senha',
              description: `A senha será solicitada ao abrir "${folderLockModal.folderName}".`,
            });
          }}
          onUnlock={async (password) => {
            const rec = folderLocksRef.current[folderLockModal.folderPath];
            if (!rec) return true;
            const valid = await verifyFolderPassword(password, rec);
            if (!valid) return false;
            const nextUnlocked = new Set(unlockedFolderPathsRef.current);
            nextUnlocked.add(folderLockModal.folderPath);
            unlockedFolderPathsRef.current = nextUnlocked;
            setUnlockedFolderPaths(nextUnlocked);
            addToast({
              type: 'success',
              title: 'Pasta desbloqueada',
              description: `"${folderLockModal.folderName}" liberada para esta sessão.`,
            });
            const cb = folderLockModal.onUnlocked;
            if (cb) {
              window.setTimeout(() => cb(), 20);
            }
            return true;
          }}
          onChangePassword={async (currentPassword, newPassword, hint) => {
            const rec = folderLocksRef.current[folderLockModal.folderPath];
            if (!rec) return false;
            const valid = await verifyFolderPassword(currentPassword, rec);
            if (!valid) return false;
            const updated = await createFolderLockRecord(
              folderLockModal.folderPath,
              newPassword,
              hint
            );
            persistFolderLocks({
              ...folderLocksRef.current,
              [updated.folderPath]: updated,
            });
            await writeDiskFolderLockMarker(rootHandle, updated);
            addToast({
              type: 'success',
              title: 'Senha da pasta atualizada',
              description: `A nova senha de "${folderLockModal.folderName}" foi salva com segurança.`,
            });
            return true;
          }}
          onRemovePassword={async (currentPassword) => {
            const rec = folderLocksRef.current[folderLockModal.folderPath];
            if (!rec) return true;
            const valid = await verifyFolderPassword(currentPassword, rec);
            if (!valid) return false;
            const nextLocks = { ...folderLocksRef.current };
            delete nextLocks[folderLockModal.folderPath];
            persistFolderLocks(nextLocks);
            setUnlockedFolderPaths((prev) => {
              const next = new Set(prev);
              next.delete(folderLockModal.folderPath);
              return next;
            });
            await removeDiskFolderLockMarker(
              rootHandle,
              folderLockModal.folderPath
            );
            addToast({
              type: 'info',
              title: 'Proteção removida',
              description: `"${folderLockModal.folderName}" não exige mais senha.`,
            });
            return true;
          }}
          onLockNow={() => handleRelockFolder(folderLockModal.folderPath)}
          onClose={() => setFolderLockModal(null)}
        />
      )}

      {/* Floating Undo Banner */}
      {undoOp && (
        <div
          className={`fixed ${
            isMusicDockVisible ? 'bottom-40 lg:bottom-20' : 'bottom-24 lg:bottom-6'
          } left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white border border-slate-700 shadow-2xl text-xs`}
        >
          <span className="max-w-xs truncate">{undoOp.label}</span>
          {undoStack.length > 1 && (
            <span className="px-1.5 py-0.5 rounded bg-slate-800 dark:bg-slate-700 text-[11px] font-mono text-slate-300">
              {undoStack.length} ações
            </span>
          )}
          <button
            type="button"
            disabled={undoBusy}
            onClick={() => void handleExecuteUndo()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>{undoBusy ? 'Desfazendo...' : 'Desfazer (Ctrl+Z)'}</span>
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

      {/* Persistent Root Audio Engine & Floating Picture-in-Picture Players */}
      {audioElement}
      <FloatingMediaPip
        musicState={musicState}
        musicControls={musicControls}
        videoPip={videoPip}
        canMutate={permissionMode === 'granted'}
        onMoveTrack={(entry) => setSingleMoveEntry(entry)}
        onDeleteTrack={handleDeleteEntryRequest}
        onDeleteVideoPipEntry={handleDeleteEntryRequest}
        autoPlayNextVideo={autoPlayNextVideo}
        onToggleAutoPlayNextVideo={handleToggleAutoPlayNextVideo}
        onChangeVideoPipEntry={(nextEntry, opts) => {
          setVideoPip((prev) =>
            prev
              ? {
                  ...prev,
                  entry: nextEntry,
                  initialTime: 0,
                  autoPlay: opts?.autoPlay ?? true,
                  overrideStreamUrl: undefined,
                  overrideStreamSessionId: undefined,
                }
              : null
          );
        }}
        onExpandVideoPip={({ entry, currentTime, isPlaying }) => {
          setVideoPip(null);
          void handleOpenEntry(entry, {
            autoPlay: isPlaying,
            seekTime: currentTime,
            inViewer: true,
          });
        }}
        onCloseVideoPip={() => setVideoPip(null)}
        onNotify={addToast}
      />

      {/* Persistent File Shelf Drawer (cross-folder staging tray) */}
      {rootName && !openEntry && (
        <FileShelfDrawer
          enabled={shelfEnabled}
          items={shelfEntries}
          currentFolderLabel={currentPath || rootName}
          canMutate={permissionMode === 'granted'}
          openSignal={shelfOpenSignal}
          bottomOffsetClass={isMusicDockVisible ? 'bottom-40 lg:bottom-20' : 'bottom-24 lg:bottom-12'}
          leftOffsetClass={
            sidebarCollapsed ? 'left-4 lg:left-[84px]' : 'left-4 lg:left-[272px]'
          }
          onAddPaths={handleAddPathsToShelf}
          onRemovePath={(p) =>
            setShelfPaths((prev) => prev.filter((item) => item !== p))
          }
          onClear={() => setShelfPaths([])}
          onMoveAllHere={() => {
            if (shelfEntries.length === 0) return;
            void handleMoveOrCopyEntries(shelfEntries, currentPath, 'move').then(
              () => setShelfPaths([])
            );
          }}
          onCopyAllHere={() => {
            if (shelfEntries.length === 0) return;
            void handleMoveOrCopyEntries(shelfEntries, currentPath, 'copy');
          }}
          onZipAll={() => void handleZipShelfEntries()}
          onBuildPdfDossier={() => {
            const compatible = shelfEntries.filter(isDossierCompatibleEntry);
            if (compatible.length === 0) {
              addToast({
                type: 'info',
                title: 'Nenhum item compatível com dossiê PDF',
                description:
                  'Adicione PDFs, imagens ou arquivos de texto/Markdown na Prateleira.',
              });
              return;
            }
            setPdfDossierEntries(compatible);
          }}
          onSanitizeAll={() => handleLaunchPrivacySanitizer(shelfEntries)}
        />
      )}

      {/* Floating Background Task Center */}
      {/* Notices and the operations panel share one column, so they never overlap. */}
      <div
        className={`fixed right-4 z-[60] flex flex-col items-stretch gap-2 w-[360px] max-w-[calc(100vw-2rem)] pointer-events-none ${
          isMusicDockVisible ? 'bottom-40 lg:bottom-24' : 'bottom-24 lg:bottom-12'
        }`}
      >
        <ToastContainer toasts={toasts} onDismiss={dismissToast} inline />
        <TaskCenter
          tasks={tasks}
          onCancelTask={handleCancelTask}
          onTogglePauseTask={handleTogglePauseTask}
          onPrioritizeTask={handlePrioritizeTask}
          onDismissTask={handleDismissTask}
          onClearFinished={handleClearFinishedTasks}
          onAutoArchiveFinished={handleClearFinishedTasks}
          verifyIntegrityEnabled={verifyTransfersIntegrity}
          onToggleVerifyIntegrity={handleToggleVerifyIntegrity}
          oneFileAtATime={oneFileAtATimeOn}
          onToggleOneFileAtATime={() => setOneFileAtATimeOn((on) => !on)}
          bottomOffsetClass="inline"
        />
      </div>

      {/* Global Optional Google Drive Upload Confirmation & Folder Picker Modal */}
      <GoogleDriveUploadModal
        onNotify={addToast}
        onStartBackgroundUpload={handleStartDriveBackgroundUpload}
      />

      {/* Global Pop-Up Warning Before 1h Google Drive Session Expires */}
      <GoogleDriveSessionExpiryModal />

      {/* Explicit Confirmation Modal Before Saving Edited Drive File Back to Google Drive */}
      {pendingDriveSave && (
        <div
          className="fixed inset-0 z-[85] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar gravação no Google Drive"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Cloud className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {pendingDriveSave.origin.exportedFromWorkspace
                    ? 'Salvar cópia editada no Google Drive?'
                    : 'Atualizar arquivo no Google Drive?'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {pendingDriveSave.origin.exportedFromWorkspace
                    ? `Como "${pendingDriveSave.origin.driveFile.name}" é um documento nativo do Google, será salva uma cópia editada "${pendingDriveSave.entry.name}" na mesma pasta sem alterar o original.`
                    : `As alterações feitas em "${pendingDriveSave.entry.name}" serão gravadas diretamente no seu Google Drive.`}
                </p>
              </div>
            </div>

            {!gdrive.accessToken && (
              <div className="mt-4 p-3 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/40 text-xs flex items-center justify-between gap-3">
                <span className="text-slate-700 dark:text-slate-200">
                  Sua sessão expirou. Reconecte para salvar.
                </span>
                <button
                  type="button"
                  disabled={gdrive.authBusy}
                  onClick={() => void gdrive.signIn()}
                  className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium shrink-0 disabled:opacity-50"
                >
                  {gdrive.authBusy ? 'Conectando...' : 'Reconectar'}
                </button>
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={driveSaveBusy}
                onClick={() => {
                  const res = pendingDriveSave.resolve;
                  setPendingDriveSave(null);
                  res(false);
                }}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={driveSaveBusy || !gdrive.accessToken}
                onClick={() => void handleConfirmPendingDriveSave()}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium disabled:opacity-40"
              >
                {driveSaveBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {pendingDriveSave.origin.exportedFromWorkspace
                    ? 'Salvar cópia no Drive'
                    : 'Confirmar gravação'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offline PWA Status Indicator */}
      <OfflineIndicator />
    </div>
  );
}
