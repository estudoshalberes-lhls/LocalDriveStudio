import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Archive,
  ArrowDown,
  ArrowDownAZ,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpAZ,
  AudioLines,
  BookmarkPlus,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Columns2,
  Columns3,
  AppWindow,
  Copy,
  CopyPlus,
  CornerLeftUp,
  Download,
  ExternalLink,
  Eye,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  FileStack,
  FileText,
  FileUp,
  Film,
  Folder,
  FolderInput,
  FolderOpen,
  FolderOutput,
  FolderPlus,
  FolderSync,
  FolderTree,
  FolderUp,
  FolderLock,
  GitCompareArrows,
  HardDrive,
  History,
  ImageDown,
  Info,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  LockOpen,
  Minimize2,
  Minus,
  Music2,
  PackagePlus,
  Pencil,
  PenTool,
  PictureInPicture2,
  PieChart,
  Pin,
  PinOff,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Replace,
  RotateCcw,
  ScanText,
  Scissors,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  TextCursorInput,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  X,
  Smartphone,
  MoreHorizontal,
  ArrowUpDown,
  Share2,
  PanelRight,
  ListEnd,
  ListPlus,
} from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  List as VirtualList,
  useListRef,
  type RowComponentProps,
} from 'react-window';
import type {
  AdvancedFilterState,
  ContentSearchHit,
  DateFilterRange,
  ExplorerTab,
  FileAnnotationMeta,
  FileTag,
  FilterCategory,
  GroupByMode,
  TagMatchMode,
  ListDensity,
  LocalEntry,
  NavLocation,
  NewFileType,
  PermissionMode,
  SavedSessionProfile,
  SearchMode,
  ServerCapabilities,
  SidebarSection,
  SizeFilterRange,
  SortDirection,
  SortField,
  TrashItemMeta,
  UiProfileMode,
  ViewMode,
  WorkspaceRecord,
} from '../types/files';
import {
  downloadBlobAsFile,
  readEntryFile,
  type FileTemplateKind,
} from '../services/fileSystem';
import type { DriveFile } from '../services/googleDriveApi';
import type {
  OsExternalChangeItem,
  OsWatcherMode,
} from '../services/osFileWatcher';
import {
  getAvailableConversionsForExt,
  isOptimizableExtension,
} from '../services/serverApi';
import {
  captureExternalDropPayload,
  type CapturedExternalDrop,
} from '../utils/externalDrop';
import {
  classifyFile,
  formatBytes,
  formatDate,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from '../utils/fileHelpers';
import { explorerStatusText } from '../utils/explorerStatus';
import { FileExplorerItem, type VideoProgressBadge } from './FileExplorerItem';
import { FileTypeIcon } from './FileTypeIcon';
import { ViewOptionsMenu } from './ViewOptionsMenu';
import { ExplorerStatusBar } from './ExplorerStatusBar';
import { MillerColumnsView } from './MillerColumnsView';
import { CopyModeBadge } from './CopyModeBadge';
import { ExplorerZoomHud, FolderColorMenuSection } from './FolderVisualControls';
import {
  computeZoomGridCols,
  makeLocalFolderColorKey,
  useExplorerZoom,
  useFolderColors,
  type ExplorerZoomLevel,
  type FolderColorId,
} from '../utils/folderVisuals';
import {
  calculateFoldersStatsBatch,
  calculateFolderStatsFromIndex,
  type FolderSizeInfo,
} from '../utils/folderSizeCalc';
import {
  collectVirtualZipFilesToExtract,
  isZipFileName,
  listVirtualZipEntries,
  openVirtualZipFromFile,
  parseZipVirtualEntryPath,
  type LoadedVirtualZip,
} from '../utils/zipVirtualFs';
import { isDossierCompatibleEntry } from '../utils/dossier';
import {
  analyzeFolderClutter,
  groupEntriesVisually,
} from '../services/folderOrganizer';

export interface FileExplorerProps {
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
  density: ListDensity;
  sortField: SortField;
  sortDirection: SortDirection;
  workspaces: WorkspaceRecord[];
  favorites: Set<string>;
  selectedPaths: Set<string>;
  focusedEntryPath: string | null;
  detailsOpen: boolean;
  /** Search + overflow controls rendered at the right end of the command bar (mockup). */
  commandBarExtra?: React.ReactNode;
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
  onOpenSideBySide?: (left: LocalEntry, right: LocalEntry) => void;
  onOpenEntrySideBySide?: (entry: LocalEntry) => void;
  /** Installed app only: open with the computer's program, or show in Explorer/Finder. */
  onOpenInSystem?: (entry: LocalEntry, mode: 'open' | 'reveal') => void;
  onBatchFavorite: () => void;
  onBatchDelete: () => void;
  onSendEntriesToGoogleDrive?: (entries: LocalEntry[]) => void;
  onToggleDetails: () => void;
  onFocusEntry: (entry: LocalEntry, openPanel?: boolean) => void;
  onNavigatePath: (path: string) => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  canGoUp?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onGoUp?: () => void;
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
  onImportExternalFiles: (
    files: File[],
    targetDirPath?: string
  ) => Promise<void>;
  onImportExternalDrop?: (
    payload: CapturedExternalDrop,
    targetDirPath?: string
  ) => Promise<void>;
  transferringPath: string | null;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeDensity: (density: ListDensity) => void;
  onChangeSortField: (field: SortField) => void;
  onToggleSortDirection: () => void;
  onColumnSort: (field: SortField) => void;
  onRefresh: () => void;
  onConnectFolder: () => void;
  onSelectWorkspace: (ws: WorkspaceRecord) => void;
  onFallbackFolder: () => void;
  onFallbackFiles: () => void;
  onReauthorize: () => void;
  onClearSearchAndFilter: () => void;
  // Workspace & item context menu actions
  clipboardInfo?: { count: number; mode: 'copy' | 'cut' } | null;
  onRequestNewFolder?: () => void;
  onRequestNewProject?: () => void;
  onRequestNewFile?: (type: NewFileType, template?: FileTemplateKind) => void;
  onRequestUploadFiles?: () => void;
  onRequestUploadFolder?: () => void;
  onDuplicateEntry?: (entry: LocalEntry) => void;
  onCopyOrCutEntry?: (entry: LocalEntry, mode: 'copy' | 'cut') => void;
  onPasteClipboard?: () => void;
  onMoveSingleEntry?: (entry: LocalEntry) => void;
  onZipEntry?: (entry: LocalEntry) => void;
  onOpenStorageAnalyzer?: () => void;
  // Marquee drag selection & Local Trash actions
  onMarqueeSelectPaths?: (paths: string[], additive: boolean) => void;
  trashItems?: TrashItemMeta[];
  onRestoreTrashItem?: (item: TrashItemMeta) => void;
  onPermanentDeleteTrashItem?: (item: TrashItemMeta) => void;
  onEmptyTrash?: () => void;
  onCleanOldTrash?: (days: number) => void;
  onPreviewTrashItem?: (item: TrashItemMeta) => void;
  // Tabs & Split View
  tabs?: ExplorerTab[];
  activeTabId?: string;
  onSelectTab?: (tabId: string) => void;
  onAddTab?: (initialPath?: string) => void;
  onOpenFolderInNewTab?: () => void;
  onOpenWorkspaceInNewTab?: (workspace: WorkspaceRecord) => void;
  onCloseTab?: (tabId: string) => void;
  onCloseOtherTabs?: (tabId: string) => void;
  onCloseTabsToRight?: (tabId: string) => void;
  onReopenClosedTab?: () => void;
  closedTabsCount?: number;
  onPrefetchFolder?: (entry: LocalEntry) => void;
  onTogglePinTab?: (tabId: string) => void;
  onReorderTabs?: (
    draggedTabId: string,
    targetTabId: string,
    position: 'before' | 'after'
  ) => void;
  onPinFolderToTab?: (folderPath: string) => void;
  onTogglePinCurrentFolderTab?: () => void;
  isCurrentFolderPinnedAsTab?: boolean;
  pinnedTabPaths?: Set<string>;
  onDropEntriesOnTab?: (
    entries: LocalEntry[],
    targetTab: ExplorerTab,
    operation: 'move' | 'copy'
  ) => Promise<void>;
  sessionProfiles?: SavedSessionProfile[];
  onSaveSessionProfile?: (name: string) => void;
  onLoadSessionProfile?: (profile: SavedSessionProfile) => void;
  onDeleteSessionProfile?: (profileId: string) => void;
  // Real OS Sync (Bloco 2)
  osLiveSyncEnabled?: boolean;
  osWatcherMode?: OsWatcherMode;
  osNotifyExternal?: boolean;
  osRecentExternalChanges?: OsExternalChangeItem[];
  onToggleOsLiveSync?: () => void;
  onToggleOsNotifyExternal?: () => void;
  onTriggerOsSyncNow?: () => void;
  onClearOsExternalChanges?: () => void;
  splitViewOpen?: boolean;
  splitPaneSource?: 'local' | 'google-drive';
  onToggleSplitView?: () => void;
  onOpenSplitWithGoogleDrive?: () => void;
  onDropDriveFilesFromPane?: (
    files: DriveFile[],
    targetDirPath: string
  ) => void;
  // History dropdown & Editable Path Bar
  navHistory?: NavLocation[];
  navHistoryIdx?: number;
  onJumpToHistory?: (idx: number) => void;
  availableDirectoryPaths?: string[];
  // Advanced Filters & Smart Folders
  advancedFilters?: AdvancedFilterState;
  onChangeAdvancedFilters?: (next: AdvancedFilterState) => void;
  onSaveSmartFolder?: (name: string) => void;
  // Server conversion / optimization & batch PDF/Image tools
  serverCaps?: ServerCapabilities | null;
  canMergePdfs?: boolean;
  canBatchImagesToPdf?: boolean;
  canBatchProcessImages?: boolean;
  canBatchProcessVideos?: boolean;
  onBatchMergePdfs?: () => void;
  onBatchImagesToPdf?: () => void;
  onOpenBatchImageModal?: () => void;
  onOpenBatchVideoModal?: () => void;
  onSwitchToContentSearch?: () => void;
  onQuickLookEntry?: (entry: LocalEntry) => void;
  onConvertEntry?: (entry: LocalEntry, targetExt: string) => void;
  onOptimizeEntry?: (entry: LocalEntry) => void;
  onExtractZipEntry?: (entry: LocalEntry) => void;
  onOpenEntryHistory?: (entry: LocalEntry) => void;
  onPlayAudioBackground?: (entry: LocalEntry, mode: 'dock' | 'pip') => void;
  /** Adds audio files to the music queue (right after the current song or at the end). */
  onEnqueueAudio?: (entries: LocalEntry[], position: 'next' | 'end') => void;
  /** Watch progress per video path (for the bar on thumbnails). */
  videoProgressByPath?: Map<string, VideoProgressBadge>;
  onPlayVideoPip?: (entry: LocalEntry) => void;
  workspaceKey?: string;
  onOpenFolderOrganizer?: () => void;
  onOpenBatchMacro?: () => void;
  onOpenIntegrityChecker?: (targetEntries?: LocalEntry[]) => void;
  onOpenFolderSync?: () => void;
  onOpenBatchFindReplace?: () => void;
  onOpenPdfDossier?: (targetEntries?: LocalEntry[]) => void;
  onConvertVideoToMp3?: (entry: LocalEntry) => void;
  onOpenOcr?: (entry?: LocalEntry) => void;
  onOpenWhiteboard?: () => void;
  onOpenCalendarTimeline?: () => void;
  onOpenSpatialBoard?: () => void;
  onSendToDevice?: () => void;
  onOpenToolsHub?: () => void;
  onOpenDiskTreemap?: () => void;
  pinnedFolderPaths?: Set<string>;
  onTogglePinFolder?: (entry: LocalEntry) => void;
  quickAccessFolderPaths?: Set<string>;
  onToggleQuickAccessFolder?: (entry: LocalEntry) => void;
  lockedFolderPaths?: Set<string>;
  unlockedFolderPaths?: Set<string>;
  activeProtectedFolderPath?: string | null;
  onManageFolderLock?: (entry: LocalEntry) => void;
  onRelockFolder?: (folderPath: string) => void;
  onBatchCutSelected?: () => void;
  onMoveAllCurrentEntries?: () => void;
  onSelectFilesOnly?: () => void;
  onAddEntriesToShelf?: (entries: LocalEntry[]) => void;
  onOpenPhotoGallery?: (initialPath?: string) => void;
  onOpenPrivacySanitizer?: (targetEntries?: LocalEntry[]) => void;
  uiProfile?: UiProfileMode;
  indexedEntries?: LocalEntry[];
  canUndo?: boolean;
  undoLabel?: string;
  onUndo?: () => void;
  canRedo?: boolean;
  redoLabel?: string;
  onRedo?: () => void;
  typeAheadQuery?: string;
  onExtractVirtualZipFiles?: (
    files: Array<{ relativeName: string; blob: Blob }>,
    sourceZipName: string
  ) => Promise<void>;
}

const FILTER_TITLES: Record<FilterCategory, string> = {
  all: 'Todos os arquivos',
  document: 'Documentos Word',
  spreadsheet: 'Planilhas',
  pdf: 'Documentos PDF',
  text: 'Texto e Código',
  media: 'Imagens e Mídia',
};

const GRID_COLS_CLASS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
  6: 'grid-cols-6',
  7: 'grid-cols-7',
};

function getDirectListRowHeightPx(
  zoomLevel: ExplorerZoomLevel,
  density: ListDensity,
  hasHit: boolean,
  hasSubPath: boolean
): number {
  const extra = hasHit ? 20 : hasSubPath ? 10 : 0;
  const baseByZoom: Record<ExplorerZoomLevel, number> = {
    1: 36,
    2: 42,
    3: density === 'compact' ? 42 : 50,
    4: 58,
    5: 66,
  };
  return baseByZoom[zoomLevel] + extra;
}

function getDirectGridFolderHeightClass(
  zoomLevel: ExplorerZoomLevel,
  density: ListDensity
): string {
  switch (zoomLevel) {
    case 1:
      return 'h-[46px]';
    case 2:
      return 'h-[62px]';
    case 3:
      return density === 'compact' ? 'h-[68px]' : 'h-[78px]';
    case 4:
      return 'h-[148px]';
    case 5:
      return 'h-[188px]';
  }
}

interface SharedVirtualRowData {
  workspaceKey?: string;
  videoProgressByPath?: Map<string, VideoProgressBadge>;
  density: ListDensity;
  zoomLevel: ExplorerZoomLevel;
  folderColors: Record<string, FolderColorId>;
  folderSizeMap: Map<string, FolderSizeInfo>;
  maxSiblingFolderBytes: number;
  favorites: Set<string>;
  selectedPaths: Set<string>;
  focusedEntryPath: string | null;
  detailsOpen: boolean;
  annotationsMap: Record<string, FileAnnotationMeta>;
  tagById: Map<string, FileTag>;
  draggedPathSet: Set<string>;
  transferringPath: string | null;
  dropTargetPath: string | null;
  isCopyDrag: boolean;
  canMutate: boolean;
  isGlobalQuery: boolean;
  searchQuery: string;
  searchMode: SearchMode;
  contentHitMap: Map<string, ContentSearchHit>;
  openMenuPath: string | null;
  lockedFolderPaths?: Set<string>;
  unlockedFolderPaths?: Set<string>;
  onItemClick: (e: React.MouseEvent, entry: LocalEntry) => void;
  onContextMenu: (e: React.MouseEvent, entry: LocalEntry) => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onToggleSelect: (
    entry: LocalEntry,
    opts: { shiftKey: boolean; ctrlOrMeta: boolean }
  ) => void;
  onFocusEntry: (entry: LocalEntry, openPanel?: boolean) => void;
  onToggleFavorite: (entry: LocalEntry) => void;
  onOpenMenu: (entry: LocalEntry, buttonEl: HTMLButtonElement) => void;
  onDragStart: (e: React.DragEvent<HTMLElement>, entry: LocalEntry) => void;
  onDragEnd: () => void;
  onTargetDragOver: (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string,
    targetLabel: string
  ) => void;
  onTargetDragLeave: (
    e: React.DragEvent<HTMLElement>,
    targetDirPath: string
  ) => void;
  onTargetDrop: (e: React.DragEvent<HTMLElement>, targetDirPath: string) => void;
  onPrefetchFolder?: (entry: LocalEntry) => void;
}

type ListVirtualRow =
  | { type: 'section-header'; id: string; title: string; count: number; isSecond?: boolean }
  | { type: 'entry'; entry: LocalEntry; rowIndexInSection: number };

interface ListRowData extends SharedVirtualRowData {
  rows: ListVirtualRow[];
}

type GridVirtualRow =
  | { type: 'section-header'; id: string; title: string; count: number; isSecond?: boolean }
  | { type: 'folder-row'; id: string; items: LocalEntry[] }
  | { type: 'file-row'; id: string; items: LocalEntry[]; hasImage: boolean; hasHit: boolean };

interface GridRowData extends SharedVirtualRowData {
  rows: GridVirtualRow[];
  gridCols: number;
}

const ANIMATED_LIST_THRESHOLD = 0;
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const EASE_IN_EXIT: [number, number, number, number] = [0.4, 0, 1, 1];

function VirtualizedListRow({
  ariaAttributes,
  index,
  style,
  workspaceKey,
  videoProgressByPath,
  rows,
  density,
  zoomLevel,
  folderColors,
  folderSizeMap,
  maxSiblingFolderBytes,
  favorites,
  selectedPaths,
  focusedEntryPath,
  annotationsMap,
  tagById,
  draggedPathSet,
  transferringPath,
  dropTargetPath,
  isCopyDrag,
  canMutate,
  isGlobalQuery,
  searchQuery,
  searchMode,
  contentHitMap,
  openMenuPath,
  lockedFolderPaths,
  unlockedFolderPaths,
  onItemClick,
  onContextMenu,
  onOpenEntry,
  onToggleSelect,
  onFocusEntry,
  onToggleFavorite,
  onOpenMenu,
  onDragStart,
  onDragEnd,
  onTargetDragOver,
  onTargetDragLeave,
  onTargetDrop,
  onPrefetchFolder,
}: RowComponentProps<ListRowData>) {
  const row = rows[index];
  if (!row) {
    // Trailing empty workspace canvas so right-click outside files always has room even in full folders
    return (
      <div
        {...ariaAttributes}
        style={style}
        className="w-full h-full"
        aria-hidden="true"
      />
    );
  }

  if (row.type === 'section-header') {
    return (
      <div
        {...ariaAttributes}
        style={style}
        className={`flex items-end px-3 pb-1.5 ${row.isSecond ? 'pt-3 border-t border-slate-200/70 dark:border-slate-800/80' : 'pt-1'}`}
      >
        <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
          {row.title} <span className="font-normal opacity-75">· {row.count}</span>
        </h2>
      </div>
    );
  }

  const entry = row.entry;
  const isDropTarget =
    entry.kind === 'directory' && dropTargetPath === entry.path;
  const contentHit =
    searchMode === 'content' ? contentHitMap.get(entry.path) : undefined;
  const folderColor =
    entry.kind === 'directory'
      ? folderColors[makeLocalFolderColorKey(workspaceKey, entry.path)] ?? null
      : null;

  return (
    <div {...ariaAttributes} style={style}>
      <div className="h-full w-full">
        <FileExplorerItem
          videoProgress={videoProgressByPath?.get(entry.path)}
          entry={entry}
          workspaceKey={workspaceKey}
          variant="list"
          density={density}
          zoomLevel={zoomLevel}
          folderColor={folderColor}
          folderSizeInfo={
            entry.kind === 'directory' ? folderSizeMap.get(entry.path) : undefined
          }
          maxSiblingFolderBytes={maxSiblingFolderBytes}
          isEvenRow={row.rowIndexInSection % 2 === 1}
          isFavorite={favorites.has(entry.path)}
          isSelected={selectedPaths.has(entry.path)}
          isFocused={focusedEntryPath === entry.path}
          isDragging={draggedPathSet.has(entry.path)}
          isTransferring={transferringPath === entry.path}
          isDropTarget={isDropTarget}
          isCopyDrag={isCopyDrag}
          canMutate={canMutate}
          isGlobalQuery={isGlobalQuery}
          isMenuOpen={openMenuPath === entry.path}
          folderLockState={
            entry.kind === 'directory' && lockedFolderPaths?.has(entry.path)
              ? unlockedFolderPaths?.has(entry.path)
                ? 'unlocked'
                : 'locked'
              : null
          }
          entryMeta={annotationsMap[entry.path]}
          tagById={tagById}
          contentHit={contentHit}
          searchQuery={searchQuery}
          onItemClick={onItemClick}
          onContextMenu={onContextMenu}
          onOpenEntry={onOpenEntry}
          onToggleSelect={onToggleSelect}
          onFocusEntry={onFocusEntry}
          onToggleFavorite={onToggleFavorite}
          onOpenMenu={onOpenMenu}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onTargetDragOver={onTargetDragOver}
          onTargetDragLeave={onTargetDragLeave}
          onTargetDrop={onTargetDrop}
          onPrefetchFolder={onPrefetchFolder}
        />
      </div>
    </div>
  );
}

function VirtualizedGridRow({
  ariaAttributes,
  index,
  style,
  workspaceKey,
  videoProgressByPath,
  rows,
  gridCols,
  density,
  zoomLevel,
  folderColors,
  folderSizeMap,
  maxSiblingFolderBytes,
  favorites,
  selectedPaths,
  focusedEntryPath,
  detailsOpen,
  annotationsMap,
  tagById,
  draggedPathSet,
  transferringPath,
  dropTargetPath,
  isCopyDrag,
  canMutate,
  isGlobalQuery,
  searchQuery,
  searchMode,
  contentHitMap,
  openMenuPath,
  lockedFolderPaths,
  unlockedFolderPaths,
  onItemClick,
  onContextMenu,
  onOpenEntry,
  onToggleSelect,
  onFocusEntry,
  onToggleFavorite,
  onOpenMenu,
  onDragStart,
  onDragEnd,
  onTargetDragOver,
  onTargetDragLeave,
  onTargetDrop,
  onPrefetchFolder,
}: RowComponentProps<GridRowData>) {
  const row = rows[index];
  if (!row) {
    // Trailing empty workspace canvas in grid view
    return (
      <div
        {...ariaAttributes}
        style={style}
        className="w-full h-full"
        aria-hidden="true"
      />
    );
  }

  const colsClass = GRID_COLS_CLASS[gridCols] ?? 'grid-cols-4';
  const compact = density === 'compact' || zoomLevel <= 2;

  if (row.type === 'section-header') {
    return (
      <div
        {...ariaAttributes}
        style={style}
        className={`flex items-end pb-1.5 ${row.isSecond ? 'pt-3.5' : 'pt-1'}`}
      >
        <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
          {row.title} <span className="font-normal opacity-75">· {row.count}</span>
        </h2>
      </div>
    );
  }

  if (row.type === 'folder-row') {
    return (
      <div
        {...ariaAttributes}
        style={style}
        className={compact ? 'pb-2.5' : 'pb-3'}
      >
        <div
          className={`grid ${colsClass} ${compact ? 'gap-2.5' : 'gap-3'} h-full`}
        >
          {row.items.map((folder) => (
            <div key={folder.path} className="h-full">
              <FileExplorerItem
                entry={folder}
                workspaceKey={workspaceKey}
                variant="grid-folder"
                density={density}
                zoomLevel={zoomLevel}
                folderColor={
                  folderColors[makeLocalFolderColorKey(workspaceKey, folder.path)] ??
                  null
                }
                folderSizeInfo={folderSizeMap.get(folder.path)}
                maxSiblingFolderBytes={maxSiblingFolderBytes}
                isFavorite={false}
                isSelected={selectedPaths.has(folder.path)}
                isFocused={detailsOpen && focusedEntryPath === folder.path}
                isDragging={draggedPathSet.has(folder.path)}
                isTransferring={transferringPath === folder.path}
                isDropTarget={dropTargetPath === folder.path}
                isCopyDrag={isCopyDrag}
                canMutate={canMutate}
                isGlobalQuery={isGlobalQuery}
                isMenuOpen={openMenuPath === folder.path}
                folderLockState={
                  lockedFolderPaths?.has(folder.path)
                    ? unlockedFolderPaths?.has(folder.path)
                      ? 'unlocked'
                      : 'locked'
                    : null
                }
                entryMeta={annotationsMap[folder.path]}
                tagById={tagById}
                onItemClick={onItemClick}
                onContextMenu={onContextMenu}
                onOpenEntry={onOpenEntry}
                onToggleSelect={onToggleSelect}
                onFocusEntry={onFocusEntry}
                onToggleFavorite={onToggleFavorite}
                onOpenMenu={onOpenMenu}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                onTargetDragOver={onTargetDragOver}
                onTargetDragLeave={onTargetDragLeave}
                onTargetDrop={onTargetDrop}
                onPrefetchFolder={onPrefetchFolder}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // row.type === 'file-row'
  return (
    <div
      {...ariaAttributes}
      style={style}
      className={compact ? 'pb-2.5' : 'pb-3.5'}
    >
      <div
        className={`grid ${colsClass} ${compact ? 'gap-2.5' : 'gap-3.5'} h-full`}
      >
        {row.items.map((file) => {
          const contentHit =
            searchMode === 'content' ? contentHitMap.get(file.path) : undefined;
          return (
            <div key={file.path} className="h-full">
              <FileExplorerItem
                videoProgress={videoProgressByPath?.get(file.path)}
                entry={file}
                workspaceKey={workspaceKey}
                variant="grid-file"
                density={density}
                zoomLevel={zoomLevel}
                isFavorite={favorites.has(file.path)}
                isSelected={selectedPaths.has(file.path)}
                isFocused={focusedEntryPath === file.path}
                isDragging={draggedPathSet.has(file.path)}
                isTransferring={transferringPath === file.path}
                isDropTarget={false}
                isCopyDrag={isCopyDrag}
                canMutate={canMutate}
                isGlobalQuery={isGlobalQuery}
                isMenuOpen={openMenuPath === file.path}
                entryMeta={annotationsMap[file.path]}
                tagById={tagById}
                contentHit={contentHit}
                searchQuery={searchQuery}
                onItemClick={onItemClick}
                onContextMenu={onContextMenu}
                onOpenEntry={onOpenEntry}
                onToggleSelect={onToggleSelect}
                onFocusEntry={onFocusEntry}
                onToggleFavorite={onToggleFavorite}
                onOpenMenu={onOpenMenu}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                onTargetDragOver={onTargetDragOver}
                onTargetDragLeave={onTargetDragLeave}
                onTargetDrop={onTargetDrop}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface FloatingMenuState {
  kind: 'item';
  entry: LocalEntry;
  top: number;
  left: number;
  openSubmenu?: 'convert' | null;
}

interface WorkspaceMenuState {
  kind: 'workspace';
  top: number;
  left: number;
  openSubmenu: null | 'word' | 'excel' | 'text' | 'sort';
}

type ContextMenuState = FloatingMenuState | WorkspaceMenuState;

export const FileExplorer = memo(function FileExplorer({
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
  density,
  sortField,
  sortDirection,
  workspaces,
  favorites,
  selectedPaths,
  focusedEntryPath,
  detailsOpen,
  commandBarExtra,
  exportingZip,
  canCompareSelected,
  onToggleSelectEntry,
  onToggleSelectAll,
  onClearSelection,
  onBatchDownloadZip,
  onBatchMoveCopy,
  onBatchRename,
  onCompareSelected,
  onOpenSideBySide,
  onOpenEntrySideBySide,
  onOpenInSystem,
  onBatchFavorite,
  onBatchDelete,
  onSendEntriesToGoogleDrive,
  onToggleDetails,
  onFocusEntry,
  onNavigatePath,
  canGoBack = false,
  canGoForward = false,
  canGoUp = false,
  onGoBack,
  onGoForward,
  onGoUp,
  onOpenEntry,
  onToggleFavorite,
  onRenameEntry,
  onDeleteEntry,
  onDownloadEntry,
  onEncryptOrDecryptEntry,
  onMoveOrCopyEntries,
  onImportExternalFiles,
  onImportExternalDrop,
  transferringPath,
  onChangeViewMode,
  onChangeDensity,
  onChangeSortField,
  onToggleSortDirection,
  onColumnSort,
  onRefresh,
  onConnectFolder,
  onSelectWorkspace,
  onFallbackFolder,
  onFallbackFiles,
  onReauthorize,
  onClearSearchAndFilter,
  clipboardInfo,
  onRequestNewFolder,
  onRequestNewProject,
  onRequestNewFile,
  onRequestUploadFiles,
  onRequestUploadFolder,
  onDuplicateEntry,
  onCopyOrCutEntry,
  onPasteClipboard,
  onMoveSingleEntry,
  onZipEntry,
  onOpenStorageAnalyzer,
  onMarqueeSelectPaths,
  trashItems = [],
  onRestoreTrashItem,
  onPermanentDeleteTrashItem,
  onEmptyTrash,
  onCleanOldTrash,
  onPreviewTrashItem,
  tabs = [],
  activeTabId,
  onSelectTab,
  onAddTab,
  onOpenFolderInNewTab,
  onOpenWorkspaceInNewTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onReopenClosedTab,
  closedTabsCount = 0,
  onPrefetchFolder,
  onTogglePinTab,
  onReorderTabs,
  onPinFolderToTab,
  onTogglePinCurrentFolderTab,
  isCurrentFolderPinnedAsTab = false,
  pinnedTabPaths,
  onDropEntriesOnTab,
  sessionProfiles = [],
  onSaveSessionProfile,
  onLoadSessionProfile,
  onDeleteSessionProfile,
  osLiveSyncEnabled = true,
  osWatcherMode = 'poll-focus',
  osNotifyExternal = true,
  osRecentExternalChanges = [],
  onToggleOsLiveSync,
  onToggleOsNotifyExternal,
  onTriggerOsSyncNow,
  onClearOsExternalChanges,
  splitViewOpen = false,
  splitPaneSource = 'local',
  onToggleSplitView,
  onOpenSplitWithGoogleDrive,
  onDropDriveFilesFromPane,
  navHistory = [],
  navHistoryIdx = 0,
  onJumpToHistory,
  availableDirectoryPaths = [],
  advancedFilters,
  onChangeAdvancedFilters,
  onSaveSmartFolder,
  serverCaps = null,
  canMergePdfs = false,
  canBatchImagesToPdf = false,
  canBatchProcessImages = false,
  canBatchProcessVideos = false,
  onBatchMergePdfs,
  onBatchImagesToPdf,
  onOpenBatchImageModal,
  onOpenBatchVideoModal,
  onSwitchToContentSearch,
  onQuickLookEntry,
  onConvertEntry,
  onOptimizeEntry,
  onExtractZipEntry,
  onOpenEntryHistory,
  onPlayAudioBackground,
  onEnqueueAudio,
  videoProgressByPath,
  onPlayVideoPip,
  workspaceKey,
  onOpenFolderOrganizer,
  onOpenBatchMacro,
  onOpenIntegrityChecker,
  onOpenFolderSync,
  onOpenBatchFindReplace,
  onOpenPdfDossier,
  onConvertVideoToMp3,
  onOpenOcr,
  onOpenWhiteboard,
  onOpenCalendarTimeline,
  onOpenSpatialBoard,
  onSendToDevice,
  onOpenToolsHub,
  onOpenDiskTreemap,
  pinnedFolderPaths,
  onTogglePinFolder,
  quickAccessFolderPaths,
  onToggleQuickAccessFolder,
  lockedFolderPaths,
  unlockedFolderPaths,
  activeProtectedFolderPath = null,
  onManageFolderLock,
  onRelockFolder,
  onBatchCutSelected,
  onMoveAllCurrentEntries,
  onSelectFilesOnly,
  onAddEntriesToShelf,
  onOpenPhotoGallery,
  onOpenPrivacySanitizer,
  uiProfile = 'studio',
  indexedEntries = [],
  canUndo = false,
  undoLabel,
  onUndo,
  canRedo = false,
  redoLabel,
  onRedo,
  typeAheadQuery = '',
  onExtractVirtualZipFiles,
}: FileExplorerProps) {
  const [floatingMenu, setFloatingMenu] = useState<ContextMenuState | null>(
    null
  );
  const [historyMenuOpen, setHistoryMenuOpen] = useState(false);
  const historyDropdownRef = useRef<HTMLDivElement>(null);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const toolsDropdownRef = useRef<HTMLDivElement>(null);
  const [sessionsMenuOpen, setSessionsMenuOpen] = useState(false);
  const [sessionProfileName, setSessionProfileName] = useState('');
  const sessionsDropdownRef = useRef<HTMLDivElement>(null);
  const [osSyncMenuOpen, setOsSyncMenuOpen] = useState(false);
  const osSyncDropdownRef = useRef<HTMLDivElement>(null);
  const [dropTargetTabId, setDropTargetTabId] = useState<string | null>(null);
  const [dropTabIsCopy, setDropTabIsCopy] = useState(false);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const draggingTabIdRef = useRef<string | null>(null);
  const [tabReorderTarget, setTabReorderTarget] = useState<{
    tabId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [tabCtxMenu, setTabCtxMenu] = useState<{
    tab: ExplorerTab;
    x: number;
    y: number;
  } | null>(null);
  const [pinnedToolIds, setPinnedToolIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('localdrive_pinned_tools');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });
  const togglePinTool = useCallback((id: string) => {
    setPinnedToolIds((prev) => {
      const next = prev.includes(id)
        ? prev.filter((item) => item !== id)
        : [...prev, id];
      try {
        localStorage.setItem('localdrive_pinned_tools', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState('');
  const pathInputRef = useRef<HTMLInputElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [tagFilterQuery, setTagFilterQuery] = useState('');
  const [savingSmartFolder, setSavingSmartFolder] = useState(false);
  const [smartFolderName, setSmartFolderName] = useState('');

  // Visual Group By & Clutter Suggestion state
  const [groupBy, setGroupBy] = useState<GroupByMode>(() => {
    try {
      const saved = localStorage.getItem('localdrive_explorer_group_by_v1');
      if (
        saved === 'type' ||
        saved === 'date' ||
        saved === 'size' ||
        saved === 'extension' ||
        saved === 'tag'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'none';
  });
  const [collapsedVisualGroups, setCollapsedVisualGroups] = useState<
    Set<string>
  >(() => new Set());
  const [dismissedClutterPaths, setDismissedClutterPaths] = useState<
    Set<string>
  >(() => new Set());

  const handleChangeGroupBy = useCallback((next: GroupByMode) => {
    setGroupBy(next);
    setCollapsedVisualGroups(new Set());
    try {
      localStorage.setItem('localdrive_explorer_group_by_v1', next);
    } catch {
      // ignore
    }
  }, []);

  const toggleVisualGroupCollapsed = useCallback((key: string) => {
    setCollapsedVisualGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const visualGroups = useMemo(
    () =>
      groupBy === 'none'
        ? []
        : groupEntriesVisually(entries, groupBy, tags, annotationsMap),
    [annotationsMap, entries, groupBy, tags]
  );

  const folderClutter = useMemo(() => analyzeFolderClutter(entries), [entries]);

  const [draggedEntries, setDraggedEntries] = useState<LocalEntry[]>([]);
  const [dropTarget, setDropTarget] = useState<{
    path: string;
    label: string;
  } | null>(null);
  const [isCopyDrag, setIsCopyDrag] = useState(false);
  const [externalDragOver, setExternalDragOver] = useState(false);
  const externalDragDepthRef = useRef(0);

  const activeAdvancedFilterCount = useMemo(() => {
    if (!advancedFilters) return 0;
    let count = 0;
    if (advancedFilters.sizeRange !== 'any') count += 1;
    if (advancedFilters.dateRange !== 'any') count += 1;
    if (advancedFilters.extension.trim()) count += 1;
    if (advancedFilters.tagIds.length > 0) count += advancedFilters.tagIds.length;
    return count;
  }, [advancedFilters]);

  const hasAdvancedFilters = activeAdvancedFilterCount > 0;

  useEffect(() => {
    if (!historyMenuOpen && !toolsMenuOpen && !sessionsMenuOpen && !osSyncMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        historyMenuOpen &&
        historyDropdownRef.current &&
        !historyDropdownRef.current.contains(e.target as Node)
      ) {
        setHistoryMenuOpen(false);
      }
      if (
        toolsMenuOpen &&
        toolsDropdownRef.current &&
        !toolsDropdownRef.current.contains(e.target as Node)
      ) {
        setToolsMenuOpen(false);
      }
      if (
        sessionsMenuOpen &&
        sessionsDropdownRef.current &&
        !sessionsDropdownRef.current.contains(e.target as Node)
      ) {
        setSessionsMenuOpen(false);
      }
      if (
        osSyncMenuOpen &&
        osSyncDropdownRef.current &&
        !osSyncDropdownRef.current.contains(e.target as Node)
      ) {
        setOsSyncMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHistoryMenuOpen(false);
        setToolsMenuOpen(false);
        setSessionsMenuOpen(false);
        setOsSyncMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [historyMenuOpen, osSyncMenuOpen, sessionsMenuOpen, toolsMenuOpen]);

  useEffect(() => {
    if (!tabCtxMenu) return;
    const close = () => setTabCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabCtxMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabCtxMenu]);
  void availableDirectoryPaths;

  useEffect(() => {
    const handleCtrlL = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (!rootName) return;
        e.preventDefault();
        setPathDraft(currentPath);
        setEditingPath(true);
        window.setTimeout(() => {
          pathInputRef.current?.focus();
          pathInputRef.current?.select();
        }, 10);
      }
    };
    window.addEventListener('keydown', handleCtrlL);
    return () => window.removeEventListener('keydown', handleCtrlL);
  }, [currentPath, rootName]);

  const formatHistoryLabel = useCallback(
    (loc: NavLocation) => {
      if (loc.section === 'recent') return 'Recentes';
      if (loc.section === 'favorites') return 'Favoritos';
      if (loc.section === 'trash') return 'Lixeira local';
      if (loc.tagId) {
        const t = tags.find((x) => x.id === loc.tagId);
        return t ? `Etiqueta: ${t.name}` : 'Etiqueta';
      }
      if (loc.filter !== 'all') return FILTER_TITLES[loc.filter];
      if (!loc.path) return rootName || 'Raiz';
      const parts = loc.path.split('/').filter(Boolean);
      return parts[parts.length - 1] || loc.path;
    },
    [rootName, tags]
  );

  const [pathSuggestionIdx, setPathSuggestionIdx] = useState(0);

  const pathSuggestions = useMemo(() => {
    if (!editingPath) return [];
    const raw = pathDraft.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    const lower = raw.toLowerCase();
    const candidates = availableDirectoryPaths.filter((p) => p.length > 0);
    if (!lower) {
      return candidates.slice(0, 8);
    }
    const prefixMatches: string[] = [];
    const containsMatches: string[] = [];
    for (const p of candidates) {
      const pl = p.toLowerCase();
      if (pl.startsWith(lower)) {
        prefixMatches.push(p);
      } else if (pl.includes(lower)) {
        containsMatches.push(p);
      }
      if (prefixMatches.length + containsMatches.length >= 16) break;
    }
    return [...prefixMatches, ...containsMatches].slice(0, 8);
  }, [availableDirectoryPaths, editingPath, pathDraft]);

  useEffect(() => {
    setPathSuggestionIdx(0);
  }, [pathDraft, editingPath]);

  const commitPathEdit = useCallback(
    (overridePath?: string) => {
      const cleaned = (overridePath ?? pathDraft)
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '');
      setEditingPath(false);
      if (cleaned !== currentPath) {
        onNavigatePath(cleaned);
      }
    },
    [currentPath, onNavigatePath, pathDraft]
  );

  // Marquee / Rubber-band drag selection state
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [marqueeActive, setMarqueeActive] = useState(false);
  const marqueeStartRef = useRef<{
    /** Viewport coords of the press (used for the 5px drag threshold). */
    x: number;
    y: number;
    /** Same point in the scroller's content coordinates (survives scrolling). */
    contentX: number;
    contentY: number;
    scroller: HTMLElement;
    additive: boolean;
    /** Selection before the drag; ctrl/shift-drag adds to it without making it sticky. */
    base: string[];
    /** Content-space rects of every item seen during this drag (the list is virtualized). */
    seen: Map<string, { left: number; top: number; right: number; bottom: number }>;
  } | null>(null);
  const marqueeBoxRef = useRef<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  const listRef = useListRef(null);
  const gridRef = useListRef(null);
  const animatedScrollRef = useRef<HTMLDivElement>(null);
  const viewportContainerRef = useRef<HTMLDivElement>(null);
  const floatingMenuRef = useRef<HTMLDivElement>(null);
  const [gridCols, setGridCols] = useState<number>(4);
  const viewportWidthRef = useRef<number>(960);
  const {
    zoomLevel,
    setZoomLevel,
    hudVisible: zoomHudVisible,
  } = useExplorerZoom(viewportContainerRef, permissionMode !== 'disconnected');
  const { folderColors, setFolderColor } = useFolderColors();

  const useAnimatedDirectList = entries.length <= ANIMATED_LIST_THRESHOLD;
  const dirSlideKey = `${activeSection}:${currentPath}:${activeFilter}:${activeTag?.id ?? ''}`;
  const navMotionKey = `${dirSlideKey}:${viewMode}`;

  // Keep latest values in refs for stable drag/click callbacks
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const selectedPathsRef = useRef(selectedPaths);
  selectedPathsRef.current = selectedPaths;
  const draggedEntriesRef = useRef(draggedEntries);
  draggedEntriesRef.current = draggedEntries;
  const canMutate = permissionMode === 'granted';
  const canMutateRef = useRef(canMutate);
  canMutateRef.current = canMutate;
  const transferringPathRef = useRef(transferringPath);
  transferringPathRef.current = transferringPath;
  const onMarqueeSelectPathsRef = useRef(onMarqueeSelectPaths);
  onMarqueeSelectPathsRef.current = onMarqueeSelectPaths;
  const onClearSelectionRef = useRef(onClearSelection);
  onClearSelectionRef.current = onClearSelection;

  // Observe viewport width to adapt virtualized grid columns with current zoom level
  useEffect(() => {
    const el = viewportContainerRef.current;
    if (!el) return;

    const updateCols = (width: number) => {
      if (width <= 0) return;
      viewportWidthRef.current = width;
      const next = computeZoomGridCols(width, zoomLevel);
      setGridCols((prev) => (prev === next ? prev : next));
    };

    updateCols(el.clientWidth);

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((obsEntries) => {
      const width = obsEntries[0]?.contentRect.width ?? el.clientWidth;
      updateCols(width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [permissionMode, zoomLevel]);

  // Close floating menu on outside pointerdown (fires BEFORE contextmenu so right-clicking elsewhere seamlessly repositions!), Escape, or window resize
  useEffect(() => {
    if (!floatingMenu) return;
    const close = () => setFloatingMenu(null);
    const onPointerDown = (e: PointerEvent) => {
      if (floatingMenuRef.current?.contains(e.target as Node)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [floatingMenu]);

  // Marquee drag-selection listeners. Works in content coordinates of the
  // scrolling element, so the box keeps its start point while scrolling (wheel
  // or auto-scroll near the edges), and remembers items that were virtualized
  // out of the DOM after being covered.
  useEffect(() => {
    if (!marqueeActive) return;

    let lastClientX = marqueeStartRef.current?.x ?? 0;
    let lastClientY = marqueeStartRef.current?.y ?? 0;
    let frame = 0;
    let autoScrollFrame = 0;
    let lastKey = '';

    const update = () => {
      frame = 0;
      const start = marqueeStartRef.current;
      if (!start) return;
      const scroller = start.scroller;
      const sRect = scroller.getBoundingClientRect();
      const clientX = Math.max(sRect.left, Math.min(sRect.right, lastClientX));
      const clientY = Math.max(sRect.top, Math.min(sRect.bottom, lastClientY));
      const curX = clientX - sRect.left + scroller.scrollLeft;
      const curY = clientY - sRect.top + scroller.scrollTop;
      const box = {
        left: Math.min(start.contentX, curX),
        top: Math.min(start.contentY, curY),
        right: Math.max(start.contentX, curX),
        bottom: Math.max(start.contentY, curY),
      };

      // Visible part of the box, in viewport coordinates, for the overlay.
      const vTop = Math.max(sRect.top, box.top - scroller.scrollTop + sRect.top);
      const vBottom = Math.min(sRect.bottom, box.bottom - scroller.scrollTop + sRect.top);
      const vLeft = box.left - scroller.scrollLeft + sRect.left;
      const vRight = box.right - scroller.scrollLeft + sRect.left;
      const shown = {
        left: vLeft,
        top: vTop,
        width: Math.max(0, vRight - vLeft),
        height: Math.max(0, vBottom - vTop),
      };
      marqueeBoxRef.current = shown;
      setMarqueeBox(shown);

      scroller.querySelectorAll<HTMLElement>('[data-entry-path]').forEach((node) => {
        const path = node.dataset.entryPath;
        if (!path) return;
        const r = node.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        start.seen.set(path, {
          left: r.left - sRect.left + scroller.scrollLeft,
          top: r.top - sRect.top + scroller.scrollTop,
          right: r.right - sRect.left + scroller.scrollLeft,
          bottom: r.bottom - sRect.top + scroller.scrollTop,
        });
      });

      const matched: string[] = [];
      start.seen.forEach((r, path) => {
        if (r.right >= box.left && r.left <= box.right && r.bottom >= box.top && r.top <= box.bottom) {
          matched.push(path);
        }
      });
      const result = start.additive ? Array.from(new Set([...start.base, ...matched])) : matched;
      const key = result.join('\n');
      if (key !== lastKey) {
        lastKey = key;
        onMarqueeSelectPathsRef.current?.(result, false);
      }
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    // Scroll the list while the pointer is held near its top/bottom edge.
    const autoScroll = () => {
      autoScrollFrame = 0;
      const start = marqueeStartRef.current;
      if (!start || !marqueeBoxRef.current) return;
      const sRect = start.scroller.getBoundingClientRect();
      const edge = 48;
      let dy = 0;
      if (lastClientY < sRect.top + edge) dy = -Math.ceil((sRect.top + edge - lastClientY) / 4);
      else if (lastClientY > sRect.bottom - edge) dy = Math.ceil((lastClientY - (sRect.bottom - edge)) / 4);
      if (dy !== 0) {
        const before = start.scroller.scrollTop;
        start.scroller.scrollTop = before + Math.max(-40, Math.min(40, dy));
        if (start.scroller.scrollTop !== before) schedule();
        autoScrollFrame = requestAnimationFrame(autoScroll);
      }
    };

    const finish = (ev?: MouseEvent) => {
      // Apply the last pointer position before ending (a frame may be pending).
      if (frame && ev) {
        cancelAnimationFrame(frame);
        lastClientX = ev.clientX;
        lastClientY = ev.clientY;
        update();
      }
      const start = marqueeStartRef.current;
      if (marqueeBoxRef.current) {
        // The click that follows a box selection must not re-select the row
        // under the pointer (it would replace the whole selection).
        const swallow = (ce: MouseEvent) => {
          ce.stopPropagation();
          ce.preventDefault();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      }
      if (
        ev &&
        start &&
        !marqueeBoxRef.current &&
        !start.additive &&
        !ev.ctrlKey &&
        !ev.metaKey &&
        !ev.shiftKey
      ) {
        onClearSelectionRef.current();
      }
      marqueeStartRef.current = null;
      marqueeBoxRef.current = null;
      setMarqueeBox(null);
      setMarqueeActive(false);
    };

    const handleMouseMove = (ev: MouseEvent) => {
      const start = marqueeStartRef.current;
      if (!start) return;
      // Button released outside the window: no mouseup reached us.
      if ((ev.buttons & 1) === 0) {
        finish();
        return;
      }
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      const dx = Math.abs(ev.clientX - start.x);
      const dy = Math.abs(ev.clientY - start.y);
      if (dx <= 5 && dy <= 5 && !marqueeBoxRef.current) return;
      ev.preventDefault();
      schedule();
      if (!autoScrollFrame) autoScrollFrame = requestAnimationFrame(autoScroll);
    };

    const handleScroll = () => {
      if (marqueeBoxRef.current) schedule();
    };
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && marqueeStartRef.current) {
        onMarqueeSelectPathsRef.current?.(marqueeStartRef.current.base, false);
        finish();
      }
    };
    const handleMouseUp = (ev: MouseEvent) => finish(ev);
    const scroller = marqueeStartRef.current?.scroller;

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp as unknown as EventListener);
    window.addEventListener('keydown', handleKey);
    scroller?.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      if (autoScrollFrame) cancelAnimationFrame(autoScrollFrame);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleMouseUp as unknown as EventListener);
      window.removeEventListener('keydown', handleKey);
      scroller?.removeEventListener('scroll', handleScroll);
    };
  }, [marqueeActive]);

  // Clamp rendered floating menu cleanly inside viewport bounds after paint
  useEffect(() => {
    const el = floatingMenuRef.current;
    if (!floatingMenu || !el) return;
    const rect = el.getBoundingClientRect();
    let nextLeft = floatingMenu.left;
    let nextTop = floatingMenu.top;
    if (rect.right > window.innerWidth - 8) {
      nextLeft = Math.max(8, window.innerWidth - rect.width - 8);
    }
    if (rect.bottom > window.innerHeight - 8) {
      nextTop = Math.max(8, window.innerHeight - rect.height - 8);
    }
    if (nextLeft !== floatingMenu.left || nextTop !== floatingMenu.top) {
      setFloatingMenu((curr) =>
        curr ? { ...curr, left: nextLeft, top: nextTop } : null
      );
    }
  }, [floatingMenu]);

  const tagById = useMemo(() => {
    const map = new Map<string, FileTag>();
    for (const t of tags) map.set(t.id, t);
    return map;
  }, [tags]);

  const canImportDrop =
    permissionMode === 'granted' || permissionMode === 'fallback';

  const breadcrumbs = useMemo(
    () => (currentPath ? currentPath.split('/').filter(Boolean) : []),
    [currentPath]
  );

  // Inline .zip virtual archive browsing (browse ZIPs as native folders)
  const [activeZip, setActiveZip] = useState<{
    loaded: LoadedVirtualZip;
    innerPath: string;
  } | null>(null);
  const [zipLoadingPath, setZipLoadingPath] = useState<string | null>(null);
  const [zipExtracting, setZipExtracting] = useState(false);

  useEffect(() => {
    setActiveZip(null);
  }, [currentPath, activeSection, workspaceKey]);

  const handleBrowseZipEntry = useCallback(async (entry: LocalEntry) => {
    if (entry.kind !== 'file' || !isZipFileName(entry.name)) return;
    setZipLoadingPath(entry.path);
    try {
      const file = await readEntryFile(entry);
      const loaded = await openVirtualZipFromFile(file, entry.path, entry.name);
      setActiveZip({ loaded, innerPath: '' });
    } catch {
      // Fallback to default open handler if ZIP cannot be parsed
      onOpenEntry(entry);
    } finally {
      setZipLoadingPath(null);
    }
  }, [onOpenEntry]);

  const handleExtractActiveZip = useCallback(async () => {
    if (!activeZip || zipExtracting) return;
    setZipExtracting(true);
    try {
      const visibleZipEntries = listVirtualZipEntries(
        activeZip.loaded,
        activeZip.innerPath
      );
      const chosenEntries = visibleZipEntries.filter((e) =>
        selectedPaths.has(e.path)
      );
      const collectedItems: Array<{ relativeName: string; blob: Blob }> = [];
      if (chosenEntries.length > 0) {
        for (const chosen of chosenEntries) {
          const parsed = parseZipVirtualEntryPath(chosen.path);
          if (!parsed) continue;
          const items = collectVirtualZipFilesToExtract(
            activeZip.loaded,
            parsed.innerPath
          );
          for (const item of items) {
            const blob = await item.zipObject.async('blob');
            collectedItems.push({ relativeName: item.relativeName, blob });
          }
        }
      } else {
        const items = collectVirtualZipFilesToExtract(
          activeZip.loaded,
          activeZip.innerPath
        );
        for (const item of items) {
          const blob = await item.zipObject.async('blob');
          collectedItems.push({ relativeName: item.relativeName, blob });
        }
      }
      if (collectedItems.length === 0) return;
      if (onExtractVirtualZipFiles) {
        await onExtractVirtualZipFiles(collectedItems, activeZip.loaded.archiveName);
      } else {
        for (const item of collectedItems) {
          const leafName = item.relativeName.split('/').pop() || item.relativeName;
          downloadBlobAsFile(item.blob, leafName);
        }
      }
    } finally {
      setZipExtracting(false);
    }
  }, [activeZip, onExtractVirtualZipFiles, selectedPaths, zipExtracting]);

  const effectiveEntries = useMemo(
    () =>
      activeZip
        ? listVirtualZipEntries(activeZip.loaded, activeZip.innerPath)
        : entries,
    [activeZip, entries]
  );

  // On-demand asynchronous folder sizes (instant from index + live disk traversal)
  const indexedFolderSizeMap = useMemo(
    () =>
      indexedEntries.length > 0
        ? calculateFolderStatsFromIndex(indexedEntries)
        : new Map<string, FolderSizeInfo>(),
    [indexedEntries]
  );
  const [liveFolderSizeMap, setLiveFolderSizeMap] = useState<
    Map<string, FolderSizeInfo>
  >(() => new Map());
  const [folderSizesCalculating, setFolderSizesCalculating] = useState(false);
  const folderSizeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    folderSizeAbortRef.current?.abort();
    folderSizeAbortRef.current = null;
    setFolderSizesCalculating(false);
    setLiveFolderSizeMap(new Map());
  }, [workspaceKey]);

  useEffect(() => {
    return () => {
      folderSizeAbortRef.current?.abort();
    };
  }, []);

  const mergedFolderSizeMap = useMemo(() => {
    if (liveFolderSizeMap.size === 0) return indexedFolderSizeMap;
    const merged = new Map<string, FolderSizeInfo>(indexedFolderSizeMap);
    liveFolderSizeMap.forEach((info, key) => merged.set(key, info));
    return merged;
  }, [indexedFolderSizeMap, liveFolderSizeMap]);

  const handleCalculateFolderSizes = useCallback(async () => {
    if (activeZip) return;
    const targetFolders = entries.filter(
      (e) => e.kind === 'directory' && e.handle && e.handle.kind === 'directory'
    );
    if (targetFolders.length === 0) return;

    folderSizeAbortRef.current?.abort();
    const controller = new AbortController();
    folderSizeAbortRef.current = controller;
    setFolderSizesCalculating(true);
    try {
      await calculateFoldersStatsBatch(targetFolders, {
        signal: controller.signal,
        onFolderComputed: (path, info) => {
          setLiveFolderSizeMap((prev) => {
            const next = new Map(prev);
            next.set(path, info);
            return next;
          });
        },
      });
    } finally {
      if (folderSizeAbortRef.current === controller) {
        folderSizeAbortRef.current = null;
        setFolderSizesCalculating(false);
      }
    }
  }, [activeZip, entries]);

  const { folders, files, totalFileBytes, selectedBytes, maxSiblingFolderBytes } = useMemo(() => {
    const fDirs: LocalEntry[] = [];
    const fFiles: LocalEntry[] = [];
    let bytes = 0;
    let selBytes = 0;
    let maxFolderBytes = 0;
    for (const item of effectiveEntries) {
      if (item.kind === 'directory') {
        fDirs.push(item);
        const fInfo = mergedFolderSizeMap.get(item.path);
        if (fInfo && fInfo.bytes > maxFolderBytes) {
          maxFolderBytes = fInfo.bytes;
        }
      } else {
        fFiles.push(item);
        bytes += item.size;
        if (selectedPaths.has(item.path)) {
          selBytes += item.size;
        }
      }
    }
    if (sortField === 'size' && mergedFolderSizeMap.size > 0 && fDirs.length > 1) {
      const dirMult = sortDirection === 'asc' ? 1 : -1;
      fDirs.sort((a, b) => {
        const sa = mergedFolderSizeMap.get(a.path)?.bytes ?? -1;
        const sb = mergedFolderSizeMap.get(b.path)?.bytes ?? -1;
        if (sa !== sb) return (sa - sb) * dirMult;
        return a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' });
      });
    }
    return {
      folders: fDirs,
      files: fFiles,
      totalFileBytes: bytes,
      selectedBytes: selBytes,
      maxSiblingFolderBytes: maxFolderBytes,
    };
  }, [effectiveEntries, mergedFolderSizeMap, selectedPaths, sortDirection, sortField]);

  const isGlobalQuery = useMemo(
    () =>
      activeSection !== 'drive' ||
      activeFilter !== 'all' ||
      activeTag !== null ||
      hasAdvancedFilters ||
      searchQuery.trim().length > 0,
    [activeFilter, activeSection, activeTag, hasAdvancedFilters, searchQuery]
  );

  const allSelected = useMemo(
    () =>
      entries.length > 0 && entries.every((e) => selectedPaths.has(e.path)),
    [entries, selectedPaths]
  );

  const selectedDossierEntries = useMemo(
    () =>
      entries.filter(
        (e) => selectedPaths.has(e.path) && isDossierCompatibleEntry(e)
      ),
    [entries, selectedPaths]
  );

  const draggedPathSet = useMemo(
    () => new Set(draggedEntries.map((d) => d.path)),
    [draggedEntries]
  );

  // Build structured rows for List view (with Pastas / Arquivos section headers when both exist)
  const listRows = useMemo<ListVirtualRow[]>(() => {
    const showHeaders = folders.length > 0 && files.length > 0;
    const built: ListVirtualRow[] = [];
    if (folders.length > 0) {
      if (showHeaders) {
        built.push({
          type: 'section-header',
          id: 'list-hdr-folders',
          title: 'Pastas',
          count: folders.length,
        });
      }
      folders.forEach((entry, idx) => {
        built.push({ type: 'entry', entry, rowIndexInSection: idx });
      });
    }
    if (files.length > 0) {
      if (showHeaders) {
        built.push({
          type: 'section-header',
          id: 'list-hdr-files',
          title: 'Arquivos',
          count: files.length,
          isSecond: true,
        });
      }
      files.forEach((entry, idx) => {
        built.push({ type: 'entry', entry, rowIndexInSection: idx });
      });
    }
    return built;
  }, [files, folders]);

  // Build virtualized rows for Grid view (headers + chunked folder rows + chunked file rows)
  const gridRows = useMemo<GridVirtualRow[]>(() => {
    const built: GridVirtualRow[] = [];

    if (folders.length > 0) {
      built.push({
        type: 'section-header',
        id: 'hdr-folders',
        title: 'Pastas',
        count: folders.length,
      });
      for (let i = 0; i < folders.length; i += gridCols) {
        const chunk = folders.slice(i, i + gridCols);
        built.push({
          type: 'folder-row',
          id: `frow-${chunk[0].path}`,
          items: chunk,
        });
      }
    }

    if (files.length > 0) {
      built.push({
        type: 'section-header',
        id: 'hdr-files',
        title: 'Arquivos',
        count: files.length,
        isSecond: folders.length > 0,
      });
      for (let i = 0; i < files.length; i += gridCols) {
        const chunk = files.slice(i, i + gridCols);
        const hasImage = chunk.some((f) => {
          const ext = f.extension.toLowerCase();
          return (
            isImageExtension(ext) ||
            isVideoExtension(ext) ||
            isAudioExtension(ext) ||
            ext === 'pdf' ||
            ext === 'epub'
          );
        });
        const hasHit =
          searchMode === 'content' &&
          chunk.some((f) => contentHitMap.has(f.path));
        built.push({
          type: 'file-row',
          id: `filerow-${chunk[0].path}`,
          items: chunk,
          hasImage,
          hasHit,
        });
      }
    }

    return built;
  }, [contentHitMap, files, folders, gridCols, searchMode]);

  // Smoothly scroll focused item into view on keyboard arrow navigation
  useEffect(() => {
    if (!focusedEntryPath) return;
    if (useAnimatedDirectList) {
      const container = animatedScrollRef.current;
      if (container) {
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(focusedEntryPath)
            : focusedEntryPath.replace(/"/g, '\\"');
        const target = container.querySelector<HTMLElement>(
          `[data-entry-path="${escaped}"]`
        );
        target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      return;
    }
    if (viewMode === 'list') {
      const idx = listRows.findIndex(
        (r) => r.type === 'entry' && r.entry.path === focusedEntryPath
      );
      if (idx >= 0) {
        listRef.current?.scrollToRow({ index: idx, align: 'smart' });
      }
    } else {
      const rowIdx = gridRows.findIndex(
        (r) =>
          (r.type === 'folder-row' || r.type === 'file-row') &&
          r.items.some((item) => item.path === focusedEntryPath)
      );
      if (rowIdx >= 0) {
        gridRef.current?.scrollToRow({ index: rowIdx, align: 'smart' });
      }
    }
  }, [focusedEntryPath, gridRef, gridRows, listRef, listRows, useAnimatedDirectList, viewMode]);

  // Reset scroll position to top when changing directory or filter
  useEffect(() => {
    if (useAnimatedDirectList) {
      if (animatedScrollRef.current) {
        animatedScrollRef.current.scrollTop = 0;
      }
      return;
    }
    if (viewMode === 'list' && listRows.length > 0) {
      listRef.current?.scrollToRow({ index: 0, align: 'start' });
    } else if (viewMode === 'grid' && gridRows.length > 0) {
      gridRef.current?.scrollToRow({ index: 0, align: 'start' });
    }
  }, [currentPath, activeSection, activeFilter, activeTag, gridRef, listRef, useAnimatedDirectList, viewMode, listRows.length, gridRows.length]);

  const canDropEntriesOnTarget = useCallback(
    (items: LocalEntry[], targetDirPath: string, copyMode: boolean): boolean => {
      if (
        items.length === 0 ||
        !canMutateRef.current ||
        transferringPathRef.current !== null
      ) {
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
    },
    []
  );

  const handleDragStart = useCallback(
    (e: React.DragEvent<HTMLElement>, entry: LocalEntry) => {
      if (!canMutateRef.current || transferringPathRef.current !== null) {
        e.preventDefault();
        return;
      }
      setFloatingMenu(null);
      const sel = selectedPathsRef.current;
      const itemsToDrag =
        sel.has(entry.path) && sel.size > 1
          ? entriesRef.current.filter((item) => sel.has(item.path))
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
    },
    []
  );

  const handleDragEnd = useCallback(() => {
    setDraggedEntries([]);
    setDropTarget(null);
    setIsCopyDrag(false);
  }, []);

  // External OS file drag-and-drop check (used by both container and folder drop targets)
  const isExternalFileDrag = useCallback(
    (e: React.DragEvent) =>
      draggedEntriesRef.current.length === 0 &&
      !draggingTabIdRef.current &&
      !e.dataTransfer.types.includes('application/x-localdrive-tab-id') &&
      !e.dataTransfer.types.includes('application/x-localdrive-paths') &&
      canImportDrop &&
      (Array.from(e.dataTransfer.types).includes('Files') ||
        e.dataTransfer.types.includes('application/x-localdrive-gdrive-pane-files')),
    [canImportDrop]
  );

  const handleTargetDragOver = useCallback(
    (
      e: React.DragEvent<HTMLElement>,
      targetDirPath: string,
      targetLabel: string
    ) => {
      const dragged = draggedEntriesRef.current;
      if (dragged.length === 0) {
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setIsCopyDrag(true);
        setDropTarget((prev) =>
          prev?.path === targetDirPath
            ? prev
            : { path: targetDirPath, label: targetLabel }
        );
        return;
      }
      const copyMode = e.altKey || e.ctrlKey;
      if (!canDropEntriesOnTarget(dragged, targetDirPath, copyMode)) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = copyMode ? 'copy' : 'move';
      setIsCopyDrag((prev) => (prev === copyMode ? prev : copyMode));
      setDropTarget((prev) =>
        prev?.path === targetDirPath
          ? prev
          : { path: targetDirPath, label: targetLabel }
      );
    },
    [canDropEntriesOnTarget, isExternalFileDrag]
  );

  const handleTargetDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>, targetDirPath: string) => {
      const related = e.relatedTarget as Node | null;
      if (related && e.currentTarget.contains(related)) return;
      setDropTarget((prev) => (prev?.path === targetDirPath ? null : prev));
    },
    []
  );

  const handleTargetDrop = useCallback(
    (e: React.DragEvent<HTMLElement>, targetDirPath: string) => {
      const dragged = draggedEntriesRef.current;
      if (dragged.length === 0) {
        const rawDriveFiles = e.dataTransfer.getData(
          'application/x-localdrive-gdrive-pane-files'
        );
        if (rawDriveFiles && onDropDriveFilesFromPane) {
          e.preventDefault();
          e.stopPropagation();
          externalDragDepthRef.current = 0;
          setExternalDragOver(false);
          setDropTarget(null);
          setIsCopyDrag(false);
          try {
            const parsed = JSON.parse(rawDriveFiles) as DriveFile[];
            if (Array.isArray(parsed) && parsed.length > 0) {
              onDropDriveFilesFromPane(parsed, targetDirPath);
            }
          } catch {
            // ignore
          }
          return;
        }
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        externalDragDepthRef.current = 0;
        setExternalDragOver(false);
        setDropTarget(null);
        setIsCopyDrag(false);
        const payload = captureExternalDropPayload(e.dataTransfer);
        if (payload.items.length > 0) {
          if (onImportExternalDrop) {
            void onImportExternalDrop(payload, targetDirPath);
          } else {
            const droppedFiles = Array.from(e.dataTransfer.files);
            if (droppedFiles.length > 0) {
              void onImportExternalFiles(droppedFiles, targetDirPath);
            }
          }
        }
        return;
      }
      const copyMode = e.altKey || e.ctrlKey;
      if (!canDropEntriesOnTarget(dragged, targetDirPath, copyMode)) {
        handleDragEnd();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const sources = dragged;
      const operation: 'move' | 'copy' = copyMode ? 'copy' : 'move';
      handleDragEnd();
      void onMoveOrCopyEntries(sources, targetDirPath, operation);
    },
    [
      canDropEntriesOnTarget,
      handleDragEnd,
      isExternalFileDrag,
      onDropDriveFilesFromPane,
      onImportExternalDrop,
      onImportExternalFiles,
      onMoveOrCopyEntries,
    ]
  );

  // Mouse: open with two clicks (Windows Explorer) or one (web style). Touch
  // always opens with a tap. Saved per computer.
  const [openMode, setOpenMode] = useState<'single' | 'double'>(() => {
    try {
      return localStorage.getItem('ld-open-mode') === 'single' ? 'single' : 'double';
    } catch {
      return 'double';
    }
  });
  const openModeRef = useRef(openMode);
  openModeRef.current = openMode;
  const handleChangeOpenMode = useCallback((mode: 'single' | 'double') => {
    setOpenMode(mode);
    try {
      localStorage.setItem('ld-open-mode', mode);
    } catch {
      // storage unavailable
    }
  }, []);
  const handleOpenEntryInternal = useCallback(
    (entry: LocalEntry) => {
      if (activeZip) {
        if (entry.kind === 'directory') {
          const parsed = parseZipVirtualEntryPath(entry.path);
          if (parsed) {
            setActiveZip((curr) =>
              curr ? { ...curr, innerPath: parsed.innerPath } : null
            );
            return;
          }
        }
        onOpenEntry(entry);
        return;
      }
      onOpenEntry(entry);
    },
    [activeZip, onOpenEntry]
  );

  const handleItemDoubleOpen = useCallback(
    (entry: LocalEntry) => {
      if (openModeRef.current === 'double') handleOpenEntryInternal(entry);
    },
    [handleOpenEntryInternal]
  );

  const handleItemClick = useCallback(
    (e: React.MouseEvent, entry: LocalEntry) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) {
        e.preventDefault();
        onToggleSelectEntry(entry, {
          shiftKey: e.shiftKey,
          ctrlOrMeta: e.ctrlKey || e.metaKey,
        });
        return;
      }
      // Focus first so the details panel follows the item, but an open
      // details panel must not swallow the click/tap: touch always opens
      // with a tap, and the open-mode check below already keeps a single
      // mouse click as highlight-only in two-click mode.
      onFocusEntry(entry);
      const pointerType = (e.nativeEvent as PointerEvent).pointerType;
      // Two-click mode: a single mouse click only highlights the item.
      const finePointer = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
      if (openModeRef.current === 'double' && finePointer && pointerType !== 'touch' && pointerType !== 'pen') return;
      handleOpenEntryInternal(entry);
    },
    [handleOpenEntryInternal, onFocusEntry, onToggleSelectEntry]
  );

  const handleOpenMenu = useCallback(
    (entry: LocalEntry, buttonEl: HTMLButtonElement) => {
      setFloatingMenu((curr) => {
        if (curr?.kind === 'item' && curr.entry.path === entry.path) return null;
        const rect = buttonEl.getBoundingClientRect();
        const menuWidth = 248;
        const estimatedHeight = entry.kind === 'file' ? 405 : 290;
        const left = Math.max(
          8,
          Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
        );
        const spaceBelow = window.innerHeight - rect.bottom;
        const top =
          spaceBelow >= estimatedHeight + 12
            ? rect.bottom + 4
            : Math.max(8, rect.top - estimatedHeight - 4);
        return { kind: 'item', entry, top, left };
      });
    },
    []
  );

  const handleItemContextMenu = useCallback(
    (e: React.MouseEvent, entry: LocalEntry) => {
      e.preventDefault();
      e.stopPropagation();
      onFocusEntry(entry);
      const menuWidth = 248;
      const estimatedHeight = entry.kind === 'file' ? 405 : 290;
      const left = Math.max(
        8,
        Math.min(e.clientX, window.innerWidth - menuWidth - 8)
      );
      const top = Math.max(
        8,
        Math.min(e.clientY, window.innerHeight - estimatedHeight - 8)
      );
      setFloatingMenu({ kind: 'item', entry, top, left });
    },
    [onFocusEntry]
  );

  const handleWorkspaceContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (activeSection === 'trash') return;
      if (permissionMode !== 'granted' && permissionMode !== 'fallback') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;
      e.preventDefault();
      e.stopPropagation();
      const menuWidth = 296;
      const estimatedHeight = 460;
      const left = Math.max(
        8,
        Math.min(e.clientX, window.innerWidth - menuWidth - 8)
      );
      const top = Math.max(
        8,
        Math.min(e.clientY, window.innerHeight - estimatedHeight - 8)
      );
      setFloatingMenu({ kind: 'workspace', top, left, openSubmenu: null });
    },
    [activeSection, permissionMode]
  );

  const handleViewportMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0 || activeSection === 'trash') return;
      if (permissionMode !== 'granted' && permissionMode !== 'fallback') return;
      const target = e.target as HTMLElement | null;
      // Only the explicit trailing blank spacer on unselected list rows starts
      // a box selection; clicking icons, filenames, metadata or selected items
      // always preserves native drag-and-drop into folders.
      const onBlankRowArea = Boolean(
        target && target.hasAttribute('data-marquee-blank')
      );
      if (
        !onBlankRowArea &&
        target?.closest(
          '[data-entry-path], button, input, select, textarea, a, [role="menu"]'
        )
      ) {
        return;
      }
      const container = viewportContainerRef.current;
      if (!container) return;
      // The element that actually scrolls (the virtual list/grid, or the
      // animated list), found from the press point.
      const findScroller = (): HTMLElement => {
        let el: HTMLElement | null = target;
        while (el && el !== container) {
          const oy = getComputedStyle(el).overflowY;
          if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) return el;
          el = el.parentElement;
        }
        const firstItem = container.querySelector<HTMLElement>('[data-entry-path]');
        el = firstItem?.parentElement ?? null;
        while (el && el !== container) {
          const oy = getComputedStyle(el).overflowY;
          if (oy === 'auto' || oy === 'scroll') return el;
          el = el.parentElement;
        }
        return container;
      };
      const scroller = findScroller();
      const sRect = scroller.getBoundingClientRect();
      // Pressing on the scrollbar must scroll, not start a selection.
      if (
        e.clientX > sRect.left + scroller.clientWidth ||
        e.clientY > sRect.top + scroller.clientHeight
      ) {
        return;
      }
      // Stop the browser from selecting text while dragging the box.
      e.preventDefault();
      // preventDefault also keeps focus where it was: release a focused field
      // so Delete / Ctrl+A act on the files afterwards.
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && active.matches('input, textarea, select, [contenteditable="true"]')) {
        active.blur();
      }
      const additive = e.ctrlKey || e.metaKey || e.shiftKey;
      marqueeStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        contentX: e.clientX - sRect.left + scroller.scrollLeft,
        contentY: e.clientY - sRect.top + scroller.scrollTop,
        scroller,
        additive,
        base: additive ? Array.from(selectedPathsRef.current) : [],
        seen: new Map(),
      };
      marqueeBoxRef.current = null;
      setMarqueeActive(true);
    },
    [activeSection, permissionMode]
  );

  // External OS file drag-and-drop container handlers
  const handleContainerDragEnter = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      externalDragDepthRef.current += 1;
      setExternalDragOver(true);
    },
    [isExternalFileDrag]
  );

  const handleContainerDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    [isExternalFileDrag]
  );

  const handleContainerDragLeave = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      externalDragDepthRef.current = Math.max(
        0,
        externalDragDepthRef.current - 1
      );
      if (externalDragDepthRef.current === 0) {
        setExternalDragOver(false);
      }
    },
    [isExternalFileDrag]
  );

  const handleContainerDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      const rawDriveFiles = e.dataTransfer.getData(
        'application/x-localdrive-gdrive-pane-files'
      );
      if (rawDriveFiles && onDropDriveFilesFromPane) {
        e.preventDefault();
        externalDragDepthRef.current = 0;
        setExternalDragOver(false);
        setDropTarget(null);
        setIsCopyDrag(false);
        try {
          const parsed = JSON.parse(rawDriveFiles) as DriveFile[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            onDropDriveFilesFromPane(parsed, currentPath);
          }
        } catch {
          // ignore
        }
        return;
      }
      if (!isExternalFileDrag(e)) return;
      e.preventDefault();
      externalDragDepthRef.current = 0;
      setExternalDragOver(false);
      setDropTarget(null);
      setIsCopyDrag(false);
      const payload = captureExternalDropPayload(e.dataTransfer);
      if (payload.items.length > 0) {
        if (onImportExternalDrop) {
          void onImportExternalDrop(payload, currentPath);
        } else {
          const droppedFiles = Array.from(e.dataTransfer.files);
          if (droppedFiles.length > 0) {
            void onImportExternalFiles(droppedFiles, currentPath);
          }
        }
      }
    },
    [
      currentPath,
      isExternalFileDrag,
      onDropDriveFilesFromPane,
      onImportExternalDrop,
      onImportExternalFiles,
    ]
  );

  // Memoized react-window rowProps & sizing helpers
  const sharedRowData = useMemo<SharedVirtualRowData>(
    () => ({
      workspaceKey,
      videoProgressByPath,
      density,
      zoomLevel,
      folderColors,
      folderSizeMap: mergedFolderSizeMap,
      maxSiblingFolderBytes,
      favorites,
      selectedPaths,
      focusedEntryPath,
      detailsOpen,
      annotationsMap,
      tagById,
      draggedPathSet,
      transferringPath,
      dropTargetPath: dropTarget?.path ?? null,
      isCopyDrag,
      canMutate: activeZip ? false : canMutate,
      isGlobalQuery,
      searchQuery,
      searchMode,
      contentHitMap,
      openMenuPath:
        floatingMenu?.kind === 'item' ? floatingMenu.entry.path : null,
      lockedFolderPaths,
      unlockedFolderPaths,
      onItemClick: handleItemClick,
      onContextMenu: handleItemContextMenu,
      onOpenEntry: handleItemDoubleOpen,
      onToggleSelect: onToggleSelectEntry,
      onFocusEntry,
      onToggleFavorite,
      onOpenMenu: handleOpenMenu,
      onDragStart: handleDragStart,
      onDragEnd: handleDragEnd,
      onTargetDragOver: handleTargetDragOver,
      onTargetDragLeave: handleTargetDragLeave,
      onTargetDrop: handleTargetDrop,
      onPrefetchFolder,
    }),
    [
      activeZip,
      annotationsMap,
      canMutate,
      contentHitMap,
      density,
      detailsOpen,
      draggedPathSet,
      dropTarget?.path,
      favorites,
      floatingMenu,
      focusedEntryPath,
      folderColors,
      handleDragEnd,
      handleDragStart,
      handleItemClick,
      handleItemContextMenu,
      handleItemDoubleOpen,
      handleOpenMenu,
      handleTargetDragLeave,
      handleTargetDragOver,
      handleTargetDrop,
      isCopyDrag,
      isGlobalQuery,
      maxSiblingFolderBytes,
      mergedFolderSizeMap,
      onFocusEntry,
      onPrefetchFolder,
      onToggleFavorite,
      onToggleSelectEntry,
      searchMode,
      searchQuery,
      selectedPaths,
      tagById,
      transferringPath,
      lockedFolderPaths,
      unlockedFolderPaths,
      workspaceKey,
      videoProgressByPath,
      zoomLevel,
    ]
  );

  const listRowProps = useMemo<ListRowData>(
    () => ({ ...sharedRowData, rows: listRows }),
    [listRows, sharedRowData]
  );

  const gridRowProps = useMemo<GridRowData>(
    () => ({ ...sharedRowData, rows: gridRows, gridCols }),
    [gridCols, gridRows, sharedRowData]
  );

  const getListRowHeight = useCallback(
    (index: number, data: ListRowData) => {
      const row = data.rows[index];
      if (!row) return 148;
      if (row.type === 'section-header') return row.isSecond ? 40 : 32;
      const entry = row.entry;
      const hasHit =
        data.searchMode === 'content' && data.contentHitMap.has(entry.path);
      const hasSubPath = data.isGlobalQuery && Boolean(entry.parentPath);
      return getDirectListRowHeightPx(data.zoomLevel, data.density, hasHit, hasSubPath);
    },
    []
  );

  const getListRowKey = useCallback(
    (index: number, data: ListRowData) => {
      const row = data.rows[index];
      if (!row) return '__workspace-trailing-spacer__';
      return row.type === 'section-header' ? row.id : row.entry.path;
    },
    []
  );

  const getGridRowHeight = useCallback(
    (index: number, data: GridRowData) => {
      const compact = data.density === 'compact';
      const zoom = data.zoomLevel;
      const row = data.rows[index];
      if (!row) return 148;
      if (row.type === 'section-header') return row.isSecond ? 40 : 30;
      if (row.type === 'folder-row') {
        if (zoom === 1) return 56;
        if (zoom === 2) return 72;
        if (zoom === 3) return compact ? 78 : 90;
        if (zoom === 4) return 162;
        return 204;
      }
      if (row.hasImage) {
        const baseByZoom: Record<ExplorerZoomLevel, number> = {
          1: 204,
          2: 232,
          3: compact ? 236 : 262,
          4: 304,
          5: 344,
        };
        return baseByZoom[zoom] + (row.hasHit ? 22 : 0);
      }
      const noThumbByZoom: Record<ExplorerZoomLevel, number> = {
        1: 118,
        2: 132,
        3: compact ? 136 : 152,
        4: 178,
        5: 204,
      };
      return noThumbByZoom[zoom] + (row.hasHit ? 22 : 0);
    },
    []
  );

  const getGridRowKey = useCallback(
    (index: number, data: GridRowData) =>
      data.rows[index]?.id ?? '__workspace-trailing-spacer__',
    []
  );

  // Disconnected RustyFiles-style Desktop Start / Drives Hub (no mock files!)
  if (permissionMode === 'disconnected') {
    const pickPrimaryFolder = fsApiSupported ? onConnectFolder : onFallbackFolder;
    const isElectron =
      typeof navigator !== 'undefined' && /Electron\//.test(navigator.userAgent);
    return (
      <div className="flex-1 flex flex-col min-h-0 ld-glass-main ld-animate-view">
        {/* Native desktop path & action strip */}
        <div className="h-9 px-3 sm:px-4 border-b ld-glass-strip flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0 font-mono text-xs text-slate-600 dark:text-slate-300">
            <HardDrive
              className="w-3.5 h-3.5 shrink-0 text-[var(--ld-accent-solid)]"
              aria-hidden="true"
            />
            <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
              Este computador
            </span>
            <ChevronRight
              className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0"
              aria-hidden="true"
            />
            <span className="text-slate-500 dark:text-slate-400 truncate">
              Início
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenSplitWithGoogleDrive && (
              <button
                type="button"
                onClick={onOpenSplitWithGoogleDrive}
                aria-label={splitViewOpen && splitPaneSource === 'google-drive' ? 'Fechar Google Drive' : 'Painel duplo · Drive'}
                className={`h-7 px-2.5 rounded-md border inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
                  splitViewOpen && splitPaneSource === 'google-drive'
                    ? 'border-[var(--ld-accent-solid)] bg-[var(--ld-accent-soft)] text-[var(--ld-accent-solid)]'
                    : 'border-slate-300/80 dark:border-white/[0.1] bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">
                  {splitViewOpen && splitPaneSource === 'google-drive'
                    ? 'Fechar Google Drive'
                    : 'Painel duplo · Drive'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={pickPrimaryFolder}
              className="h-7 px-2.5 rounded-md ld-btn-primary inline-flex items-center gap-1.5 text-xs font-medium"
            >
              <FolderPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Escolher pasta…</span>
            </button>
          </div>
        </div>

        {/* Main desktop start viewport */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-6">
          <div className="max-w-4xl space-y-6">
            {/* Compact desktop header */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-white/[0.07]">
              <div>
                <h1 className="font-display text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                  Este computador
                </h1>
                <p className="mt-0.5 text-xs sm:text-[13px] text-slate-500 dark:text-slate-400">
                  Conecte uma pasta local para navegar, editar e organizar arquivos direto no seu HD, sem enviar nada para a nuvem.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                100% local · offline
              </span>
            </div>

            {/* Units & quick actions grid */}
            <section aria-labelledby="ld-start-drives">
              <div className="flex items-center justify-between mb-2.5">
                <h2
                  id="ld-start-drives"
                  className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  Unidades e acesso rápido
                </h2>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono">
                  {fsApiSupported ? 'Gravação direta suportada' : 'Modo cópia'}
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                <button
                  type="button"
                  onClick={pickPrimaryFolder}
                  className="group flex items-start gap-3 text-left rounded-lg border p-3.5 ld-card-surface"
                >
                  <span className="w-9 h-9 rounded-md bg-[var(--ld-accent-soft)] text-[var(--ld-accent-solid)] flex items-center justify-center shrink-0">
                    <FolderPlus className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold text-slate-900 dark:text-slate-100 group-hover:text-[var(--ld-accent-solid)] transition-colors">
                      Conectar pasta do HD
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">
                      {fsApiSupported
                        ? 'Abre e salva alterações diretamente na pasta escolhida.'
                        : 'Abre a pasta em modo cópia neste navegador.'}
                    </span>
                  </span>
                </button>

                {fsApiSupported && (
                  <button
                    type="button"
                    onClick={onFallbackFolder}
                    className="group flex items-start gap-3 text-left rounded-lg border p-3.5 ld-card-surface"
                  >
                    <span className="w-9 h-9 rounded-md bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                      <FolderOpen className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                        Abrir em modo cópia
                      </span>
                      <span className="mt-0.5 block text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">
                        Sem permissão de escrita: ao salvar, baixa uma cópia.
                      </span>
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onFallbackFiles}
                  className="group flex items-start gap-3 text-left rounded-lg border p-3.5 ld-card-surface"
                >
                  <span className="w-9 h-9 rounded-md bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                    <FileUp className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                      Abrir arquivos avulsos
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">
                      Escolha um ou mais arquivos sem montar uma pasta inteira.
                    </span>
                  </span>
                </button>
              </div>

              <p className="mt-2.5 text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                {fsApiSupported && isElectron ? (
                  <>
                    Pode ser qualquer pasta ou unidade inteira (como{' '}
                    <span className="font-mono text-slate-700 dark:text-slate-300">D:\</span>). Pastas do sistema pedem confirmação antes.
                  </>
                ) : fsApiSupported ? (
                  <>
                    No navegador, escolha uma subpasta específica (ex.:{' '}
                    <span className="font-mono text-slate-700 dark:text-slate-300">Documentos/Estudos</span>), pois Chrome e Edge bloqueiam a raiz do disco.
                  </>
                ) : (
                  <>
                    Este navegador abre pastas em modo cópia: suas edições são baixadas como arquivo novo ao salvar.
                  </>
                )}
              </p>
            </section>

            {/* Recently connected folders in crisp native table list */}
            {workspaces.length > 0 && (
              <section aria-labelledby="ld-recent-folders">
                <div className="flex items-center justify-between mb-2">
                  <h2
                    id="ld-recent-folders"
                    className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                  >
                    Pastas recentes
                  </h2>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {workspaces.length} {workspaces.length === 1 ? 'pasta' : 'pastas'}
                  </span>
                </div>
                <div className="rounded-lg border border-slate-200/90 dark:border-white/[0.08] overflow-hidden">
                  <div className="h-7 px-3 bg-[#f4f5f8] dark:bg-[#15171d] border-b border-slate-200/90 dark:border-white/[0.08] flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    <span>Pasta local</span>
                    <span>Ação</span>
                  </div>
                  <ul className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {workspaces.slice(0, 6).map((ws) => (
                      <li key={ws.id}>
                        <button
                          type="button"
                          onClick={() => onSelectWorkspace(ws)}
                          className="group w-full flex items-center gap-2.5 px-3 py-2 text-left ld-nav-item"
                        >
                          <HardDrive
                            className="w-3.5 h-3.5 shrink-0 text-slate-400 group-hover:text-[var(--ld-accent-solid)]"
                            aria-hidden="true"
                          />
                          <span className="font-mono text-xs text-slate-800 dark:text-slate-100 truncate">
                            {ws.name}
                          </span>
                          <span className="ml-auto text-[11px] font-medium text-slate-500 dark:text-slate-400 group-hover:text-[var(--ld-accent-solid)] shrink-0">
                            Reconectar
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {/* Supported formats compact strip */}
            <section
              className="pt-4 border-t border-slate-200/80 dark:border-white/[0.07]"
              aria-labelledby="ld-formats"
            >
              <h2
                id="ld-formats"
                className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2.5"
              >
                Formatos suportados nativamente
              </h2>
              <ul className="flex flex-wrap gap-x-4 gap-y-2">
                {(
                  [
                    ['document', 'docx', 'Word'],
                    ['spreadsheet', 'xlsx', 'Excel e CSV'],
                    ['pdf', 'pdf', 'PDF'],
                    ['text', 'md', 'Markdown e código'],
                    ['document', 'epub', 'EPUB'],
                    ['media', 'jpg', 'Fotos'],
                    ['media', 'mp3', 'Músicas'],
                    ['media', 'mp4', 'Vídeos'],
                  ] as const
                ).map(([category, extension, label]) => (
                  <li
                    key={label}
                    className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
                  >
                    <FileTypeIcon
                      category={category}
                      extension={extension}
                      className="w-3.5 h-3.5"
                    />
                    {label}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>

        <ExplorerStatusBar
          folderCount={0}
          fileCount={0}
          totalBytes={0}
          selectedCount={0}
          selectedBytes={0}
          viewMode={viewMode}
          onChangeViewMode={onChangeViewMode}
          allowColumnsView={false}
          zoomLevel={zoomLevel}
          onChangeZoomLevel={(lvl) => setZoomLevel(lvl, true)}
          detailsOpen={detailsOpen}
          onToggleDetails={onToggleDetails}
          emptyLabel="Nenhuma pasta conectada"
          extraStatusLabel="Ctrl+K comandos"
        />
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
              ? 'O navegador negou acesso à pasta local. Você pode solicitar permissão novamente, escolher outra pasta ou abrir a pasta em modo cópia.'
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

  const dragSummaryLabel =
    draggedEntries.length === 1
      ? `"${draggedEntries[0].name}"`
      : `${draggedEntries.length} itens`;

  return (
    <div
      className="ld-explorer-root relative flex-1 flex flex-col min-w-0 min-h-0 ld-glass-main"
      onContextMenu={handleWorkspaceContextMenu}
      onDragEnter={handleContainerDragEnter}
      onDragOver={handleContainerDragOver}
      onDragLeave={handleContainerDragLeave}
      onDrop={handleContainerDrop}
    >
      {/* OS External File Dropzone Overlay — subtle frame keeps folders visible for direct dropping */}
      {externalDragOver && !dropTarget && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-blue-500/80 bg-blue-500/[0.06] dark:bg-blue-400/[0.08] flex items-end justify-center p-5">
          <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-blue-200 dark:border-blue-800 shadow-lg backdrop-blur-sm">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Upload className="w-4 h-4" />
            </div>
            <div className="text-left">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                Solte para importar em &ldquo;{currentPath || rootName}&rdquo;
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Ou arraste diretamente sobre uma pasta visível
                {permissionMode === 'fallback'
                  ? ' · sessão atual'
                  : ' · gravação direta no HD local'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Folder Tabs Bar + Multi-Folder New Tab + Split View Toggle */}
      {tabs.length > 0 && (() => {
        const distinctRoots = new Set(
          tabs.map((t) => t.workspaceId || t.workspaceName || rootName || 'root')
        );
        const hasMultipleRootFolders = distinctRoots.size > 1;

        return (
          <div className="ld-bar-tabs flex items-center justify-between gap-2 px-2 sm:px-3 pt-1.5 border-b ld-tab-strip shrink-0 relative z-30">
            <div
              className="flex items-center gap-0.5 min-w-0 overflow-x-auto no-scrollbar"
              role="group"
              aria-label="Abas de pastas"
              onDragOver={(e) => {
                if (!onReorderTabs) return;
                const activeDragTabId = draggingTabIdRef.current;
                const isTabDrag =
                  Boolean(activeDragTabId) ||
                  e.dataTransfer.types.includes(
                    'application/x-localdrive-tab-id'
                  );
                if (!isTabDrag) return;
                if (e.target === e.currentTarget) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  const lastTab = tabs[tabs.length - 1];
                  if (lastTab && lastTab.id !== activeDragTabId) {
                    if (
                      tabReorderTarget?.tabId !== lastTab.id ||
                      tabReorderTarget?.position !== 'after'
                    ) {
                      setTabReorderTarget({
                        tabId: lastTab.id,
                        position: 'after',
                      });
                    }
                  }
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setTabReorderTarget(null);
                }
              }}
              onDrop={(e) => {
                if (!onReorderTabs) return;
                const activeDragTabId =
                  draggingTabIdRef.current ||
                  e.dataTransfer.getData('application/x-localdrive-tab-id');
                if (!activeDragTabId) return;
                if (e.target === e.currentTarget) {
                  e.preventDefault();
                  e.stopPropagation();
                  const lastTab = tabs[tabs.length - 1];
                  if (lastTab && lastTab.id !== activeDragTabId) {
                    onReorderTabs(activeDragTabId, lastTab.id, 'after');
                  }
                  draggingTabIdRef.current = null;
                  setDraggingTabId(null);
                  setTabReorderTarget(null);
                }
              }}
            >
              {tabs.map((tab) => {
                const isActive = tab.id === activeTabId;
                const isPinned = Boolean(tab.pinned);
                const isTabDropHovered = dropTargetTabId === tab.id;
                const isDraggingThisTab = draggingTabId === tab.id;
                const reorderIndicator =
                  tabReorderTarget?.tabId === tab.id
                    ? tabReorderTarget.position
                    : null;
                const tabRootLabel = tab.workspaceName || rootName || 'Raiz';
                const tooltipPath = tab.path
                  ? `${tabRootLabel} / ${tab.path}`
                  : tabRootLabel;
                const showRootTag =
                  hasMultipleRootFolders &&
                  Boolean(tab.path) &&
                  Boolean(tab.workspaceName);
                const canAcceptDropOnTab =
                  canMutate &&
                  Boolean(onDropEntriesOnTab) &&
                  !isActive &&
                  !tab.fallbackTree &&
                  tab.section === 'drive';

                return (
                  <div
                    key={tab.id}
                    draggable={Boolean(onReorderTabs) && tabs.length > 1}
                    onClick={() => onSelectTab?.(tab.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setTabCtxMenu({ tab, x: e.clientX, y: e.clientY });
                    }}
                    onDragStart={(e) => {
                      if (!onReorderTabs || tabs.length <= 1) {
                        e.preventDefault();
                        return;
                      }
                      if ((e.target as HTMLElement | null)?.closest('button')) {
                        e.preventDefault();
                        return;
                      }
                      e.stopPropagation();
                      draggingTabIdRef.current = tab.id;
                      setDraggingTabId(tab.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData(
                        'application/x-localdrive-tab-id',
                        tab.id
                      );
                      e.dataTransfer.setData(
                        'text/plain',
                        tab.title || 'Aba'
                      );
                    }}
                    onDragEnd={() => {
                      draggingTabIdRef.current = null;
                      setDraggingTabId(null);
                      setTabReorderTarget(null);
                    }}
                    onDragOver={(e) => {
                      const activeDragTabId = draggingTabIdRef.current;
                      const isTabDrag =
                        Boolean(activeDragTabId) ||
                        e.dataTransfer.types.includes(
                          'application/x-localdrive-tab-id'
                        );
                      if (isTabDrag && onReorderTabs) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'move';
                        if (activeDragTabId && activeDragTabId === tab.id) {
                          if (tabReorderTarget) setTabReorderTarget(null);
                          return;
                        }
                        const rect = e.currentTarget.getBoundingClientRect();
                        const position: 'before' | 'after' =
                          e.clientX < rect.left + rect.width / 2
                            ? 'before'
                            : 'after';
                        if (
                          tabReorderTarget?.tabId !== tab.id ||
                          tabReorderTarget?.position !== position
                        ) {
                          setTabReorderTarget({ tabId: tab.id, position });
                        }
                        return;
                      }

                      if (!canAcceptDropOnTab) return;
                      const hasLocalDrag =
                        draggedEntriesRef.current.length > 0 ||
                        e.dataTransfer.types.includes(
                          'application/x-localdrive-paths'
                        );
                      if (!hasLocalDrag) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const copyMode = e.ctrlKey || e.altKey;
                      e.dataTransfer.dropEffect = copyMode ? 'copy' : 'move';
                      if (dropTargetTabId !== tab.id) setDropTargetTabId(tab.id);
                      if (dropTabIsCopy !== copyMode) setDropTabIsCopy(copyMode);
                    }}
                    onDragLeave={(e) => {
                      if (
                        tabReorderTarget?.tabId === tab.id &&
                        !e.currentTarget.contains(e.relatedTarget as Node)
                      ) {
                        setTabReorderTarget(null);
                      }
                      if (
                        dropTargetTabId === tab.id &&
                        !e.currentTarget.contains(e.relatedTarget as Node)
                      ) {
                        setDropTargetTabId(null);
                      }
                    }}
                    onDrop={(e) => {
                      const activeDragTabId =
                        draggingTabIdRef.current ||
                        e.dataTransfer.getData(
                          'application/x-localdrive-tab-id'
                        );
                      if (activeDragTabId && onReorderTabs) {
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const position: 'before' | 'after' =
                          e.clientX < rect.left + rect.width / 2
                            ? 'before'
                            : 'after';
                        if (activeDragTabId !== tab.id) {
                          onReorderTabs(activeDragTabId, tab.id, position);
                        }
                        draggingTabIdRef.current = null;
                        setDraggingTabId(null);
                        setTabReorderTarget(null);
                        return;
                      }

                      if (!canAcceptDropOnTab) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const copyMode = e.ctrlKey || e.altKey;
                      setDropTargetTabId(null);
                      setDropTabIsCopy(false);
                      let itemsToDrop = draggedEntriesRef.current;
                      if (itemsToDrop.length === 0) {
                        const raw = e.dataTransfer.getData(
                          'application/x-localdrive-paths'
                        );
                        if (raw) {
                          try {
                            const paths = JSON.parse(raw) as string[];
                            const pathSet = new Set(paths);
                            itemsToDrop = entriesRef.current.filter((item) =>
                              pathSet.has(item.path)
                            );
                          } catch {
                            // ignore
                          }
                        }
                      }
                      setDraggedEntries([]);
                      setDropTarget(null);
                      if (itemsToDrop.length > 0 && onDropEntriesOnTab) {
                        void onDropEntriesOnTab(
                          itemsToDrop,
                          tab,
                          copyMode ? 'copy' : 'move'
                        );
                      }
                    }}
                    className={`group relative select-none flex items-center gap-1.5 pl-2.5 pr-2 py-1 text-xs font-medium rounded-t-md border-t border-x cursor-pointer max-w-[232px] shrink-0 transition-colors ${
                      isDraggingThisTab ? 'opacity-45 scale-[0.98]' : ''
                    } ${
                      isTabDropHovered
                        ? 'bg-[var(--ld-accent-soft)] border-[var(--ld-accent-solid)] text-[var(--ld-accent-solid)] ring-1 ring-[var(--ld-accent-solid)]'
                        : isActive
                          ? isPinned
                            ? 'bg-[#f7f8fa] dark:bg-[#171920] border-t-2 border-t-amber-500 border-x-slate-300/80 dark:border-x-white/[0.1] text-slate-900 dark:text-slate-100 -mb-px pb-[6px]'
                            : 'bg-[#f7f8fa] dark:bg-[#171920] border-t-2 border-t-[var(--ld-accent-solid)] border-x-slate-300/80 dark:border-x-white/[0.1] text-slate-900 dark:text-slate-100 -mb-px pb-[6px]'
                          : isPinned
                            ? 'bg-transparent border-transparent text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                            : 'bg-transparent border-transparent text-slate-500 dark:text-slate-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                    title={
                      canAcceptDropOnTab
                        ? `${tooltipPath}${isPinned ? ' (Aba anexada)' : ''} — Arraste para reordenar ou solte arquivos para mover (Ctrl para copiar)`
                        : `${tooltipPath}${isPinned ? ' (Aba anexada)' : ''}${tabs.length > 1 ? ' — Arraste para reordenar' : ''}`
                    }
                  >
                    {reorderIndicator === 'before' && (
                      <span
                        className="pointer-events-none absolute -left-0.5 top-1 bottom-1 w-0.5 rounded-full bg-[var(--ld-accent-solid)] z-20"
                        aria-hidden="true"
                      />
                    )}
                    {reorderIndicator === 'after' && (
                      <span
                        className="pointer-events-none absolute -right-0.5 top-1 bottom-1 w-0.5 rounded-full bg-[var(--ld-accent-solid)] z-20"
                        aria-hidden="true"
                      />
                    )}
                    {isPinned ? (
                      <Pin className="w-3 h-3 shrink-0 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <FolderOpen
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isTabDropHovered || isActive
                            ? 'text-[var(--ld-accent-solid)]'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      />
                    )}
                    {showRootTag && (
                      <span className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 max-w-[72px] truncate shrink-0">
                        {tab.workspaceName}
                      </span>
                    )}
                    {/* The tab name is the keyboard-focusable control; pin/close stay siblings, not nested. */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectTab?.(tab.id);
                      }}
                      aria-current={isActive ? 'page' : undefined}
                      className="truncate text-left rounded-sm"
                    >
                      {tab.title}
                    </button>
                    {isTabDropHovered && (
                      <span className="px-1 py-0.5 rounded bg-blue-600 text-[11px] font-semibold text-white shrink-0">
                        {dropTabIsCopy ? 'Copiar' : 'Mover'}
                      </span>
                    )}
                    {onTogglePinTab && !isTabDropHovered && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePinTab(tab.id);
                        }}
                        className={`p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 transition-opacity ${
                          isPinned
                            ? 'text-slate-500 dark:text-slate-400 group-hover:opacity-100'
                            : 'text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                        }`}
                        title={
                          isPinned
                            ? 'Remover pasta fixada da barra de abas'
                            : 'Fixar pasta na barra de abas'
                        }
                        aria-label={
                          isPinned
                            ? `Desafixar aba ${tab.title}`
                            : `Fixar aba ${tab.title}`
                        }
                      >
                        {isPinned ? (
                          <PinOff className="w-3 h-3" />
                        ) : (
                          <Pin className="w-3 h-3" />
                        )}
                      </button>
                    )}
                    {!isPinned && tabs.length > 1 && onCloseTab && !isTabDropHovered && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCloseTab(tab.id);
                        }}
                        className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        title="Fechar aba"
                        aria-label={`Fechar aba ${tab.title}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}

              {onAddTab && (
                <button
                  type="button"
                  onClick={() => onAddTab()}
                  className="p-1.5 mb-1 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-100 transition-colors shrink-0"
                  title="Duplicar aba na pasta atual"
                  aria-label="Nova aba na pasta atual"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}

              {onReopenClosedTab && closedTabsCount > 0 && (
                <button
                  type="button"
                  onClick={onReopenClosedTab}
                  className="p-1.5 mb-1 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400 transition-colors shrink-0"
                  title="Reabrir última aba fechada (Ctrl+Shift+T)"
                  aria-label="Reabrir última aba fechada"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
              )}

              {tabCtxMenu && (() => {
                const targetTab = tabCtxMenu.tab;
                const targetIdx = tabs.findIndex((t) => t.id === targetTab.id);
                const hasClosableOthers = tabs.some(
                  (t) => t.id !== targetTab.id && !t.pinned
                );
                const hasClosableRight =
                  targetIdx >= 0 &&
                  tabs.slice(targetIdx + 1).some((t) => !t.pinned);
                return (
                  <div
                    onMouseDown={(e) => e.stopPropagation()}
                    style={{
                      left: Math.min(tabCtxMenu.x, Math.max(12, window.innerWidth - 224)),
                      top: Math.min(tabCtxMenu.y, Math.max(12, window.innerHeight - 210)),
                    }}
                    className="fixed z-50 w-52 rounded-xl border ld-glass-popover ld-animate-pop py-1 text-xs"
                    role="menu"
                  >
                    <div className="px-3 py-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500 truncate border-b border-slate-100 dark:border-slate-800 mb-0.5">
                      {targetTab.title}
                    </div>
                    {onTogglePinTab && (
                      <button
                        type="button"
                        onClick={() => {
                          setTabCtxMenu(null);
                          onTogglePinTab(targetTab.id);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {targetTab.pinned ? (
                          <PinOff className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        ) : (
                          <Pin className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        )}
                        <span>{targetTab.pinned ? 'Desafixar aba' : 'Fixar aba'}</span>
                      </button>
                    )}
                    {onAddTab && (
                      <button
                        type="button"
                        onClick={() => {
                          setTabCtxMenu(null);
                          onAddTab(targetTab.path);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <CopyPlus className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        <span>Duplicar aba</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                    {onCloseTab && (
                      <button
                        type="button"
                        disabled={Boolean(targetTab.pinned) || tabs.length <= 1}
                        onClick={() => {
                          setTabCtxMenu(null);
                          onCloseTab(targetTab.id);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <X className="w-3.5 h-3.5 text-slate-400" />
                        <span>Fechar esta aba</span>
                      </button>
                    )}
                    {onCloseOtherTabs && (
                      <button
                        type="button"
                        disabled={!hasClosableOthers}
                        onClick={() => {
                          setTabCtxMenu(null);
                          onCloseOtherTabs(targetTab.id);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <X className="w-3.5 h-3.5 text-slate-400" />
                        <span>Fechar outras abas</span>
                      </button>
                    )}
                    {onCloseTabsToRight && (
                      <button
                        type="button"
                        disabled={!hasClosableRight}
                        onClick={() => {
                          setTabCtxMenu(null);
                          onCloseTabsToRight(targetTab.id);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                        <span>Fechar abas à direita</span>
                      </button>
                    )}
                  </div>
                );
              })()}

              {onOpenFolderInNewTab && (
                <button
                  type="button"
                  onClick={() => onOpenFolderInNewTab()}
                  className="mb-1 ml-0.5 px-2.5 py-1 rounded-md text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-50/90 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200/80 dark:border-blue-800/70 inline-flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap"
                  title="Conectar outra pasta do computador em uma nova aba, sem fechar as atuais"
                  aria-label="Conectar nova pasta em outra aba"
                >
                  <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">Conectar nova pasta</span>
                </button>
              )}

              {onOpenWorkspaceInNewTab && workspaces.length > 1 && (
                <select
                  value=""
                  onChange={(e) => {
                    const selectedId = e.target.value;
                    if (!selectedId) return;
                    const ws = workspaces.find((w) => w.id === selectedId);
                    if (ws) onOpenWorkspaceInNewTab(ws);
                  }}
                  className="mb-1 h-[26px] max-w-[140px] px-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-blue-500 shrink-0"
                  title="Abrir outra pasta já conectada em uma nova aba"
                  aria-label="Abrir pasta conectada em nova aba"
                >
                  <option value="">+ Pasta salva...</option>
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onSaveSessionProfile && (
                <div ref={sessionsDropdownRef} className="relative mb-1">
                  <button
                    type="button"
                    onClick={() => setSessionsMenuOpen((v) => !v)}
                    className={`px-2 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 border transition-colors shrink-0 whitespace-nowrap ${
                      sessionsMenuOpen
                        ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Salvar ou restaurar perfis de sessão (abas e painel duplo)"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span className="sr-only">Sessões</span>
                    {sessionProfiles.length > 0 && (
                      <span className="px-1 py-0 rounded bg-slate-100 dark:bg-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                        {sessionProfiles.length}
                      </span>
                    )}
                  </button>

                  {sessionsMenuOpen && (
                    <div className="absolute right-0 top-full mt-1.5 w-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-3 z-50 space-y-2.5">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Perfis de sessão
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Suas abas ativas são salvas automaticamente. Salve também perfis nomeados para alternar rapidamente.
                        </p>
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const trimmed = sessionProfileName.trim();
                          if (!trimmed) return;
                          onSaveSessionProfile(trimmed);
                          setSessionProfileName('');
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={sessionProfileName}
                          onChange={(e) => setSessionProfileName(e.target.value)}
                          placeholder="Ex.: trabalho, vídeos, música..."
                          className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                        <button
                          type="submit"
                          disabled={!sessionProfileName.trim()}
                          className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-xs font-medium text-white shrink-0"
                        >
                          Salvar
                        </button>
                      </form>

                      {sessionProfiles.length > 0 ? (
                        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-1">
                          {sessionProfiles.map((profile) => (
                            <div
                              key={profile.id}
                              className="flex items-center justify-between gap-2 py-1.5"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onLoadSessionProfile?.(profile);
                                  setSessionsMenuOpen(false);
                                }}
                                className="flex-1 min-w-0 text-left hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                              >
                                <p className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                                  {profile.name}
                                </p>
                                <p className="text-[11px] text-slate-400 dark:text-slate-500">
                                  {profile.tabs.length}{' '}
                                  {profile.tabs.length === 1 ? 'aba' : 'abas'}
                                  {profile.splitViewOpen ? ' · lado a lado' : ''}
                                </p>
                              </button>
                              {onDeleteSessionProfile && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteSessionProfile(profile.id)}
                                  className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/50 text-slate-400 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                                  title={`Excluir perfil "${profile.name}"`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 text-center py-2 border-t border-slate-100 dark:border-slate-800">
                          Nenhum perfil salvo ainda.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {permissionMode === 'granted' && onToggleOsLiveSync && (
                <div ref={osSyncDropdownRef} className="relative mb-1">
                  <button
                    type="button"
                    onClick={() => setOsSyncMenuOpen((v) => !v)}
                    className={`px-2 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 border transition-colors shrink-0 whitespace-nowrap ${
                      osSyncMenuOpen
                        ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        : osLiveSyncEnabled
                          ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/60 text-slate-400 dark:text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                    }`}
                    title="Sincronização real com alterações feitas no Windows Explorer / Finder"
                  >
                    <FolderSync
                      className={`w-3.5 h-3.5 ${
                        osLiveSyncEnabled
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400'
                      }`}
                    />
                    <span className="hidden lg:inline">Sync SO</span>
                    {osRecentExternalChanges.length > 0 && (
                      <span className="px-1 py-0 rounded bg-emerald-100 dark:bg-emerald-900/60 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                        {osRecentExternalChanges.length}
                      </span>
                    )}
                  </button>

                  {osSyncMenuOpen && (
                    <div className="absolute right-0 top-full mt-1.5 w-80 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-3 z-50 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Sincronização real com o SO
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {osWatcherMode === 'observer-recursive'
                              ? 'Motor ativo: FileSystemObserver nativo (recursivo)'
                              : osWatcherMode === 'observer-dir'
                                ? 'Motor ativo: FileSystemObserver nativo + varredura leve'
                                : 'Motor ativo: Varredura inteligente + foco de janela'}
                          </p>
                        </div>
                        {onTriggerOsSyncNow && (
                          <button
                            type="button"
                            onClick={() => {
                              onTriggerOsSyncNow();
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 shrink-0"
                            title="Verificar alterações no disco agora"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Agora
                          </button>
                        )}
                      </div>

                      <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-2.5">
                        <label className="flex items-center justify-between gap-3 cursor-pointer">
                          <span className="text-xs text-slate-700 dark:text-slate-200">
                            Monitoramento automático em tempo real
                          </span>
                          <input
                            type="checkbox"
                            checked={osLiveSyncEnabled}
                            onChange={onToggleOsLiveSync}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                        </label>
                        {onToggleOsNotifyExternal && (
                          <label className="flex items-center justify-between gap-3 cursor-pointer">
                            <span className="text-xs text-slate-700 dark:text-slate-200">
                              Notificar alterações feitas fora do app
                            </span>
                            <input
                              type="checkbox"
                              checked={osNotifyExternal}
                              onChange={onToggleOsNotifyExternal}
                              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                            />
                          </label>
                        )}
                      </div>

                      <div className="border-t border-slate-100 dark:border-slate-800 pt-2">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[11px] font-semibold text-slate-400">
                            Alterações externas detectadas
                          </span>
                          {osRecentExternalChanges.length > 0 &&
                            onClearOsExternalChanges && (
                              <button
                                type="button"
                                onClick={onClearOsExternalChanges}
                                className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                              >
                                Limpar
                              </button>
                            )}
                        </div>
                        {osRecentExternalChanges.length > 0 ? (
                          <div className="max-h-44 overflow-y-auto space-y-1">
                            {osRecentExternalChanges.map((item) => (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 px-2 py-1 rounded-md bg-slate-50 dark:bg-slate-800/70 text-[11px]"
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`inline-flex items-center justify-center w-4 h-4 rounded text-[11px] font-semibold shrink-0 ${
                                      item.changeType === 'added'
                                        ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
                                        : item.changeType === 'removed'
                                          ? 'bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-300'
                                          : 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
                                    }`}
                                  >
                                    {item.changeType === 'added'
                                      ? '+'
                                      : item.changeType === 'removed'
                                        ? '−'
                                        : '~'}
                                  </span>
                                  <span
                                    className="truncate text-slate-700 dark:text-slate-200 font-medium"
                                    title={item.path}
                                  >
                                    {item.name}
                                  </span>
                                </div>
                                <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                                  {new Date(item.timestamp).toLocaleTimeString(
                                    'pt-BR',
                                    {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    }
                                  )}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-400 dark:text-slate-500 text-center py-2">
                            Crie, edite ou exclua arquivos no Windows Explorer/Finder para ver a atualização automática aqui.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {onOpenSplitWithGoogleDrive && (
                <button
                  type="button"
                  onClick={onOpenSplitWithGoogleDrive}
                  className={`mb-1 px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 border transition-colors shrink-0 whitespace-nowrap ${
                    splitViewOpen && splitPaneSource === 'google-drive'
                      ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Dividir tela: metade HD Local e metade Google Drive"
                >
                  <Cloud className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span className="hidden md:inline">HD + Drive</span>
                </button>
              )}

              {onToggleSplitView && (
                <button
                  type="button"
                  onClick={onToggleSplitView}
                  className={`mb-1 px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 border transition-colors shrink-0 whitespace-nowrap ${
                    splitViewOpen
                      ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Dividir a tela em dois painéis independentes (HD Local ou Google Drive)"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Dividir tela</span>
                </button>
              )}
            </div>
          </div>
        );
      })()}

      <div className="relative z-20 shrink-0">
        {/* Contextual sub-header: Strictly single-line native Back/Forward/Up + Sunken Chevron Address Bar + Tools + Sort + Visible View Switcher */}
        <div
          inert={selectedPaths.size > 0 || undefined}
          className="ld-bar-address flex items-center justify-between gap-2 px-3 sm:px-4 py-1.5 border-b ld-glass-strip shrink-0"
        >
          {/* Left: Flat desktop navigation icons + History Dropdown + Sunken Address Bar */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <div
              ref={historyDropdownRef}
              className="relative flex items-center gap-0.5 shrink-0"
              role="group"
              aria-label="Navegação entre pastas"
            >
              <button
                type="button"
                onClick={() => onGoBack?.()}
                onContextMenu={(e) => {
                  if (navHistory.length > 1) {
                    e.preventDefault();
                    e.stopPropagation();
                    setHistoryMenuOpen((v) => !v);
                  }
                }}
                disabled={!canGoBack}
                className={`h-7 w-7 rounded-md inline-flex items-center justify-center transition-colors ${
                  canGoBack
                    ? 'text-slate-700 dark:text-slate-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                    : 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                }`}
                title="Voltar (Alt+← ou Backspace · Botão direito: histórico)"
                aria-label="Voltar"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => onGoForward?.()}
                onContextMenu={(e) => {
                  if (navHistory.length > 1) {
                    e.preventDefault();
                    e.stopPropagation();
                    setHistoryMenuOpen((v) => !v);
                  }
                }}
                disabled={!canGoForward}
                className={`h-7 w-7 rounded-md inline-flex items-center justify-center transition-colors ${
                  canGoForward
                    ? 'text-slate-700 dark:text-slate-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                    : 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                }`}
                title="Avançar (Alt+→ · Botão direito: histórico)"
                aria-label="Avançar"
              >
                <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              </button>
              {navHistory.length > 1 && onJumpToHistory && (
                <button
                  type="button"
                  onClick={() => setHistoryMenuOpen((v) => !v)}
                  className={`h-7 w-6 rounded-md inline-flex items-center justify-center transition-colors ${
                    historyMenuOpen
                      ? 'bg-[var(--ld-accent-soft)] text-[var(--ld-accent-solid)]'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                  }`}
                  title="Histórico de pastas visitadas"
                  aria-label="Abrir histórico de navegação"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (activeZip) {
                    if (activeZip.innerPath) {
                      const parts = activeZip.innerPath.split('/').filter(Boolean);
                      parts.pop();
                      setActiveZip({ ...activeZip, innerPath: parts.join('/') });
                    } else {
                      setActiveZip(null);
                    }
                    return;
                  }
                  onGoUp?.();
                }}
                disabled={!activeZip && !canGoUp}
                className={`h-7 w-7 rounded-md inline-flex items-center justify-center transition-colors ${
                  activeZip || canGoUp
                    ? 'text-slate-700 dark:text-slate-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                    : 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                }`}
                title="Subir para a pasta pai (Alt+↑)"
                aria-label="Subir um nível"
              >
                <CornerLeftUp className="w-3.5 h-3.5 shrink-0" />
              </button>

              {(onUndo || onRedo) && (
                <div className="hidden sm:flex items-center gap-0.5 ml-0.5 pl-1 border-l border-slate-300/70 dark:border-white/[0.08]">
                  {onUndo && (
                    <button
                      type="button"
                      onClick={onUndo}
                      disabled={!canUndo}
                      className={`h-7 w-7 rounded-md inline-flex items-center justify-center transition-colors ${
                        canUndo
                          ? 'text-slate-600 dark:text-slate-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                          : 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                      }`}
                      title={
                        canUndo && undoLabel
                          ? `Desfazer: ${undoLabel} (Ctrl+Z)`
                          : 'Desfazer (Ctrl+Z)'
                      }
                      aria-label="Desfazer"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {onRedo && (
                    <button
                      type="button"
                      onClick={onRedo}
                      disabled={!canRedo}
                      className={`h-7 w-7 rounded-md inline-flex items-center justify-center transition-colors ${
                        canRedo
                          ? 'text-slate-600 dark:text-slate-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]'
                          : 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                      }`}
                      title={
                        canRedo && redoLabel
                          ? `Refazer: ${redoLabel} (Ctrl+Y)`
                          : 'Refazer (Ctrl+Y)'
                      }
                      aria-label="Refazer"
                    >
                      <Redo2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              {historyMenuOpen && navHistory.length > 0 && onJumpToHistory && (
                <div className="absolute left-0 top-full mt-1.5 w-64 max-h-72 overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 z-50">
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-400">
                    Histórico desta aba
                  </div>
                  {navHistory
                    .map((loc, idx) => ({ loc, idx }))
                    .reverse()
                    .map(({ loc, idx }) => {
                      const isCurrent = idx === navHistoryIdx;
                      return (
                        <button
                          key={`${idx}-${loc.section}-${loc.path}-${loc.filter}-${loc.tagId ?? ''}`}
                          type="button"
                          onClick={() => {
                            setHistoryMenuOpen(false);
                            onJumpToHistory(idx);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-left transition-colors ${
                            isCurrent
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate">{formatHistoryLabel(loc)}</div>
                          </div>
                          {isCurrent && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                </div>
              )}
            </div>

            <div className="h-5 w-px bg-slate-200/80 dark:bg-white/[0.08] shrink-0" />

            {editingPath ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  commitPathEdit();
                }}
                className="flex items-center gap-1.5 flex-1 min-w-0 max-w-md"
              >
                <div className="relative flex-1 min-w-0">
                  <input
                    ref={pathInputRef}
                    type="text"
                    value={pathDraft}
                    onChange={(e) => setPathDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        setEditingPath(false);
                      } else if (e.key === 'ArrowDown' && pathSuggestions.length > 0) {
                        e.preventDefault();
                        setPathSuggestionIdx((i) => (i + 1) % pathSuggestions.length);
                      } else if (e.key === 'ArrowUp' && pathSuggestions.length > 0) {
                        e.preventDefault();
                        setPathSuggestionIdx((i) => (i - 1 + pathSuggestions.length) % pathSuggestions.length);
                      } else if (e.key === 'Tab' && pathSuggestions.length > 0) {
                        e.preventDefault();
                        setPathDraft(pathSuggestions[pathSuggestionIdx] ?? pathSuggestions[0]);
                      }
                    }}
                    placeholder="Digite o caminho relativo (vazio = raiz)..."
                    className="w-full h-8 px-3 rounded-lg border border-blue-400 dark:border-blue-600 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    aria-autocomplete="list"
                  />
                  {pathSuggestions.length > 0 && (
                    <div
                      role="listbox"
                      className="absolute left-0 right-0 top-full mt-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1 z-50 max-h-56 overflow-y-auto"
                    >
                      {pathSuggestions.map((sugPath, idx) => (
                        <button
                          key={sugPath}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            commitPathEdit(sugPath);
                          }}
                          className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs font-mono transition-colors ${
                            idx === pathSuggestionIdx
                              ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-medium'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span className="truncate">{sugPath}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="submit"
                  className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shrink-0"
                >
                  Ir
                </button>
                <button
                  type="button"
                  onClick={() => setEditingPath(false)}
                  className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center shrink-0"
                  title="Cancelar edição do caminho"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : activeSection === 'drive' &&
              !searchQuery.trim() &&
              activeFilter === 'all' &&
              !activeTag &&
              !hasAdvancedFilters ? (
              <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                <nav
                  aria-label="Caminho da pasta"
                  onClick={(e) => {
                    if (e.target === e.currentTarget && !activeZip) {
                      setPathDraft(currentPath);
                      setEditingPath(true);
                      window.setTimeout(() => {
                        pathInputRef.current?.focus();
                        pathInputRef.current?.select();
                      }, 10);
                    }
                  }}
                  className="flex items-center min-w-0 flex-1 max-w-2xl h-7 px-2 rounded-md border ld-address-bar overflow-hidden font-mono text-[12px] transition-colors cursor-text"
                  title={
                    activeZip
                      ? `${activeZip.loaded.archiveName}/${activeZip.innerPath}`
                      : currentPath
                        ? `${rootName}/${currentPath} (Ctrl+L para editar)`
                        : `${rootName || 'Raiz'} (Ctrl+L para editar)`
                  }
                >
                  {(() => {
                    const segs = [
                      { label: rootName || 'Raiz', path: '' },
                      ...breadcrumbs.map((label, i) => ({
                        label,
                        path: breadcrumbs.slice(0, i + 1).join('/'),
                      })),
                    ];
                    // Keep the root and the last two folders; collapse the middle on deep paths.
                    const shown =
                      segs.length > 3
                        ? [segs[0], null, ...segs.slice(-2)]
                        : segs;
                    return shown.map((seg, i) => {
                      const sep =
                        i > 0 ? (
                          <ChevronRight
                            key={`sep-${i}`}
                            aria-hidden="true"
                            className="w-3 h-3 mx-0.5 text-slate-400/80 dark:text-slate-500 shrink-0"
                          />
                        ) : null;
                      if (!seg) {
                        return [
                          sep,
                          <span key="ellipsis" className="px-1 text-slate-400 shrink-0" title={currentPath}>
                            …
                          </span>,
                        ];
                      }
                      const isCurrent = !activeZip && seg.path === currentPath;
                      const isDrop = dropTarget?.path === seg.path;
                      return [
                        sep,
                        <button
                          key={seg.path || '__root'}
                          type="button"
                          aria-current={isCurrent ? 'location' : undefined}
                          onClick={() => {
                            if (activeZip) {
                              setActiveZip(null);
                            }
                            if (seg.path !== currentPath) {
                              onNavigatePath(seg.path);
                            }
                          }}
                          onDragOver={(e) => handleTargetDragOver(e, seg.path, seg.label)}
                          onDragLeave={(e) => handleTargetDragLeave(e, seg.path)}
                          onDrop={(e) => handleTargetDrop(e, seg.path)}
                          className={`h-5 px-1.5 rounded inline-flex items-center gap-1.5 min-w-0 transition-colors ${
                            isDrop
                              ? 'bg-[var(--ld-accent-soft)] text-[var(--ld-accent-solid)] ring-1 ring-[var(--ld-accent-solid)]'
                              : isCurrent
                                ? 'text-slate-900 dark:text-slate-50 font-semibold cursor-default'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'
                          } ${isCurrent ? 'shrink-0 max-w-[15rem]' : 'shrink min-w-[2.25rem] max-w-[8.5rem]'}`}
                        >
                          {seg.path === '' && (
                            <HardDrive className="w-3.5 h-3.5 shrink-0 text-[var(--ld-accent-solid)]" aria-hidden="true" />
                          )}
                          <span className="truncate">{seg.label}</span>
                        </button>,
                      ];
                    });
                  })()}
                  {activeZip && (
                    <>
                      <ChevronRight aria-hidden="true" className="w-3 h-3 mx-0.5 text-slate-400/80 dark:text-slate-500 shrink-0" />
                      <button
                        type="button"
                        onClick={() =>
                          setActiveZip((curr) => (curr ? { ...curr, innerPath: '' } : null))
                        }
                        className={`h-5 px-1.5 rounded inline-flex items-center gap-1 min-w-0 shrink-0 max-w-[11rem] transition-colors ${
                          activeZip.innerPath === ''
                            ? 'text-amber-700 dark:text-amber-300 font-semibold'
                            : 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                        }`}
                      >
                        <Archive className="w-3 h-3 shrink-0" />
                        <span className="truncate">{activeZip.loaded.archiveName}</span>
                      </button>
                      {activeZip.innerPath
                        .split('/')
                        .filter(Boolean)
                        .map((seg, idx, arr) => {
                          const targetInner = arr.slice(0, idx + 1).join('/');
                          const isLast = idx === arr.length - 1;
                          return (
                            <span key={targetInner} className="inline-flex items-center min-w-0">
                              <ChevronRight aria-hidden="true" className="w-3 h-3 mx-0.5 text-slate-400/80 dark:text-slate-500 shrink-0" />
                              <button
                                type="button"
                                onClick={() =>
                                  !isLast &&
                                  setActiveZip((curr) =>
                                    curr ? { ...curr, innerPath: targetInner } : null
                                  )
                                }
                                className={`h-6 px-1.5 rounded truncate max-w-[8rem] transition-colors ${
                                  isLast
                                    ? 'text-slate-900 dark:text-slate-50 font-semibold cursor-default'
                                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                                }`}
                              >
                                {seg}
                              </button>
                            </span>
                          );
                        })}
                    </>
                  )}
                  {zipLoadingPath && (
                    <Loader2 className="w-3.5 h-3.5 ml-auto text-blue-500 animate-spin shrink-0" />
                  )}
                </nav>
                {permissionMode === 'fallback' && (
                  <CopyModeBadge
                    canEnableDirectWrite={fsApiSupported}
                    onEnableDirectWrite={onConnectFolder}
                  />
                )}
                {onTogglePinCurrentFolderTab && (
                  <button
                    type="button"
                    onClick={onTogglePinCurrentFolderTab}
                    className={`h-7 px-2 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 border transition-colors shrink-0 whitespace-nowrap ${
                      isCurrentFolderPinnedAsTab
                        ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:border-blue-300 dark:hover:border-blue-700 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-blue-50/70 dark:hover:bg-blue-950/40'
                    }`}
                    title={
                      isCurrentFolderPinnedAsTab
                        ? 'Remover esta pasta da barra de abas'
                        : 'Fixar esta pasta na barra de abas para voltar a ela com um clique'
                    }
                    aria-label={isCurrentFolderPinnedAsTab ? 'Desafixar pasta das abas' : 'Fixar pasta como aba'}
                  >
                    {isCurrentFolderPinnedAsTab ? (
                      <PinOff className="w-3 h-3 shrink-0" />
                    ) : (
                      <Pin className="w-3 h-3 shrink-0" />
                    )}
                    <span className="hidden 2xl:inline">
                      {isCurrentFolderPinnedAsTab ? 'Fixada como aba' : 'Fixar como aba'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPathDraft(currentPath);
                    setEditingPath(true);
                    window.setTimeout(() => {
                      pathInputRef.current?.focus();
                      pathInputRef.current?.select();
                    }, 10);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                  title="Digitar ou colar caminho da pasta (Ctrl+L)"
                  aria-label="Editar caminho"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                {activeTag && (
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: activeTag.color }}
                  />
                )}
                <h1 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeSection === 'trash'
                    ? 'Lixeira local'
                    : searchQuery.trim()
                      ? searchMode === 'content'
                        ? `Conteúdo: "${searchQuery.trim()}"`
                        : `Resultados para "${searchQuery.trim()}"`
                      : activeTag
                        ? `Etiqueta: ${activeTag.name}`
                        : hasAdvancedFilters
                          ? 'Filtro avançado'
                          : activeSection === 'recent'
                            ? 'Arquivos Recentes'
                            : activeSection === 'favorites'
                              ? 'Favoritos'
                              : FILTER_TITLES[activeFilter]}
                </h1>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                  · {activeSection === 'trash' ? trashItems.length : entries.length}{' '}
                  {(activeSection === 'trash' ? trashItems.length : entries.length) === 1
                    ? 'item'
                    : 'itens'}
                </span>
                {indexing && activeSection !== 'trash' && (
                  <span className="hidden md:inline text-xs text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                    · Indexando...
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Right: Pinned Tools + Compact "Ferramentas & Estúdios" Dropdown + Filters + Sort + View & Details controls */}
          <div className="ld-address-tools flex items-center gap-1.5 shrink-0">
            {(() => {
              type ToolCategory =
                | 'Organizar'
                | 'Converter e editar'
                | 'Estudar e criar';
              const availableTools: {
                id: string;
                category: ToolCategory;
                label: string;
                desc: string;
                icon: React.ReactNode;
                onClick: () => void;
              }[] = [];

              if (
                canMutate &&
                activeSection === 'drive' &&
                !isGlobalQuery &&
                entries.length > 0 &&
                onOpenFolderOrganizer
              ) {
                availableTools.push({
                  id: 'organizer',
                  category: 'Organizar',
                  label: 'Organizar arquivos',
                  desc: 'Criar pastas por tipo/extensão e mover automaticamente',
                  icon: (
                    <FolderTree className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  ),
                  onClick: onOpenFolderOrganizer,
                });
              }
              if (
                uiProfile !== 'essential' &&
                canMutate &&
                activeSection === 'drive' &&
                !isGlobalQuery &&
                onOpenFolderSync
              ) {
                availableTools.push({
                  id: 'sync',
                  category: 'Organizar',
                  label: 'Sync & backup',
                  desc: 'Espelhamento incremental entre pastas locais',
                  icon: (
                    <FolderSync className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  ),
                  onClick: onOpenFolderSync,
                });
              }
              if (activeSection !== 'trash' && rootName && onOpenDiskTreemap) {
                availableTools.push({
                  id: 'treemap',
                  category: 'Organizar',
                  label: 'Mapa de espaço (Treemap)',
                  desc: 'Mapeador visual interativo por tamanho em disco',
                  icon: (
                    <PieChart className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  ),
                  onClick: onOpenDiskTreemap,
                });
              }
              if (
                activeSection !== 'trash' &&
                files.length > 0 &&
                onOpenIntegrityChecker
              ) {
                availableTools.push({
                  id: 'sha256',
                  category: 'Organizar',
                  label: 'Auditoria SHA-256',
                  desc: 'Gerar ou conferir manifesto de integridade',
                  icon: (
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ),
                  onClick: () => onOpenIntegrityChecker(files),
                });
              }
              if (
                activeSection !== 'trash' &&
                files.length > 0 &&
                onOpenBatchFindReplace
              ) {
                availableTools.push({
                  id: 'replace',
                  category: 'Converter e editar',
                  label: 'Substituir em lote',
                  desc: 'Busca e substituição em lote (Regex)',
                  icon: (
                    <Replace className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  ),
                  onClick: onOpenBatchFindReplace,
                });
              }
              if (activeSection !== 'trash' && files.length > 0 && onOpenOcr) {
                availableTools.push({
                  id: 'ocr',
                  category: 'Converter e editar',
                  label: 'OCR local',
                  desc: 'Extrair texto de imagens e PDFs escaneados',
                  icon: (
                    <ScanText className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  ),
                  onClick: () => onOpenOcr(),
                });
              }
              if (activeSection !== 'trash' && rootName && onOpenWhiteboard) {
                availableTools.push({
                  id: 'whiteboard',
                  category: 'Estudar e criar',
                  label: 'Quadro SVG',
                  desc: 'Quadro branco vetorial local (.svg)',
                  icon: (
                    <PenTool className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  ),
                  onClick: onOpenWhiteboard,
                });
              }
              if (
                activeSection !== 'trash' &&
                rootName &&
                onOpenCalendarTimeline
              ) {
                availableTools.push({
                  id: 'calendar',
                  category: 'Estudar e criar',
                  label: 'Calendário & linha do tempo',
                  desc: 'Achar arquivos pelo dia em que foram editados',
                  icon: (
                    <Calendar className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  ),
                  onClick: onOpenCalendarTimeline,
                });
              }
              if (activeSection !== 'trash' && rootName && onOpenSpatialBoard) {
                availableTools.push({
                  id: 'spatial',
                  category: 'Estudar e criar',
                  label: 'Mesa visual infinita',
                  desc: 'Canvas livre de projetos com arquivos reais',
                  icon: (
                    <LayoutDashboard className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  ),
                  onClick: onOpenSpatialBoard,
                });
              }

              if (uiProfile === 'essential') {
                const allowedEssential = new Set(['organizer']);
                for (let i = availableTools.length - 1; i >= 0; i--) {
                  if (!allowedEssential.has(availableTools[i].id)) {
                    availableTools.splice(i, 1);
                  }
                }
              }

              const directOrganizerVisible =
                canMutate &&
                activeSection === 'drive' &&
                !isGlobalQuery &&
                entries.length > 0 &&
                Boolean(onOpenFolderOrganizer);

              if (availableTools.length === 0 && !directOrganizerVisible) return null;

              const pinnedTools = availableTools.filter(
                (t) =>
                  pinnedToolIds.includes(t.id) &&
                  !(t.id === 'organizer' && directOrganizerVisible)
              );
              const categories: ToolCategory[] = [
                'Organizar',
                'Converter e editar',
                'Estudar e criar',
              ];

              return (
                <>
                  {directOrganizerVisible && onOpenFolderOrganizer && (
                    <button
                      type="button"
                      onClick={onOpenFolderOrganizer}
                      className="inline-flex h-7 px-2 rounded-md border border-slate-300/80 dark:border-white/[0.1] bg-[var(--ld-accent-soft)] text-[var(--ld-accent-solid)] hover:brightness-95 text-xs font-medium items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      title="Organizar arquivos automaticamente criando pastas por tipo, extensão ou regra"
                    >
                      <FolderTree className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Organizar</span>
                    </button>
                  )}
                  {pinnedTools.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={tool.onClick}
                      className="hidden xl:inline-flex h-7 px-2 rounded-md border border-slate-300/80 dark:border-white/[0.1] bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] text-xs font-medium items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      title={tool.desc}
                    >
                      {tool.icon}
                      <span>{tool.label}</span>
                    </button>
                  ))}

                  {availableTools.length > 0 && (
                  <div ref={toolsDropdownRef} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setToolsMenuOpen((v) => !v)}
                      className={`h-7 px-2 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        toolsMenuOpen
                          ? 'border-[var(--ld-accent-solid)] bg-[var(--ld-accent-soft)] text-[var(--ld-accent-solid)]'
                          : 'border-slate-300/80 dark:border-white/[0.1] bg-white/80 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                      }`}
                      title="Abrir menu de ferramentas e estúdios da pasta"
                    >
                      <Layers className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      <span className="hidden sm:inline">Ferramentas</span>
                      <ChevronDown className="w-3 h-3 text-slate-400" />
                    </button>

                    {toolsMenuOpen && (
                      <div className="absolute right-0 top-full mt-1.5 w-76 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1.5 z-50">
                        <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            Ferramentas desta pasta ({availableTools.length})
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Fixar na barra
                          </span>
                        </div>
                        {onOpenToolsHub && (
                          <button
                            type="button"
                            onClick={() => {
                              setToolsMenuOpen(false);
                              onOpenToolsHub();
                            }}
                            className="w-full px-3 py-2 text-left text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 border-b border-slate-100 dark:border-slate-800"
                          >
                            Ver todas as ferramentas
                          </button>
                        )}
                        <div className="max-h-96 overflow-y-auto py-1 space-y-1.5">
                          {categories.map((cat) => {
                            const items = availableTools.filter((t) => t.category === cat);
                            if (items.length === 0) return null;
                            return (
                              <div key={cat}>
                                <div className="px-3 pt-1 pb-0.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                                  {cat}
                                </div>
                                {items.map((tool) => {
                                  const isPinned = pinnedToolIds.includes(tool.id);
                                  return (
                                    <div
                                      key={tool.id}
                                      className="flex items-center justify-between gap-1 px-2 py-0.5 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                                    >
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setToolsMenuOpen(false);
                                          tool.onClick();
                                        }}
                                        className="flex items-center gap-2.5 flex-1 min-w-0 text-left px-1.5 py-1 rounded-lg"
                                      >
                                        {tool.icon}
                                        <div className="min-w-0 flex-1">
                                          <div className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                                            {tool.label}
                                          </div>
                                          <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                                            {tool.desc}
                                          </div>
                                        </div>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          togglePinTool(tool.id);
                                        }}
                                        className={`p-1.5 rounded-md transition-colors ${
                                          isPinned
                                            ? 'text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                                            : 'text-slate-300 dark:text-slate-600 hover:text-slate-600 dark:hover:text-slate-300'
                                        }`}
                                        title={
                                          isPinned
                                            ? 'Desafixar da barra superior'
                                            : 'Fixar atalho na barra superior'
                                        }
                                      >
                                        <Pin className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                  )}
                </>
              );
            })()}

            {onChangeAdvancedFilters && activeSection !== 'trash' && (
              <button
                type="button"
                onClick={() => setFiltersOpen((v) => !v)}
                className={`h-7 px-2 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  filtersOpen || hasAdvancedFilters
                    ? 'border-[var(--ld-accent-solid)] bg-[var(--ld-accent-soft)] text-[var(--ld-accent-solid)]'
                    : 'border-slate-300/80 dark:border-white/[0.1] bg-white/80 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                }`}
                title="Filtros avançados combináveis e pastas inteligentes"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Filtros</span>
                {activeAdvancedFilterCount > 0 && (
                  <span className="tabular-nums font-semibold">
                    ({activeAdvancedFilterCount})
                  </span>
                )}
              </button>
            )}

            <div className="flex items-center gap-1">
              <select
                value={sortField}
                onChange={(e) => onChangeSortField(e.target.value as SortField)}
                aria-label="Ordenar por"
                className="h-7 px-2 text-xs font-medium rounded-md border border-slate-300/80 dark:border-white/[0.1] bg-white/85 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-[var(--ld-accent-solid)]"
              >
                <option value="name">Nome</option>
                <option value="lastModified">Modificação</option>
                <option value="size">Tamanho</option>
                <option value="category">Tipo</option>
              </select>
              <button
                type="button"
                onClick={onToggleSortDirection}
                className="h-7 w-7 rounded-md border border-slate-300/80 dark:border-white/[0.1] bg-white/85 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] inline-flex items-center justify-center transition-colors"
                title={
                  sortDirection === 'asc'
                    ? 'Ordem crescente (clique para inverter)'
                    : 'Ordem decrescente (clique para inverter)'
                }
                aria-label="Inverter direção da ordenação"
              >
                {sortDirection === 'asc' ? (
                  <ArrowUpAZ className="w-3.5 h-3.5" />
                ) : (
                  <ArrowDownAZ className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* Directly visible RustyFiles Segmented View Mode Switcher */}
            <div
              className="hidden sm:inline-flex items-center h-7 p-0.5 rounded-md border border-slate-300/80 dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.03]"
              role="group"
              aria-label="Alternar modo de visualização"
            >
              <button
                type="button"
                onClick={() => onChangeViewMode('list')}
                aria-pressed={viewMode === 'list'}
                title="Lista detalhada"
                className={`h-6 w-6 rounded flex items-center justify-center transition-colors ${
                  viewMode === 'list'
                    ? 'bg-white dark:bg-[#242731] text-slate-900 dark:text-slate-50 shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onChangeViewMode('grid')}
                aria-pressed={viewMode === 'grid'}
                title="Grade com miniaturas"
                className={`h-6 w-6 rounded flex items-center justify-center transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-[#242731] text-slate-900 dark:text-slate-50 shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              {activeSection === 'drive' && !isGlobalQuery && !activeZip && (
                <button
                  type="button"
                  onClick={() => onChangeViewMode('columns')}
                  aria-pressed={viewMode === 'columns'}
                  title="Colunas em cascata (Miller Columns)"
                  className={`h-6 w-6 rounded flex items-center justify-center transition-colors ${
                    viewMode === 'columns'
                      ? 'bg-white dark:bg-[#242731] text-slate-900 dark:text-slate-50 shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Columns3 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <ViewOptionsMenu
              viewMode={viewMode}
              density={density}
              detailsOpen={detailsOpen}
              groupBy={groupBy}
              zoomLevel={zoomLevel}
              allowColumnsView={activeSection === 'drive' && !isGlobalQuery && !activeZip}
              onChangeZoomLevel={(lvl) => setZoomLevel(lvl, true)}
              onChangeViewMode={onChangeViewMode}
              onChangeDensity={onChangeDensity}
              onChangeGroupBy={handleChangeGroupBy}
              onToggleDetails={onToggleDetails}
              openMode={openMode}
              onChangeOpenMode={handleChangeOpenMode}
            />

            {permissionMode === 'granted' && (
              <button
                type="button"
                onClick={onRefresh}
                className="h-7 w-7 rounded-md text-slate-600 dark:text-slate-300 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] inline-flex items-center justify-center transition-colors"
                title="Atualizar listagem do HD local"
                aria-label="Atualizar pasta"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                />
              </button>
            )}
          </div>
        </div>
        {/* Contextual Batch Action Bar */}
        {selectedPaths.size > 0 && (
          <div className="absolute inset-0 z-20 px-4 sm:px-6 ld-glass-selection-bar ld-animate-slide-down border-b flex items-center justify-between gap-3 min-w-0">
            <div className="flex items-center gap-3 shrink-0 text-xs font-medium text-blue-800 dark:text-blue-200">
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

            <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto [scrollbar-width:none] py-1">
              <button
                type="button"
                disabled={exportingZip}
                onClick={onBatchDownloadZip}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                {exportingZip ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Archive className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                )}
                <span>{exportingZip ? 'Compactando...' : 'Baixar .ZIP'}</span>
              </button>

              {canMergePdfs && canMutate && onBatchMergePdfs && (
                <button
                  type="button"
                  onClick={onBatchMergePdfs}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/60 whitespace-nowrap"
                >
                  <FileStack className="w-3.5 h-3.5" />
                  <span>Unir PDFs</span>
                </button>
              )}

              {uiProfile !== 'essential' && selectedDossierEntries.length >= 2 && onOpenPdfDossier && (
                <button
                  type="button"
                  onClick={() => onOpenPdfDossier(selectedDossierEntries)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  title="Montar dossiê PDF misto com os PDFs, imagens e textos selecionados"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Dossiê PDF</span>
                </button>
              )}

              {canBatchImagesToPdf && canMutate && onBatchImagesToPdf && (
                <button
                  type="button"
                  onClick={onBatchImagesToPdf}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  title="Gerar um PDF offline combinando as imagens selecionadas"
                >
                  <FileImage className="w-3.5 h-3.5" />
                  <span>Imagens → PDF</span>
                </button>
              )}

              {canBatchProcessImages && canMutate && onOpenBatchImageModal && (
                <button
                  type="button"
                  onClick={onOpenBatchImageModal}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 whitespace-nowrap"
                >
                  <ImageDown className="w-3.5 h-3.5" />
                  <span>Converter imagens</span>
                </button>
              )}

              {canBatchProcessVideos && canMutate && onOpenBatchVideoModal && (
                <button
                  type="button"
                  onClick={onOpenBatchVideoModal}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  title="Converter vídeos (.flv, .avi, .mkv, .wmv...) em lote para MP4 ou MP3"
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>Converter vídeos</span>
                </button>
              )}

              {selectedPaths.size === 1 && onQuickLookEntry && (() => {
                const singleEntry = entries.find((e) => e.kind === 'file' && selectedPaths.has(e.path));
                if (!singleEntry) return null;
                return (
                  <button
                    type="button"
                    onClick={() => onQuickLookEntry(singleEntry)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    title="Quick Look instantâneo (Espaço)"
                  >
                    <Eye className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span>Quick Look</span>
                  </button>
                );
              })()}

              {onOpenSideBySide && (() => {
                const selectedFiles = entries.filter(
                  (e) => e.kind === 'file' && selectedPaths.has(e.path)
                );
                if (selectedFiles.length !== 2) return null;
                return (
                  <button
                    type="button"
                    onClick={() => onOpenSideBySide(selectedFiles[0], selectedFiles[1])}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 whitespace-nowrap"
                    title="Abrir os 2 arquivos lado a lado para ler e editar ambos ao mesmo tempo"
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                    <span>Abrir lado a lado</span>
                  </button>
                );
              })()}

              {canCompareSelected && (
                <button
                  type="button"
                  onClick={onCompareSelected}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                >
                  <GitCompareArrows className="w-3.5 h-3.5" />
                  <span>Comparar 2 arquivos</span>
                </button>
              )}

              {uiProfile !== 'essential' && onOpenBatchMacro && (
                <button
                  type="button"
                  onClick={onOpenBatchMacro}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  title="Executar fluxo sequencial de ações em lote (otimizar, renomear, etiquetar, ZIP)"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Fluxo em lote</span>
                </button>
              )}

              {uiProfile !== 'essential' && onOpenIntegrityChecker && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenIntegrityChecker(
                      entries.filter((e) => e.kind === 'file' && selectedPaths.has(e.path))
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 whitespace-nowrap"
                  title="Gerar ou conferir hashes SHA-256 dos selecionados"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>SHA-256</span>
                </button>
              )}

              {onAddEntriesToShelf && (
                <button
                  type="button"
                  onClick={() => {
                    const list = entries.filter((e) => selectedPaths.has(e.path));
                    if (list.length > 0) onAddEntriesToShelf(list);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  title="Adicionar selecionados à prateleira persistente (para mover/copiar/compactar entre pastas)"
                >
                  <PackagePlus className="w-3.5 h-3.5" />
                  <span>Prateleira</span>
                </button>
              )}

              {onOpenPrivacySanitizer && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenPrivacySanitizer(
                      entries.filter((e) => e.kind === 'file' && selectedPaths.has(e.path))
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  title="Inspecionar e limpar metadados ocultos (EXIF, GPS, PDF, DOCX) dos selecionados"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Sanitizar</span>
                </button>
              )}

              {onOpenPhotoGallery &&
                entries.some(
                  (e) =>
                    e.kind === 'file' &&
                    selectedPaths.has(e.path) &&
                    isImageExtension(e.extension)
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      const firstImg = entries.find(
                        (e) =>
                          e.kind === 'file' &&
                          selectedPaths.has(e.path) &&
                          isImageExtension(e.extension)
                      );
                      onOpenPhotoGallery(firstImg?.path);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                    title="Abrir fotos selecionadas na galeria profissional (Lightbox / EXIF / antes e depois)"
                  >
                    <FileImage className="w-3.5 h-3.5" />
                    <span>Galeria</span>
                  </button>
                )}

              {canMutate && onOpenFolderOrganizer && (
                <button
                  type="button"
                  onClick={onOpenFolderOrganizer}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  title="Criar pastas por tipo e mover arquivos selecionados"
                >
                  <FolderTree className="w-3.5 h-3.5" />
                  <span>Organizar por tipo</span>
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
                  title="Mover, recortar ou copiar selecionados diretamente para outra pasta"
                >
                  <FolderInput className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Mover / copiar</span>
                </button>
              )}

              {onSendToDevice && (
                <button
                  type="button"
                  onClick={onSendToDevice}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  title="Mandar os selecionados para um celular ou tablet no mesmo Wi-Fi, por QR code"
                >
                  <Smartphone className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Enviar pelo Wi-Fi</span>
                </button>
              )}

              {onSendEntriesToGoogleDrive && (
                <button
                  type="button"
                  onClick={() => {
                    const picked = entries.filter((e) => selectedPaths.has(e.path));
                    if (picked.length > 0) onSendEntriesToGoogleDrive(picked);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 whitespace-nowrap"
                  title="Enviar arquivos ou pastas selecionados para o Google Drive (opcional)"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>Enviar ao Drive</span>
                </button>
              )}

              {canMutate && onBatchCutSelected && (
                <button
                  type="button"
                  onClick={onBatchCutSelected}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50 whitespace-nowrap"
                  title="Recortar selecionados para colar em outra pasta (Ctrl+X)"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Recortar</span>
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
      </div>


      {/* Windows 11 Explorer-style command bar: always visible, actions
          enable/disable with the selection (like Explorer's ribbon row). */}
      {activeSection !== 'trash' && (
        <div
          role="toolbar"
          aria-label="Barra de comandos"
          className="ld-bar-commands flex items-center gap-0.5 px-3 sm:px-4 py-1 border-b border-slate-200/70 dark:border-white/[0.06] bg-white/60 dark:bg-slate-900/40 shrink-0 overflow-x-auto [scrollbar-width:none]"
        >
          {(() => {
            const selected = entries.filter((e) => selectedPaths.has(e.path));
            const single = selected.length === 1 ? selected[0] : null;
            const btn =
              'inline-flex flex-col items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-40 disabled:cursor-not-allowed enabled:hover:bg-black/[0.06] dark:enabled:hover:bg-white/[0.08] text-slate-700 dark:text-slate-200 min-w-[3.5rem]';
            return (
              <>
                <button type="button" className={`${btn} !flex-row bg-blue-600 hover:!bg-blue-500 text-white shadow-sm disabled:bg-blue-600/50 px-4`} disabled={!canMutate || !onRequestNewFolder}
                  onClick={() => onRequestNewFolder?.()} title="Nova pasta (Ctrl+Shift+N)">
                  <Plus className="w-4 h-4" /><span>Novo</span><ChevronDown className="w-3.5 h-3.5 opacity-80" />
                </button>
                <span aria-hidden="true" className="w-px h-5 mx-1 bg-slate-200 dark:bg-white/10 shrink-0" />
                <button type="button" className={btn} disabled={!canMutate || selected.length === 0}
                  onClick={() => { if (single && onCopyOrCutEntry) onCopyOrCutEntry(single, 'cut'); else onBatchCutSelected?.(); }}
                  title="Recortar (Ctrl+X)">
                  <Scissors className="w-4 h-4" /><span>Cortar</span>
                </button>
                <button type="button" className={btn} disabled={selected.length === 0}
                  onClick={() => { if (single && onCopyOrCutEntry) onCopyOrCutEntry(single, 'copy'); else onBatchMoveCopy(); }}
                  title="Copiar (Ctrl+C)">
                  <Copy className="w-4 h-4" /><span>Copiar</span>
                </button>
                <button type="button" className={btn} disabled={!canMutate || !clipboardInfo || clipboardInfo.count === 0}
                  onClick={() => onPasteClipboard?.()} title="Colar (Ctrl+V)">
                  <ClipboardPaste className="w-4 h-4" /><span>Colar</span>
                </button>
                <button type="button" className={btn} disabled={!canMutate || !single}
                  onClick={() => single && onRenameEntry(single)} title="Renomear (F2)">
                  <Pencil className="w-4 h-4" /><span>Renomear</span>
                </button>
                <button type="button" className={btn} disabled={selected.length === 0 || !onSendToDevice}
                  onClick={() => onSendToDevice?.()} title="Compartilhar com celular/PC na rede">
                  <Share2 className="w-4 h-4" /><span>Compartilhar</span>
                </button>
                <button type="button" className={`${btn} !text-red-500 enabled:hover:bg-red-50 dark:enabled:hover:bg-red-950/40`}
                  disabled={!canMutate || selected.length === 0}
                  onClick={onBatchDelete} title="Excluir (Delete)">
                  <Trash2 className="w-4 h-4" /><span>Excluir</span>
                </button>
                <span aria-hidden="true" className="w-px h-5 mx-1 bg-slate-200 dark:bg-white/10 shrink-0" />
                <details className="relative shrink-0">
                  <summary className={`${btn} list-none cursor-pointer [&::-webkit-details-marker]:hidden`} title="Ordenar itens">
                    <ArrowUpDown className="w-4 h-4" /><span>Ordenar</span>
                  </summary>
                  <div className="absolute left-0 top-full mt-1 z-40 min-w-44 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#1b1f2a] shadow-xl py-1 text-xs">
                    {([['name','Nome'],['lastModified','Modificação'],['size','Tamanho'],['category','Tipo']] as [SortField,string][]).map(([field,label]) => (
                      <button key={field} type="button" onClick={() => onChangeSortField(field)}
                        className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                        <span>{label}</span>{sortField === field && <Check className="w-3.5 h-3.5 text-blue-500" />}
                      </button>
                    ))}
                    <button type="button" onClick={onToggleSortDirection}
                      className="w-full px-3 py-2 text-left border-t border-slate-200/70 dark:border-white/[0.07] hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                      {sortDirection === 'asc' ? 'Crescente ↑' : 'Decrescente ↓'}
                    </button>
                  </div>
                </details>
                <details className="relative shrink-0">
                  <summary className={`${btn} list-none cursor-pointer [&::-webkit-details-marker]:hidden`} title="Modo de exibição">
                    <Eye className="w-4 h-4" /><span>Exibir</span>
                  </summary>
                  <div className="absolute left-0 top-full mt-1 z-40 min-w-44 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#1b1f2a] shadow-xl py-1 text-xs">
                    {([['grid','Ícones grandes'],['list','Detalhes'],['columns','Colunas']] as [ViewMode,string][]).map(([mode,label]) => (
                      <button key={mode} type="button" onClick={() => onChangeViewMode(mode)}
                        className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                        <span>{label}</span>{viewMode === mode && <Check className="w-3.5 h-3.5 text-blue-500" />}
                      </button>
                    ))}
                  </div>
                </details>
                <details className="relative shrink-0">
                  <summary className={`${btn} list-none cursor-pointer [&::-webkit-details-marker]:hidden`} title="Mais ações e ferramentas">
                    <MoreHorizontal className="w-4 h-4" /><span className="sr-only">Mais</span>
                  </summary>
                  <div className="absolute right-0 top-full mt-1 z-40 min-w-52 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#1b1f2a] shadow-xl py-1 text-xs">
                    <button type="button" onClick={onRefresh} className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">Atualizar pasta</button>
                    <button type="button" onClick={onToggleSelectAll} className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">Selecionar tudo</button>
                    {onOpenFolderOrganizer && <button type="button" onClick={onOpenFolderOrganizer} className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">Organizador de pastas</button>}
                    {onOpenStorageAnalyzer && <button type="button" onClick={onOpenStorageAnalyzer} className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">Analisar armazenamento</button>}
                    <button type="button" onClick={onBatchDownloadZip} disabled={selected.length === 0} className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200 disabled:opacity-40">Baixar selecionados (.zip)</button>
                    <button type="button" onClick={onBatchFavorite} disabled={selected.length === 0} className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200 disabled:opacity-40">Favoritar selecionados</button>
                  </div>
                </details>
                <button type="button" className={btn} aria-pressed={detailsOpen}
                  onClick={onToggleDetails} title="Painel de detalhes/prévia">
                  <PanelRight className="w-4 h-4" /><span>Detalhes</span>
                </button>
              </>
            );
          })()}
          {commandBarExtra && (
            <div className="ml-auto flex items-center shrink-0 pl-3">{commandBarExtra}</div>
          )}
        </div>
      )}

      {/* Discreet 1-click Organize Suggestion or Active Visual Grouping Strip */}
      {activeSection !== 'trash' &&
        (groupBy !== 'none' ||
          (canMutate &&
            activeSection === 'drive' &&
            Boolean(onOpenFolderOrganizer) &&
            folderClutter.isCluttered &&
            !dismissedClutterPaths.has(currentPath) &&
            !searchQuery.trim())) && (
          <div className="px-4 sm:px-6 py-1.5 bg-blue-50/50 dark:bg-blue-950/25 border-b border-blue-200/60 dark:border-blue-900/40 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {canMutate &&
                activeSection === 'drive' &&
                onOpenFolderOrganizer &&
                folderClutter.isCluttered &&
                !dismissedClutterPaths.has(currentPath) &&
                !searchQuery.trim() && (
                  <div className="flex items-center gap-2 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="text-slate-700 dark:text-slate-200 truncate">
                      <strong>{folderClutter.looseFileCount} arquivos soltos</strong>{' '}
                      de {folderClutter.distinctTypeCount} tipos (
                      {folderClutter.topTypes.join(', ')}) nesta pasta.
                    </span>
                    <button
                      type="button"
                      onClick={onOpenFolderOrganizer}
                      className="px-2.5 py-0.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium text-[11px] shrink-0 transition-colors"
                    >
                      Organizar
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDismissedClutterPaths((prev) => {
                          const next = new Set(prev);
                          next.add(currentPath);
                          return next;
                        })
                      }
                      className="p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      title="Ocultar sugestão nesta pasta"
                      aria-label="Ocultar sugestão"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
            </div>

            {groupBy !== 'none' && (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[11px] text-blue-700 dark:text-blue-300 font-medium">
                  Agrupado por:{' '}
                  {groupBy === 'type'
                    ? 'Tipo'
                    : groupBy === 'date'
                      ? 'Data'
                      : groupBy === 'size'
                        ? 'Tamanho'
                        : groupBy === 'extension'
                          ? 'Extensão'
                          : 'Etiqueta'}{' '}
                  ({visualGroups.length})
                </span>
                <button
                  type="button"
                  onClick={() => handleChangeGroupBy('none')}
                  className="px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                >
                  Desagrupar
                </button>
              </div>
            )}
          </div>
        )}

      {/* Collapsible Combinable Advanced Filters Bar */}
      {(filtersOpen || hasAdvancedFilters) &&
        advancedFilters &&
        onChangeAdvancedFilters &&
        activeSection !== 'trash' && (
          <div className="px-4 sm:px-6 py-2.5 bg-slate-50/90 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={advancedFilters.sizeRange}
                onChange={(e) =>
                  onChangeAdvancedFilters({
                    ...advancedFilters,
                    sizeRange: e.target.value as SizeFilterRange,
                  })
                }
                aria-label="Filtrar por tamanho"
                className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="any">Tamanho: qualquer</option>
                <option value="small">Menor que 1 MB</option>
                <option value="medium">1 MB a 10 MB</option>
                <option value="large">10 MB a 100 MB</option>
                <option value="huge">Maior que 100 MB</option>
              </select>

              <select
                value={advancedFilters.dateRange}
                onChange={(e) =>
                  onChangeAdvancedFilters({
                    ...advancedFilters,
                    dateRange: e.target.value as DateFilterRange,
                  })
                }
                aria-label="Filtrar por data de modificação"
                className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="any">Data: qualquer</option>
                <option value="today">Últimas 24h</option>
                <option value="week">Últimos 7 dias</option>
                <option value="month">Últimos 30 dias</option>
                <option value="year">Último ano</option>
              </select>

              <input
                type="text"
                value={advancedFilters.extension}
                onChange={(e) =>
                  onChangeAdvancedFilters({
                    ...advancedFilters,
                    extension: e.target.value,
                  })
                }
                placeholder="Extensão (ex: pdf, png)"
                className="h-8 w-40 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              <div className="ml-auto flex items-center gap-1.5">
                {hasAdvancedFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setTagFilterQuery('');
                      onChangeAdvancedFilters({
                        sizeRange: 'any',
                        dateRange: 'any',
                        extension: '',
                        tagIds: [],
                        tagMatchMode: 'all',
                      });
                    }}
                    className="h-8 px-2.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Limpar filtros
                  </button>
                )}

                {onSaveSmartFolder &&
                  (savingSmartFolder ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const trimmed = smartFolderName.trim();
                        if (!trimmed) return;
                        onSaveSmartFolder(trimmed);
                        setSmartFolderName('');
                        setSavingSmartFolder(false);
                      }}
                      className="flex items-center gap-1"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={smartFolderName}
                        onChange={(e) => setSmartFolderName(e.target.value)}
                        placeholder="Nome da pasta inteligente..."
                        className="h-8 w-44 px-2.5 text-xs rounded-lg border border-blue-400 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!smartFolderName.trim()}
                        className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium"
                      >
                        Salvar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSavingSmartFolder(false);
                          setSmartFolderName('');
                        }}
                        className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 inline-flex items-center justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSavingSmartFolder(true)}
                      className="h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      <span>Salvar pasta inteligente</span>
                    </button>
                  ))}
              </div>
            </div>

            {/* Multi-tag simultaneous filter bar */}
            {tags.length > 0 && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0">
                  <Tag className="w-3.5 h-3.5 text-slate-400" />
                  <span>Múltiplas tags:</span>
                </div>

                <select
                  value={advancedFilters.tagMatchMode ?? 'all'}
                  onChange={(e) =>
                    onChangeAdvancedFilters({
                      ...advancedFilters,
                      tagMatchMode: e.target.value as TagMatchMode,
                    })
                  }
                  aria-label="Correspondência de múltiplas tags"
                  className="h-7 px-2 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0"
                  title="Define se o arquivo precisa ter todas as tags selecionadas simultaneamente ou qualquer uma delas"
                >
                  <option value="all">Todas simultaneamente (E)</option>
                  <option value="any">Qualquer uma (OU)</option>
                </select>

                {tags.length > 5 && (
                  <input
                    type="text"
                    value={tagFilterQuery}
                    onChange={(e) => setTagFilterQuery(e.target.value)}
                    placeholder="Buscar tag..."
                    aria-label="Filtrar lista de tags disponíveis"
                    className="h-7 w-28 px-2 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                )}

                <div
                  className="flex items-center gap-1.5 flex-wrap"
                  role="group"
                  aria-label="Selecionar múltiplas tags para pesquisar"
                >
                  {tags
                    .filter((tag) =>
                      tagFilterQuery.trim()
                        ? tag.name
                            .toLowerCase()
                            .includes(tagFilterQuery.trim().toLowerCase())
                        : true
                    )
                    .map((tag) => {
                      const selected = advancedFilters.tagIds.includes(tag.id);
                      return (
                        <button
                          key={tag.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            const nextTagIds = selected
                              ? advancedFilters.tagIds.filter((id) => id !== tag.id)
                              : [...advancedFilters.tagIds, tag.id];
                            onChangeAdvancedFilters({
                              ...advancedFilters,
                              tagIds: nextTagIds,
                            });
                          }}
                          className={`h-7 px-2 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                            selected
                              ? 'border-blue-500 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-200'
                              : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: tag.color }}
                          />
                          <span>{tag.name}</span>
                          {selected && <Check className="w-3 h-3 shrink-0" />}
                        </button>
                      );
                    })}
                </div>

                {advancedFilters.tagIds.length > 0 && (
                  <div className="flex items-center gap-2 ml-auto text-[11px] shrink-0">
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {advancedFilters.tagIds.length}{' '}
                      {advancedFilters.tagIds.length === 1
                        ? 'tag selecionada'
                        : (advancedFilters.tagMatchMode ?? 'all') === 'all'
                          ? 'tags simultâneas'
                          : 'tags (qualquer)'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeAdvancedFilters({
                          ...advancedFilters,
                          tagIds: [],
                        })
                      }
                      className="font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 whitespace-nowrap"
                    >
                      Limpar tags
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}


      {/* Protected Folder Unlocked Session Notice */}
      {activeProtectedFolderPath && activeSection === 'drive' && (
        <div className="px-4 sm:px-6 py-2 bg-amber-50/80 dark:bg-amber-950/35 border-b border-amber-200/80 dark:border-amber-900/60 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 min-w-0">
            <LockOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="truncate">
              Pasta protegida por senha{' '}
              <strong className="font-semibold">
                /{activeProtectedFolderPath}
              </strong>{' '}
              (desbloqueada nesta sessão).
            </span>
          </div>
          {onRelockFolder && (
            <button
              type="button"
              onClick={() => onRelockFolder(activeProtectedFolderPath)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold transition-colors whitespace-nowrap"
            >
              <Lock className="w-3 h-3" />
              <span>Bloquear agora</span>
            </button>
          )}
        </div>
      )}

      {/* Folder title row (mockup): name, item count, sort, view toggle */}
      {activeSection !== 'trash' && (
        <div className="flex items-center gap-3 px-4 sm:px-6 pt-4 pb-1 shrink-0">
          <h2 className="text-[22px] font-semibold text-slate-900 dark:text-slate-50 truncate">
            {currentPath ? currentPath.split('/').filter(Boolean).pop() : rootName || 'Arquivos'}
          </h2>
          <span className="ml-auto text-[13px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            {entries.length} {entries.length === 1 ? 'item' : 'itens'}
          </span>
          <label className="hidden sm:flex items-center gap-1.5 text-[13px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
            Classificar:
            <select
              value={sortField}
              onChange={(e) => onChangeSortField(e.target.value as SortField)}
              className="bg-transparent font-medium text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
              aria-label="Classificar itens"
            >
              <option value="name">Nome</option>
              <option value="lastModified">Modificação</option>
              <option value="size">Tamanho</option>
              <option value="category">Tipo</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => onChangeViewMode(viewMode === 'grid' ? 'list' : 'grid')}
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
            title={viewMode === 'grid' ? 'Exibir como lista detalhada' : 'Exibir como ícones grandes'}
            aria-label="Alternar visualização"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main virtualized file viewport */}
      <div
        ref={viewportContainerRef}
        onMouseDown={handleViewportMouseDown}
        className="relative z-0 flex-1 min-h-0 flex flex-col px-4 sm:px-6 pt-3 pb-2"
      >
        <MotionConfig reducedMotion="user">
          <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 flex flex-col w-full">
        {activeSection === 'trash' ? (
          <div className="flex-1 min-h-0 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-300 shrink-0">
              <span>
                Arquivos movidos para a lixeira local (<span className="font-mono">.localdrive_trash</span>) podem ser pré-visualizados, restaurados ou removidos definitivamente do disco.
              </span>
              {trashItems.length > 0 && canMutate && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {onCleanOldTrash && (
                    <>
                      <button
                        type="button"
                        onClick={() => onCleanOldTrash(7)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                        title="Remover permanentemente itens na lixeira há mais de 7 dias"
                      >
                        <History className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        <span>Limpar &gt; 7 dias</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCleanOldTrash(30)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                        title="Remover permanentemente itens na lixeira há mais de 30 dias"
                      >
                        <History className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        <span>Limpar &gt; 30 dias</span>
                      </button>
                    </>
                  )}
                  {onEmptyTrash && (
                    <button
                      type="button"
                      onClick={onEmptyTrash}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Esvaziar lixeira</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {trashItems.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-20 text-center">
                <Trash2 className="w-10 h-10 text-slate-300 dark:text-slate-700 mb-3" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  A lixeira local está vazia
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                  Itens movidos para a lixeira aparecem aqui antes da exclusão definitiva do HD.
                </p>
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <MotionConfig reducedMotion="user">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {trashItems.map((item) => {
                      const { category } = classifyFile(item.originalName, item.kind);
                      const ext = item.originalName.includes('.')
                        ? item.originalName.split('.').pop()?.toLowerCase() ?? ''
                        : '';
                      return (
                        <motion.div
                          key={item.id}
                          layout="position"
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{
                            opacity: 0,
                            x: -20,
                            scale: 0.98,
                            transition: { duration: 0.16, ease: EASE_IN_EXIT },
                          }}
                          transition={{
                            duration: 0.18,
                            ease: EASE_OUT_EXPO,
                            layout: { duration: 0.2, ease: EASE_OUT_EXPO },
                          }}
                          className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <FileTypeIcon
                              category={category}
                              extension={ext}
                              className="w-5 h-5"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                {item.originalName}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
                                Origem:{' '}
                                <span className="font-mono">
                                  {item.originalParentPath ? `/${item.originalParentPath}` : 'Raiz'}
                                </span>{' '}
                                · Removido em {formatDate(item.deletedAt)}
                                {item.kind === 'file' ? ` · ${formatBytes(item.size)}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.kind === 'file' && onPreviewTrashItem && (
                              <button
                                type="button"
                                onClick={() => onPreviewTrashItem(item)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                                title="Abrir pré-visualização antes de restaurar ou excluir"
                              >
                                <Eye className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                                <span>Pré-visualizar</span>
                              </button>
                            )}
                            {canMutate && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onRestoreTrashItem?.(item)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Restaurar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onPermanentDeleteTrashItem?.(item)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Excluir</span>
                                </button>
                              </>
                            )}
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </MotionConfig>
              </div>
            )}
          </div>
        ) : loading && entries.length === 0 ? (
          <div className="flex-1 overflow-hidden py-3" aria-busy="true" aria-label="Carregando pasta local">
            {viewMode === 'list' ? (
              <div className="space-y-1.5">
                {Array.from({ length: 10 }).map((_, idx) => (
                  <div
                    key={idx}
                    className={`flex items-center gap-3 px-3 rounded-lg border border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-800/35 animate-pulse ${
                      density === 'compact' ? 'h-9' : 'h-11'
                    }`}
                  >
                    <div className="w-4 h-4 rounded bg-slate-200 dark:bg-slate-700/70 shrink-0" />
                    <div className="w-5 h-5 rounded bg-slate-200 dark:bg-slate-700/70 shrink-0" />
                    <div
                      className="h-3 rounded bg-slate-200 dark:bg-slate-700/70"
                      style={{ width: `${32 + ((idx * 17) % 34)}%` }}
                    />
                    <div className="ml-auto hidden sm:block w-16 h-2.5 rounded bg-slate-200/80 dark:bg-slate-700/50" />
                    <div className="hidden md:block w-24 h-2.5 rounded bg-slate-200/80 dark:bg-slate-700/50" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/35 p-3 animate-pulse space-y-3"
                  >
                    <div
                      className={`w-full rounded-lg bg-slate-200/80 dark:bg-slate-700/60 ${
                        density === 'compact' ? 'h-24' : 'h-32'
                      }`}
                    />
                    <div className="space-y-1.5">
                      <div className="h-3 w-3/4 rounded bg-slate-200 dark:bg-slate-700/70" />
                      <div className="h-2.5 w-1/2 rounded bg-slate-200/80 dark:bg-slate-700/50" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : effectiveEntries.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center py-16 text-center px-4">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-center mb-3.5">
              {activeZip ? (
                <Archive className="w-6 h-6 text-amber-500" />
              ) : isGlobalQuery ? (
                <Search className="w-5 h-5 text-slate-400 dark:text-slate-500" />
              ) : (
                <FolderOpen className="w-6 h-6 text-slate-400 dark:text-slate-500" />
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {activeZip
                ? 'Esta pasta do ZIP está vazia'
                : isGlobalQuery
                  ? 'Nenhum arquivo encontrado'
                  : 'Esta pasta está vazia'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm leading-relaxed">
              {isGlobalQuery
                ? searchMode === 'content' && searchQuery.trim().length === 1
                  ? 'Digite pelo menos 2 caracteres para buscar dentro do conteúdo dos arquivos.'
                  : 'Nenhum item corresponde ao filtro ou termo de busca atual.'
                : 'Arraste arquivos do seu computador para cá ou comece criando um item diretamente no disco local.'}
            </p>
            {isGlobalQuery ? (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {searchMode === 'name' &&
                  searchQuery.trim().length >= 2 &&
                  onSwitchToContentSearch && (
                    <button
                      type="button"
                      onClick={onSwitchToContentSearch}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Buscar dentro do conteúdo dos arquivos</span>
                    </button>
                  )}
                <button
                  type="button"
                  onClick={onClearSearchAndFilter}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  Limpar filtros
                </button>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {canMutate && onRequestNewFolder && (
                  <button
                    type="button"
                    onClick={onRequestNewFolder}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <FolderPlus className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span>Nova pasta</span>
                  </button>
                )}
                {canMutate && onRequestNewFile && (
                  <button
                    type="button"
                    onClick={() => onRequestNewFile('docx', 'blank')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <FilePlus2 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span>Novo documento</span>
                  </button>
                )}
                {canMutate && onRequestUploadFiles && (
                  <button
                    type="button"
                    onClick={onRequestUploadFiles}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Importar arquivos</span>
                  </button>
                )}
                {(canGoBack || canGoUp) && (
                  <button
                    type="button"
                    onClick={() => (canGoBack ? onGoBack?.() : onGoUp?.())}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Voltar</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : viewMode === 'columns' && activeSection === 'drive' && !isGlobalQuery && !activeZip ? (
          <MillerColumnsView
            rootName={rootName}
            currentPath={currentPath}
            currentEntries={entries}
            indexedEntries={indexedEntries}
            workspaceKey={workspaceKey}
            folderColors={folderColors}
            folderSizeMap={mergedFolderSizeMap}
            focusedEntryPath={focusedEntryPath}
            selectedPaths={selectedPaths}
            canMutate={canMutate}
            onNavigatePath={onNavigatePath}
            onFocusEntry={(entry) => onFocusEntry(entry)}
            onOpenEntry={handleOpenEntryInternal}
            onQuickLookEntry={onQuickLookEntry}
            onDownloadEntry={onDownloadEntry}
            onRenameEntry={onRenameEntry}
            onDeleteEntry={onDeleteEntry}
            onContextMenuEntry={handleItemContextMenu}
            onBrowseZipEntry={(entry) => void handleBrowseZipEntry(entry)}
          />
        ) : viewMode === 'list' ? (
          /* VIRTUALIZED LIST VIEW */
          <div className="flex-1 min-h-0 flex flex-col">
            {activeZip && (
              <div className="mb-1.5 px-3 py-1.5 rounded-lg border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/75 dark:bg-amber-500/[0.07] flex items-center justify-between gap-2 text-xs shrink-0">
                <div className="flex items-center gap-2 min-w-0 text-amber-900 dark:text-amber-200">
                  <Archive className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="font-medium truncate">
                    Explorando arquivo ZIP: {activeZip.loaded.archiveName}
                  </span>
                  <span className="hidden sm:inline text-[11px] text-amber-700/80 dark:text-amber-300/75 tabular-nums">
                    · {activeZip.loaded.totalFiles} arquivos ({formatBytes(activeZip.loaded.totalBytes)})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={zipExtracting}
                    onClick={() => void handleExtractActiveZip()}
                    className="h-7 px-2.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium inline-flex items-center gap-1.5 disabled:opacity-60 transition-colors"
                  >
                    {zipExtracting ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <FolderOutput className="w-3 h-3" />
                    )}
                    <span>
                      {selectedPaths.size > 0 ? `Extrair (${selectedPaths.size})` : 'Extrair pasta atual'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveZip(null)}
                    className="h-7 px-2 rounded-md border border-amber-300/80 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-500/15 text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
                  >
                    <X className="w-3 h-3" />
                    <span>Sair do ZIP</span>
                  </button>
                </div>
              </div>
            )}
            {/* Sticky clickable sortable column header aligned with virtualized rows */}
            <div className="flex items-center h-7 bg-[#f4f5f8] dark:bg-[#15171d] border-b border-slate-200/90 dark:border-white/[0.08] text-[11.5px] font-medium text-slate-500 dark:text-slate-400 shrink-0 select-none">
              <div className="pl-2 pr-1 w-9 shrink-0">
                <button
                  type="button"
                  onClick={onToggleSelectAll}
                  className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                    allSelected || selectedPaths.size > 0
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'border-slate-300 dark:border-slate-600 hover:border-blue-500'
                  }`}
                  title={
                    allSelected
                      ? 'Desmarcar todos os itens'
                      : 'Selecionar todos os itens desta lista (Ctrl+A)'
                  }
                  aria-label={
                    allSelected
                      ? 'Desmarcar todos os itens'
                      : 'Selecionar todos os itens'
                  }
                >
                  {allSelected ? (
                    <Check className="w-3 h-3" />
                  ) : selectedPaths.size > 0 ? (
                    <Minus className="w-3 h-3" />
                  ) : null}
                </button>
              </div>
              <div className="flex-1 min-w-0 pl-2 pr-4">
                <button
                  type="button"
                  onClick={() => onColumnSort('name')}
                  className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors ${
                    sortField === 'name'
                      ? 'text-slate-900 dark:text-slate-100 font-semibold'
                      : ''
                  }`}
                >
                  <span>Nome</span>
                  {sortField === 'name' &&
                    (sortDirection === 'asc' ? (
                      <ArrowUp className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    ) : (
                      <ArrowDown className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    ))}
                </button>
              </div>
              <div className="w-36 px-3 hidden md:block shrink-0">
                <button
                  type="button"
                  onClick={() => onColumnSort('category')}
                  className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors ${
                    sortField === 'category'
                      ? 'text-slate-900 dark:text-slate-100 font-semibold'
                      : ''
                  }`}
                >
                  <span>Tipo</span>
                  {sortField === 'category' &&
                    (sortDirection === 'asc' ? (
                      <ArrowUp className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    ) : (
                      <ArrowDown className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    ))}
                </button>
              </div>
              <div className="w-40 px-3 hidden sm:block shrink-0">
                <button
                  type="button"
                  onClick={() => onColumnSort('lastModified')}
                  className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors ${
                    sortField === 'lastModified'
                      ? 'text-slate-900 dark:text-slate-100 font-semibold'
                      : ''
                  }`}
                >
                  <span>Última modificação</span>
                  {sortField === 'lastModified' &&
                    (sortDirection === 'asc' ? (
                      <ArrowUp className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    ) : (
                      <ArrowDown className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    ))}
                </button>
              </div>
              <div className="w-24 px-3 text-right hidden sm:block shrink-0">
                <button
                  type="button"
                  onClick={() => onColumnSort('size')}
                  className={`inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors ${
                    sortField === 'size'
                      ? 'text-slate-900 dark:text-slate-100 font-semibold'
                      : ''
                  }`}
                >
                  {sortField === 'size' &&
                    (sortDirection === 'asc' ? (
                      <ArrowUp className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    ) : (
                      <ArrowDown className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    ))}
                  <span>Tamanho</span>
                </button>
              </div>
              <div className="pl-2 pr-1 w-28 text-right shrink-0 flex items-center justify-end gap-1.5">
                {canMutate && entries.length > 0 && onMoveAllCurrentEntries && (
                  <button
                    type="button"
                    onClick={onMoveAllCurrentEntries}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
                    title="Mover, recortar ou copiar todos os itens desta pasta para outra pasta"
                  >
                    <FolderInput className="w-3 h-3" />
                    <span className="hidden lg:inline">Mover</span>
                  </button>
                )}
                <span>Ações</span>
              </div>
            </div>

            <MotionConfig reducedMotion="user">
              {groupBy !== 'none' ? (
                <div
                  ref={animatedScrollRef}
                  className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
                  onScroll={() => {
                    if (floatingMenu) setFloatingMenu(null);
                  }}
                >
                  <div className="w-full pb-24">
                    {visualGroups.map((group) => {
                      const collapsed = collapsedVisualGroups.has(group.key);
                      return (
                        <div key={group.key} className="mb-1">
                          <button
                            type="button"
                            onClick={() => toggleVisualGroupCollapsed(group.key)}
                            className="w-full sticky top-0 z-10 flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800/80 transition-colors"
                          >
                            <span className="inline-flex items-center gap-1.5 truncate">
                              {collapsed ? (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              <span className="truncate">{group.label}</span>
                            </span>
                            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {group.entries.length}{' '}
                              {group.entries.length === 1 ? 'item' : 'itens'}
                              {group.totalBytes > 0
                                ? ` · ${formatBytes(group.totalBytes)}`
                                : ''}
                            </span>
                          </button>
                          {!collapsed && (
                            <div>
                              {group.entries.map((entry, idx) => {
                                const isDropTarget =
                                  entry.kind === 'directory' &&
                                  dropTarget?.path === entry.path;
                                const contentHit =
                                  searchMode === 'content'
                                    ? contentHitMap.get(entry.path)
                                    : undefined;
                                const rowHeightPx = getDirectListRowHeightPx(
                                  zoomLevel,
                                  density,
                                  Boolean(contentHit),
                                  Boolean(isGlobalQuery && entry.parentPath)
                                );
                                return (
                                  <div
                                    key={entry.path}
                                    style={{ height: rowHeightPx }}
                                    className="w-full"
                                  >
                                    <FileExplorerItem
                                      videoProgress={videoProgressByPath?.get(entry.path)}
                                      entry={entry}
                                      workspaceKey={workspaceKey}
                                      variant="list"
                                      density={density}
                                      zoomLevel={zoomLevel}
                                      folderColor={
                                        entry.kind === 'directory'
                                          ? folderColors[
                                              makeLocalFolderColorKey(
                                                workspaceKey,
                                                entry.path
                                              )
                                            ] ?? null
                                          : null
                                      }
                                      folderSizeInfo={
                                        entry.kind === 'directory'
                                          ? mergedFolderSizeMap.get(entry.path)
                                          : undefined
                                      }
                                      maxSiblingFolderBytes={maxSiblingFolderBytes}
                                      isEvenRow={idx % 2 === 1}
                                      isFavorite={favorites.has(entry.path)}
                                      isSelected={selectedPaths.has(entry.path)}
                                      isFocused={focusedEntryPath === entry.path}
                                      isDragging={draggedPathSet.has(entry.path)}
                                      isTransferring={transferringPath === entry.path}
                                      isDropTarget={isDropTarget}
                                      isCopyDrag={isCopyDrag}
                                      canMutate={canMutate}
                                      isGlobalQuery={isGlobalQuery}
                                      isMenuOpen={
                                        floatingMenu?.kind === 'item' &&
                                        floatingMenu.entry.path === entry.path
                                      }
                                      folderLockState={
                                        entry.kind === 'directory' &&
                                        lockedFolderPaths?.has(entry.path)
                                          ? unlockedFolderPaths?.has(entry.path)
                                            ? 'unlocked'
                                            : 'locked'
                                          : null
                                      }
                                      entryMeta={annotationsMap[entry.path]}
                                      tagById={tagById}
                                      contentHit={contentHit}
                                      searchQuery={searchQuery}
                                      onItemClick={handleItemClick}
                                      onContextMenu={handleItemContextMenu}
                                      onOpenEntry={handleItemDoubleOpen}
                                      onToggleSelect={onToggleSelectEntry}
                                      onFocusEntry={onFocusEntry}
                                      onToggleFavorite={onToggleFavorite}
                                      onOpenMenu={handleOpenMenu}
                                      onDragStart={handleDragStart}
                                      onDragEnd={handleDragEnd}
                                      onTargetDragOver={handleTargetDragOver}
                                      onTargetDragLeave={handleTargetDragLeave}
                                      onTargetDrop={handleTargetDrop}
                                    />
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : useAnimatedDirectList ? (
                <div
                  ref={animatedScrollRef}
                  className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
                  onScroll={() => {
                    if (floatingMenu) setFloatingMenu(null);
                  }}
                >
                  <div key={navMotionKey} className="w-full">
                    <AnimatePresence mode="popLayout" initial={false}>
                      {listRows.map((row, idx) => {
                        if (row.type === 'section-header') {
                          return (
                            <div
                              key={row.id}
                              className={`flex items-end px-3 pb-1.5 ${
                                row.isSecond
                                  ? 'pt-4 mt-1 border-t border-slate-200/70 dark:border-slate-800/80'
                                  : 'pt-2'
                              }`}
                            >
                              <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                                {row.title}{' '}
                                <span className="font-normal opacity-75">
                                  · {row.count}
                                </span>
                              </h2>
                            </div>
                          );
                        }

                        const entry = row.entry;
                        const isDropTarget =
                          entry.kind === 'directory' &&
                          dropTarget?.path === entry.path;
                        const contentHit =
                          searchMode === 'content'
                            ? contentHitMap.get(entry.path)
                            : undefined;
                        const rowHeightPx = getDirectListRowHeightPx(
                          zoomLevel,
                          density,
                          Boolean(contentHit),
                          Boolean(isGlobalQuery && entry.parentPath)
                        );

                        return (
                          <motion.div
                            key={entry.path}
                            layout="position"
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{
                              opacity: 0,
                              x: -22,
                              scale: 0.98,
                              transition: { duration: 0.16, ease: EASE_IN_EXIT },
                            }}
                            transition={{
                              duration: 0.18,
                              delay: Math.min(idx, 12) * 0.012,
                              ease: EASE_OUT_EXPO,
                              layout: { duration: 0.2, ease: EASE_OUT_EXPO },
                            }}
                            style={{ height: rowHeightPx }}
                            className="w-full"
                          >
                            <FileExplorerItem
                              videoProgress={videoProgressByPath?.get(entry.path)}
                              entry={entry}
                              workspaceKey={workspaceKey}
                              variant="list"
                              density={density}
                              zoomLevel={zoomLevel}
                              folderColor={
                                entry.kind === 'directory'
                                  ? folderColors[
                                      makeLocalFolderColorKey(
                                        workspaceKey,
                                        entry.path
                                      )
                                    ] ?? null
                                  : null
                              }
                              folderSizeInfo={
                                entry.kind === 'directory'
                                  ? mergedFolderSizeMap.get(entry.path)
                                  : undefined
                              }
                              maxSiblingFolderBytes={maxSiblingFolderBytes}
                              isEvenRow={row.rowIndexInSection % 2 === 1}
                              isFavorite={favorites.has(entry.path)}
                              isSelected={selectedPaths.has(entry.path)}
                              isFocused={focusedEntryPath === entry.path}
                              isDragging={draggedPathSet.has(entry.path)}
                              isTransferring={transferringPath === entry.path}
                              isDropTarget={isDropTarget}
                              isCopyDrag={isCopyDrag}
                              canMutate={canMutate}
                              isGlobalQuery={isGlobalQuery}
                              isMenuOpen={
                                floatingMenu?.kind === 'item' &&
                                floatingMenu.entry.path === entry.path
                              }
                              folderLockState={
                                entry.kind === 'directory' &&
                                lockedFolderPaths?.has(entry.path)
                                  ? unlockedFolderPaths?.has(entry.path)
                                    ? 'unlocked'
                                    : 'locked'
                                  : null
                              }
                              entryMeta={annotationsMap[entry.path]}
                              tagById={tagById}
                              contentHit={contentHit}
                              searchQuery={searchQuery}
                              onItemClick={handleItemClick}
                              onContextMenu={handleItemContextMenu}
                              onOpenEntry={handleItemDoubleOpen}
                              onToggleSelect={onToggleSelectEntry}
                              onFocusEntry={onFocusEntry}
                              onToggleFavorite={onToggleFavorite}
                              onOpenMenu={handleOpenMenu}
                              onDragStart={handleDragStart}
                              onDragEnd={handleDragEnd}
                              onTargetDragOver={handleTargetDragOver}
                              onTargetDragLeave={handleTargetDragLeave}
                              onTargetDrop={handleTargetDrop}
                            />
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                    <div className="h-28 w-full" aria-hidden="true" />
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-0">
                  <VirtualList
                    listRef={listRef}
                    className="h-full w-full"
                    defaultHeight={520}
                    rowCount={listRows.length + 1}
                    rowHeight={getListRowHeight}
                    rowKey={getListRowKey}
                    rowComponent={VirtualizedListRow}
                    rowProps={listRowProps}
                    overscanCount={6}
                    onScroll={() => {
                      if (floatingMenu) setFloatingMenu(null);
                    }}
                  />
                </div>
              )}
            </MotionConfig>
          </div>
        ) : (
          /* GRID VIEW (Animated AnimatePresence for <=160 items, Virtualized for massive folders) */
          <div className="flex-1 min-h-0 flex flex-col">
            {activeZip && (
              <div className="mb-1.5 px-3 py-1.5 rounded-lg border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/75 dark:bg-amber-500/[0.07] flex items-center justify-between gap-2 text-xs shrink-0">
                <div className="flex items-center gap-2 min-w-0 text-amber-900 dark:text-amber-200">
                  <Archive className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="font-medium truncate">
                    Explorando arquivo ZIP: {activeZip.loaded.archiveName}
                  </span>
                  <span className="hidden sm:inline text-[11px] text-amber-700/80 dark:text-amber-300/75 tabular-nums">
                    · {activeZip.loaded.totalFiles} arquivos ({formatBytes(activeZip.loaded.totalBytes)})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={zipExtracting}
                    onClick={() => void handleExtractActiveZip()}
                    className="h-7 px-2.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium inline-flex items-center gap-1.5 disabled:opacity-60 transition-colors"
                  >
                    {zipExtracting ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <FolderOutput className="w-3 h-3" />
                    )}
                    <span>
                      {selectedPaths.size > 0 ? `Extrair (${selectedPaths.size})` : 'Extrair pasta atual'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveZip(null)}
                    className="h-7 px-2 rounded-md border border-amber-300/80 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-500/15 text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
                  >
                    <X className="w-3 h-3" />
                    <span>Sair do ZIP</span>
                  </button>
                </div>
              </div>
            )}
            {/* Master Select-All Bar for Grid View */}
            <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-b border-slate-200/80 dark:border-slate-800 text-xs shrink-0 select-none mb-2">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onToggleSelectAll}
                  className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                  title={
                    allSelected
                      ? 'Desmarcar todos os itens'
                      : 'Selecionar todos os itens de uma vez (Ctrl+A)'
                  }
                >
                  <span
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                      allSelected || selectedPaths.size > 0
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {allSelected ? (
                      <Check className="w-3 h-3" />
                    ) : selectedPaths.size > 0 ? (
                      <Minus className="w-3 h-3" />
                    ) : null}
                  </span>
                  <span>
                    {allSelected ? 'Desmarcar todos' : 'Selecionar todos'} (
                    {entries.length})
                  </span>
                </button>
                {onSelectFilesOnly && folders.length > 0 && files.length > 0 && (
                  <button
                    type="button"
                    onClick={onSelectFilesOnly}
                    className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                  >
                    Só arquivos ({files.length})
                  </button>
                )}
              </div>
              {canMutate && onMoveAllCurrentEntries && (
                <button
                  type="button"
                  onClick={onMoveAllCurrentEntries}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-950/70 font-medium transition-colors"
                  title="Mover, recortar ou copiar todos os itens diretamente para outra pasta"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>Mover / recortar todos</span>
                </button>
              )}
            </div>

          <MotionConfig reducedMotion="user">
            {groupBy !== 'none' ? (
              <div
                ref={animatedScrollRef}
                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
                onScroll={() => {
                  if (floatingMenu) setFloatingMenu(null);
                }}
              >
                <div className="space-y-4 pb-24 pt-1">
                  {visualGroups.map((group) => {
                    const collapsed = collapsedVisualGroups.has(group.key);
                    const groupFolders = group.entries.filter(
                      (e) => e.kind === 'directory'
                    );
                    const groupFiles = group.entries.filter(
                      (e) => e.kind === 'file'
                    );
                    return (
                      <div key={group.key} className="space-y-2">
                        <button
                          type="button"
                          onClick={() => toggleVisualGroupCollapsed(group.key)}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/80 transition-colors"
                        >
                          <span className="inline-flex items-center gap-1.5 truncate">
                            {collapsed ? (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <span className="truncate">{group.label}</span>
                          </span>
                          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                            {group.entries.length}{' '}
                            {group.entries.length === 1 ? 'item' : 'itens'}
                            {group.totalBytes > 0
                              ? ` · ${formatBytes(group.totalBytes)}`
                              : ''}
                          </span>
                        </button>
                        {!collapsed && (
                          <div className="space-y-2.5">
                            {groupFolders.length > 0 && (
                              <div
                                className={`grid ${GRID_COLS_CLASS[gridCols] ?? 'grid-cols-4'} ${density === 'compact' ? 'gap-2.5' : 'gap-3'}`}
                              >
                                {groupFolders.map((folder) => (
                                  <div
                                    key={folder.path}
                                    className={getDirectGridFolderHeightClass(
                                      zoomLevel,
                                      density
                                    )}
                                  >
                                    <FileExplorerItem
                                      entry={folder}
                                      workspaceKey={workspaceKey}
                                      variant="grid-folder"
                                      density={density}
                                      zoomLevel={zoomLevel}
                                      folderColor={
                                        folderColors[
                                          makeLocalFolderColorKey(
                                            workspaceKey,
                                            folder.path
                                          )
                                        ] ?? null
                                      }
                                      folderSizeInfo={mergedFolderSizeMap.get(folder.path)}
                                      maxSiblingFolderBytes={maxSiblingFolderBytes}
                                      isFavorite={false}
                                      isSelected={selectedPaths.has(folder.path)}
                                      isFocused={
                                        detailsOpen &&
                                        focusedEntryPath === folder.path
                                      }
                                      isDragging={draggedPathSet.has(folder.path)}
                                      isTransferring={
                                        transferringPath === folder.path
                                      }
                                      isDropTarget={
                                        dropTarget?.path === folder.path
                                      }
                                      isCopyDrag={isCopyDrag}
                                      canMutate={canMutate}
                                      isGlobalQuery={isGlobalQuery}
                                      isMenuOpen={
                                        floatingMenu?.kind === 'item' &&
                                        floatingMenu.entry.path === folder.path
                                      }
                                      folderLockState={
                                        lockedFolderPaths?.has(folder.path)
                                          ? unlockedFolderPaths?.has(folder.path)
                                            ? 'unlocked'
                                            : 'locked'
                                          : null
                                      }
                                      entryMeta={annotationsMap[folder.path]}
                                      tagById={tagById}
                                      searchQuery={searchQuery}
                                      onItemClick={handleItemClick}
                                      onContextMenu={handleItemContextMenu}
                                      onOpenEntry={handleItemDoubleOpen}
                                      onToggleSelect={onToggleSelectEntry}
                                      onFocusEntry={onFocusEntry}
                                      onToggleFavorite={onToggleFavorite}
                                      onOpenMenu={handleOpenMenu}
                                      onDragStart={handleDragStart}
                                      onDragEnd={handleDragEnd}
                                      onTargetDragOver={handleTargetDragOver}
                                      onTargetDragLeave={handleTargetDragLeave}
                                      onTargetDrop={handleTargetDrop}
                                    />
                                  </div>
                                ))}
                              </div>
                            )}
                            {groupFiles.length > 0 && (
                              <div
                                className={`grid ${GRID_COLS_CLASS[gridCols] ?? 'grid-cols-4'} ${density === 'compact' ? 'gap-2.5' : 'gap-3'}`}
                              >
                                {groupFiles.map((file) => {
                                  const contentHit =
                                    searchMode === 'content'
                                      ? contentHitMap.get(file.path)
                                      : undefined;
                                  return (
                                    <div key={file.path} className="h-full">
                                      <FileExplorerItem
                                        videoProgress={videoProgressByPath?.get(file.path)}
                                        entry={file}
                                        workspaceKey={workspaceKey}
                                        variant="grid-file"
                                        density={density}
                                        zoomLevel={zoomLevel}
                                        isFavorite={favorites.has(file.path)}
                                        isSelected={selectedPaths.has(file.path)}
                                        isFocused={focusedEntryPath === file.path}
                                        isDragging={draggedPathSet.has(file.path)}
                                        isTransferring={
                                          transferringPath === file.path
                                        }
                                        isDropTarget={false}
                                        isCopyDrag={isCopyDrag}
                                        canMutate={canMutate}
                                        isGlobalQuery={isGlobalQuery}
                                        isMenuOpen={
                                          floatingMenu?.kind === 'item' &&
                                          floatingMenu.entry.path === file.path
                                        }
                                        entryMeta={annotationsMap[file.path]}
                                        tagById={tagById}
                                        contentHit={contentHit}
                                        searchQuery={searchQuery}
                                        onItemClick={handleItemClick}
                                        onContextMenu={handleItemContextMenu}
                                        onOpenEntry={handleItemDoubleOpen}
                                        onToggleSelect={onToggleSelectEntry}
                                        onFocusEntry={onFocusEntry}
                                        onToggleFavorite={onToggleFavorite}
                                        onOpenMenu={handleOpenMenu}
                                        onDragStart={handleDragStart}
                                        onDragEnd={handleDragEnd}
                                        onTargetDragOver={handleTargetDragOver}
                                        onTargetDragLeave={handleTargetDragLeave}
                                        onTargetDrop={handleTargetDrop}
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : useAnimatedDirectList ? (
              <div
                ref={animatedScrollRef}
                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
                onScroll={() => {
                  if (floatingMenu) setFloatingMenu(null);
                }}
              >
                <div key={navMotionKey} className="space-y-5 pb-24 pt-1">
                  {folders.length > 0 && (
                    <div>
                      <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums pb-2">
                        Pastas <span className="font-normal opacity-75">· {folders.length}</span>
                      </h2>
                      <div
                        className={`grid ${GRID_COLS_CLASS[gridCols] ?? 'grid-cols-4'} ${density === 'compact' || zoomLevel <= 2 ? 'gap-2.5' : 'gap-3'}`}
                      >
                        <AnimatePresence mode="popLayout" initial={false}>
                          {folders.map((folder, idx) => (
                            <motion.div
                              key={folder.path}
                              layout="position"
                              initial={{ opacity: 0, y: 8, scale: 0.96 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{
                                opacity: 0,
                                scale: 0.9,
                                transition: { duration: 0.16, ease: EASE_IN_EXIT },
                              }}
                              transition={{
                                duration: 0.18,
                                delay: Math.min(idx, 12) * 0.014,
                                ease: EASE_OUT_EXPO,
                                layout: { duration: 0.2, ease: EASE_OUT_EXPO },
                              }}
                              className={getDirectGridFolderHeightClass(
                                zoomLevel,
                                density
                              )}
                            >
                              <FileExplorerItem
                                entry={folder}
                                workspaceKey={workspaceKey}
                                variant="grid-folder"
                                density={density}
                                zoomLevel={zoomLevel}
                                folderColor={
                                  folderColors[
                                    makeLocalFolderColorKey(
                                      workspaceKey,
                                      folder.path
                                    )
                                  ] ?? null
                                }
                                folderSizeInfo={mergedFolderSizeMap.get(folder.path)}
                                maxSiblingFolderBytes={maxSiblingFolderBytes}
                                isFavorite={false}
                                isSelected={selectedPaths.has(folder.path)}
                                isFocused={detailsOpen && focusedEntryPath === folder.path}
                                isDragging={draggedPathSet.has(folder.path)}
                                isTransferring={transferringPath === folder.path}
                                isDropTarget={dropTarget?.path === folder.path}
                                isCopyDrag={isCopyDrag}
                                canMutate={canMutate}
                                isGlobalQuery={isGlobalQuery}
                                isMenuOpen={
                                  floatingMenu?.kind === 'item' &&
                                  floatingMenu.entry.path === folder.path
                                }
                                folderLockState={
                                  lockedFolderPaths?.has(folder.path)
                                    ? unlockedFolderPaths?.has(folder.path)
                                      ? 'unlocked'
                                      : 'locked'
                                    : null
                                }
                                entryMeta={annotationsMap[folder.path]}
                                tagById={tagById}
                                onItemClick={handleItemClick}
                                onContextMenu={handleItemContextMenu}
                                onOpenEntry={handleItemDoubleOpen}
                                onToggleSelect={onToggleSelectEntry}
                                onFocusEntry={onFocusEntry}
                                onToggleFavorite={onToggleFavorite}
                                onOpenMenu={handleOpenMenu}
                                onDragStart={handleDragStart}
                                onDragEnd={handleDragEnd}
                                onTargetDragOver={handleTargetDragOver}
                                onTargetDragLeave={handleTargetDragLeave}
                                onTargetDrop={handleTargetDrop}
                              />
                            </motion.div>
                          ))}
                        </AnimatePresence>
                      </div>
                    </div>
                  )}

                  {files.length > 0 && (
                    <div className={folders.length > 0 ? 'pt-3 border-t border-slate-200/70 dark:border-slate-800/80' : ''}>
                      <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums pb-2">
                        Arquivos <span className="font-normal opacity-75">· {files.length}</span>
                      </h2>
                      <div
                        className={`grid ${GRID_COLS_CLASS[gridCols] ?? 'grid-cols-4'} ${density === 'compact' || zoomLevel <= 2 ? 'gap-2.5' : 'gap-3.5'}`}
                      >
                        <AnimatePresence mode="popLayout" initial={false}>
                          {files.map((file, idx) => {
                            const contentHit =
                              searchMode === 'content'
                                ? contentHitMap.get(file.path)
                                : undefined;
                            return (
                              <motion.div
                                key={file.path}
                                layout="position"
                                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{
                                  opacity: 0,
                                  scale: 0.9,
                                  transition: { duration: 0.16, ease: EASE_IN_EXIT },
                                }}
                                transition={{
                                  duration: 0.18,
                                  delay: Math.min(idx, 12) * 0.014,
                                  ease: EASE_OUT_EXPO,
                                  layout: { duration: 0.2, ease: EASE_OUT_EXPO },
                                }}
                                className="h-full"
                              >
                                <FileExplorerItem
                                  videoProgress={videoProgressByPath?.get(file.path)}
                                  entry={file}
                                  workspaceKey={workspaceKey}
                                  variant="grid-file"
                                  density={density}
                                  zoomLevel={zoomLevel}
                                  isFavorite={favorites.has(file.path)}
                                  isSelected={selectedPaths.has(file.path)}
                                  isFocused={focusedEntryPath === file.path}
                                  isDragging={draggedPathSet.has(file.path)}
                                  isTransferring={transferringPath === file.path}
                                  isDropTarget={false}
                                  isCopyDrag={isCopyDrag}
                                  canMutate={canMutate}
                                  isGlobalQuery={isGlobalQuery}
                                  isMenuOpen={
                                    floatingMenu?.kind === 'item' &&
                                    floatingMenu.entry.path === file.path
                                  }
                                  entryMeta={annotationsMap[file.path]}
                                  tagById={tagById}
                                  contentHit={contentHit}
                                  searchQuery={searchQuery}
                                  onItemClick={handleItemClick}
                                  onContextMenu={handleItemContextMenu}
                                  onOpenEntry={handleItemDoubleOpen}
                                  onToggleSelect={onToggleSelectEntry}
                                  onFocusEntry={onFocusEntry}
                                  onToggleFavorite={onToggleFavorite}
                                  onOpenMenu={handleOpenMenu}
                                  onDragStart={handleDragStart}
                                  onDragEnd={handleDragEnd}
                                  onTargetDragOver={handleTargetDragOver}
                                  onTargetDragLeave={handleTargetDragLeave}
                                  onTargetDrop={handleTargetDrop}
                                />
                              </motion.div>
                            );
                          })}
                        </AnimatePresence>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0">
                <VirtualList
                  listRef={gridRef}
                  className="h-full w-full"
                  defaultHeight={520}
                  rowCount={gridRows.length + 1}
                  rowHeight={getGridRowHeight}
                  rowKey={getGridRowKey}
                  rowComponent={VirtualizedGridRow}
                  rowProps={gridRowProps}
                  overscanCount={4}
                  onScroll={() => {
                    if (floatingMenu) setFloatingMenu(null);
                  }}
                />
              </div>
            )}
          </MotionConfig>
          </div>
        )}
            </div>
          </div>
        </MotionConfig>
      </div>

      {/* RustyFiles-style native bottom status bar */}
      <ExplorerStatusBar
        folderCount={folders.length}
        fileCount={files.length}
        totalBytes={totalFileBytes}
        selectedCount={selectedPaths.size}
        selectedBytes={selectedBytes}
        viewMode={viewMode}
        onChangeViewMode={onChangeViewMode}
        allowColumnsView={activeSection === 'drive' && !isGlobalQuery && !activeZip}
        zoomLevel={zoomLevel}
        onChangeZoomLevel={(lvl) => setZoomLevel(lvl, true)}
        detailsOpen={detailsOpen}
        onToggleDetails={onToggleDetails}
        typeAheadQuery={typeAheadQuery}
        folderSizesCalculating={folderSizesCalculating}
        folderSizesCalculated={liveFolderSizeMap.size > 0}
        onCalculateFolderSizes={
          !activeZip &&
          folders.some((f) => f.handle && f.handle.kind === 'directory')
            ? () => void handleCalculateFolderSizes()
            : undefined
        }
        extraStatusLabel={
          activeZip ? `Dentro de ${activeZip.loaded.archiveName}` : undefined
        }
      />

      {/* Floating Item Context Menu */}
      {floatingMenu?.kind === 'item' && (() => {
        const entry = floatingMenu.entry;
        const ext = entry.extension.toLowerCase();
        const convertOptions =
          entry.kind === 'file'
            ? getAvailableConversionsForExt(ext, serverCaps)
            : [];
        const canOptimize =
          entry.kind === 'file' && isOptimizableExtension(ext);
        const canViewHistory =
          entry.kind === 'file' &&
          ext !== 'zip' &&
          entry.editorKind !== 'unsupported';
        const flipSubmenuLeft = floatingMenu.left + 250 + 210 > window.innerWidth;
        const subPositionClass = flipSubmenuLeft
          ? 'right-full mr-1'
          : 'left-full ml-1';

        return (
          <div
            ref={floatingMenuRef}
            className="fixed w-60 rounded-xl border ld-glass-popover ld-animate-pop py-1.5 z-50 select-none"
            style={{ top: floatingMenu.top, left: floatingMenu.left }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <button
              type="button"
              onClick={() => {
                setFloatingMenu(null);
                handleOpenEntryInternal(entry);
              }}
              className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              <span className="flex items-center gap-2.5">
                <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                <span>
                  {entry.kind === 'directory'
                    ? 'Abrir pasta'
                    : ext === 'zip'
                      ? 'Explorar arquivo ZIP'
                      : 'Abrir / Editar'}
                </span>
              </span>
              <span className="text-[11px] text-slate-400">Enter</span>
            </button>

            {onOpenInSystem && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onOpenInSystem(entry, 'open');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <AppWindow className="w-3.5 h-3.5 text-slate-400" />
                  <span>{entry.kind === 'directory' ? 'Abrir no Explorador' : 'Abrir no programa padrão'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onOpenInSystem(entry, 'reveal');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-slate-400" />
                  <span>Mostrar na pasta</span>
                </button>
              </>
            )}

            {entry.kind === 'file' && onOpenEntrySideBySide && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onOpenEntrySideBySide(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-left"
              >
                <Columns2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Abrir lado a lado</span>
              </button>
            )}

            {entry.kind === 'directory' && onAddTab && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onAddTab(entry.path);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <Plus className="w-3.5 h-3.5 text-slate-400" />
                <span>Abrir em nova aba</span>
              </button>
            )}

            {entry.kind === 'directory' && onPinFolderToTab && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onPinFolderToTab(entry.path);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                {pinnedTabPaths?.has(entry.path) ? (
                  <PinOff className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                ) : (
                  <Pin className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                )}
                <span>
                  {pinnedTabPaths?.has(entry.path)
                    ? 'Desafixar da barra de abas'
                    : 'Fixar na barra de abas'}
                </span>
              </button>
            )}

            {entry.kind === 'directory' && onTogglePinFolder && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onTogglePinFolder(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <Pin
                  className={`w-3.5 h-3.5 ${
                    pinnedFolderPaths?.has(entry.path)
                      ? 'text-amber-500'
                      : 'text-slate-400'
                  }`}
                />
                <span>
                  {pinnedFolderPaths?.has(entry.path)
                    ? 'Desafixar atalho'
                    : 'Fixar atalho (Alt+1..9)'}
                </span>
              </button>
            )}

            {entry.kind === 'directory' && onToggleQuickAccessFolder && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onToggleQuickAccessFolder(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <BookmarkPlus
                  className={`w-3.5 h-3.5 ${
                    quickAccessFolderPaths?.has(entry.path)
                      ? 'text-blue-500'
                      : 'text-slate-400'
                  }`}
                />
                <span>
                  {quickAccessFolderPaths?.has(entry.path)
                    ? 'Remover do Acesso Rápido'
                    : 'Fixar no Acesso Rápido'}
                </span>
              </button>
            )}

            {entry.kind === 'directory' && onManageFolderLock && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onManageFolderLock(entry);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50 text-left"
                >
                  <FolderLock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    {lockedFolderPaths?.has(entry.path)
                      ? 'Gerenciar senha da pasta'
                      : 'Proteger pasta com senha'}
                  </span>
                </button>
                {lockedFolderPaths?.has(entry.path) &&
                  unlockedFolderPaths?.has(entry.path) &&
                  onRelockFolder && (
                    <button
                      type="button"
                      onClick={() => {
                        setFloatingMenu(null);
                        onRelockFolder(entry.path);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                    >
                      <Lock className="w-3.5 h-3.5 text-amber-500" />
                      <span>Bloquear pasta agora</span>
                    </button>
                  )}
              </>
            )}

            {entry.kind === 'file' && isAudioExtension(ext) && onPlayAudioBackground && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onPlayAudioBackground(entry, 'dock');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-left"
                >
                  <Music2 className="w-3.5 h-3.5" />
                  <span>Tocar em segundo plano</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onPlayAudioBackground(entry, 'pip');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <PictureInPicture2 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Música em Picture-in-Picture</span>
                </button>
                {onEnqueueAudio &&
                  (['next', 'end'] as const).map((position) => {
                    const pick = () => {
                      const selectedAudio = selectedPaths.has(entry.path)
                        ? entries.filter(
                            (e) =>
                              selectedPaths.has(e.path) &&
                              e.kind === 'file' &&
                              isAudioExtension(e.extension)
                          )
                        : [];
                      return selectedAudio.length > 1 ? selectedAudio : [entry];
                    };
                    const count = selectedPaths.has(entry.path)
                      ? entries.filter(
                          (e) => selectedPaths.has(e.path) && e.kind === 'file' && isAudioExtension(e.extension)
                        ).length
                      : 1;
                    const suffix = count > 1 ? ` (${count})` : '';
                    return (
                      <button
                        key={position}
                        type="button"
                        onClick={() => {
                          setFloatingMenu(null);
                          onEnqueueAudio(pick(), position);
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                      >
                        {position === 'next' ? (
                          <ListPlus className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        ) : (
                          <ListEnd className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        )}
                        <span>{position === 'next' ? `Tocar a seguir${suffix}` : `Adicionar ao fim da fila${suffix}`}</span>
                      </button>
                    );
                  })}
              </>
            )}

            {entry.kind === 'file' && isVideoExtension(ext) && onPlayVideoPip && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onPlayVideoPip(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-left"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Assistir em Picture-in-Picture</span>
              </button>
            )}

            {entry.kind === 'file' && isVideoExtension(ext) && onConvertVideoToMp3 && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onConvertVideoToMp3(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-left"
              >
                <AudioLines className="w-3.5 h-3.5" />
                <span>Converter vídeo em audio .mp3</span>
              </button>
            )}

            {entry.kind === 'file' &&
              ((isImageExtension(ext) && ext !== 'svg') || ext === 'pdf') &&
              onOpenOcr && (
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onOpenOcr(entry);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <ScanText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  <span>Extrair texto (OCR)</span>
                </button>
              )}

            {entry.kind === 'file' && onQuickLookEntry && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onQuickLookEntry(entry);
                }}
                className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-left"
              >
                <span className="flex items-center gap-2.5">
                  <Eye className="w-3.5 h-3.5" />
                  <span>Visualização rápida</span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Espaço</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setFloatingMenu(null);
                onFocusEntry(entry, true);
              }}
              className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              <span className="flex items-center gap-2.5">
                <Info className="w-3.5 h-3.5 text-slate-400" />
                <span>Detalhes e metadados</span>
              </span>
              {entry.kind === 'directory' && (
                <span className="text-[11px] text-slate-400">Espaço</span>
              )}
            </button>

            {canViewHistory && onOpenEntryHistory && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onOpenEntryHistory(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <History className="w-3.5 h-3.5 text-slate-400" />
                <span>Histórico de versões</span>
              </button>
            )}

            <div className="my-1 border-t border-slate-200 dark:border-slate-800" />

            {entry.kind === 'file' && ext === 'zip' && !activeZip && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  void handleBrowseZipEntry(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50 text-left"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Explorar ZIP como pasta</span>
              </button>
            )}

            {canMutate && ext === 'zip' && onExtractZipEntry && !activeZip && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onExtractZipEntry(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 text-left"
              >
                <FolderOutput className="w-3.5 h-3.5" />
                <span>Extrair ZIP aqui</span>
              </button>
            )}

            {convertOptions.length > 0 && onConvertEntry && (
              <div
                className="relative"
                onMouseEnter={() =>
                  setFloatingMenu((curr) =>
                    curr?.kind === 'item'
                      ? { ...curr, openSubmenu: 'convert' }
                      : curr
                  )
                }
                onMouseLeave={() =>
                  setFloatingMenu((curr) =>
                    curr?.kind === 'item'
                      ? { ...curr, openSubmenu: null }
                      : curr
                  )
                }
              >
                <button
                  type="button"
                  onClick={() =>
                    setFloatingMenu((curr) =>
                      curr?.kind === 'item'
                        ? {
                            ...curr,
                            openSubmenu:
                              curr.openSubmenu === 'convert' ? null : 'convert',
                          }
                        : curr
                    )
                  }
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <span className="flex items-center gap-2.5">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span>Converter para...</span>
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                </button>
                {floatingMenu.openSubmenu === 'convert' && (
                  <div
                    className={`absolute top-0 ${subPositionClass} w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1.5 z-50`}
                  >
                    {convertOptions.map((opt) => (
                      <button
                        key={opt.ext}
                        type="button"
                        onClick={() => {
                          setFloatingMenu(null);
                          onConvertEntry(entry, opt.ext);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                      >
                        <span>{opt.label}</span>
                        <span className="text-[11px] font-mono uppercase text-slate-400">
                          .{opt.ext}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {canOptimize && onOptimizeEntry && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onOptimizeEntry(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <Minimize2 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Comprimir / otimizar</span>
              </button>
            )}

            {canMutate && onDuplicateEntry && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onDuplicateEntry(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <CopyPlus className="w-3.5 h-3.5 text-slate-400" />
                <span>Fazer uma cópia</span>
              </button>
            )}

            {canMutate && onCopyOrCutEntry && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onCopyOrCutEntry(entry, 'copy');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-400" />
                  <span>Copiar para colar em outra pasta</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onCopyOrCutEntry(entry, 'cut');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <Scissors className="w-3.5 h-3.5 text-slate-400" />
                  <span>Recortar</span>
                </button>
              </>
            )}

            {canMutate && onMoveSingleEntry && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onMoveSingleEntry(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <FolderInput className="w-3.5 h-3.5 text-slate-400" />
                <span>Mover para pasta...</span>
              </button>
            )}

            {onZipEntry && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onZipEntry(entry);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <Archive className="w-3.5 h-3.5 text-slate-400" />
                <span>Compactar em .ZIP</span>
              </button>
            )}

            {onSendEntriesToGoogleDrive && (
              <button
                type="button"
                onClick={() => {
                  setFloatingMenu(null);
                  onSendEntriesToGoogleDrive([entry]);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 text-left"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>
                  {entry.kind === 'directory'
                    ? 'Enviar pasta ao Google Drive'
                    : 'Enviar para Google Drive'}
                </span>
              </button>
            )}

            {entry.kind === 'file' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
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

                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onDownloadEntry(entry);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>Baixar cópia</span>
                </button>

                {onOpenIntegrityChecker && (
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onOpenIntegrityChecker([entry]);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    <span>Verificar SHA-256</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onEncryptOrDecryptEntry(entry);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  {ext === 'ldenc' ? (
                    <>
                      <Unlock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      <span>Descriptografar (.ldenc)</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      <span>Criptografar (AES-256)</span>
                    </>
                  )}
                </button>
              </>
            )}

            {entry.kind === 'directory' && (
              <>
                <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                <FolderColorMenuSection
                  currentColor={
                    folderColors[makeLocalFolderColorKey(workspaceKey, entry.path)] ??
                    null
                  }
                  onSelectColor={(colorId) => {
                    setFolderColor(
                      makeLocalFolderColorKey(workspaceKey, entry.path),
                      colorId
                    );
                    setFloatingMenu(null);
                  }}
                />
              </>
            )}

            {canMutate && (
              <>
                <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onRenameEntry(entry);
                  }}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                >
                  <span className="flex items-center gap-2.5">
                    <Pencil className="w-3.5 h-3.5 text-slate-400" />
                    <span>Renomear</span>
                  </span>
                  <span className="text-[11px] text-slate-400">F2</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFloatingMenu(null);
                    onDeleteEntry(entry);
                  }}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 text-left"
                >
                  <span className="flex items-center gap-2.5">
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir do HD</span>
                  </span>
                  <span className="text-[11px] opacity-70">Del</span>
                </button>
              </>
            )}
          </div>
        );
      })()}

      {/* Floating Workspace (Empty-Area) Right-Click Context Menu */}
      {floatingMenu?.kind === 'workspace' && (() => {
        const flipSubmenuLeft = floatingMenu.left + 296 + 220 > window.innerWidth;
        const subPositionClass = flipSubmenuLeft
          ? 'right-full mr-1'
          : 'left-full ml-1';
        const setSub = (sub: WorkspaceMenuState['openSubmenu']) =>
          setFloatingMenu((curr) =>
            curr?.kind === 'workspace' ? { ...curr, openSubmenu: sub } : curr
          );

        return (
          <div
            ref={floatingMenuRef}
            className="fixed w-[296px] rounded-xl border ld-glass-popover ld-animate-pop py-1.5 z-50 select-none"
            style={{ top: floatingMenu.top, left: floatingMenu.left }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {/* Nova pasta */}
            <button
              type="button"
              disabled={!canMutate}
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setFloatingMenu(null);
                onRequestNewFolder?.();
              }}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-left"
            >
              <span className="flex items-center gap-3">
                <FolderPlus className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Nova pasta</span>
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                Alt+C, F
              </span>
            </button>

            {/* Conectar Nova Pasta (em nova aba, mantendo workspaces existentes) */}
            {onOpenFolderInNewTab && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  setFloatingMenu(null);
                  onOpenFolderInNewTab();
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-left"
              >
                <span className="flex items-center gap-3">
                  <HardDrive className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>Conectar nova pasta</span>
                </span>
                <span className="text-[11px] font-semibold text-blue-600/80 dark:text-blue-400/90">
                  Nova aba
                </span>
              </button>
            )}

            <div className="my-1 border-t border-slate-200 dark:border-slate-800" />

            {/* Carregar arquivo / Carregar pasta */}
            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setFloatingMenu(null);
                onRequestUploadFiles?.();
              }}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              <span className="flex items-center gap-3">
                <FileUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Carregar arquivo</span>
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                Alt+C, U
              </span>
            </button>

            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setFloatingMenu(null);
                onRequestUploadFolder?.();
              }}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              <span className="flex items-center gap-3">
                <FolderUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Carregar pasta</span>
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                Alt+C, I
              </span>
            </button>

            <div className="my-1 border-t border-slate-200 dark:border-slate-800" />

            {/* Novo projeto */}
            <button
              type="button"
              disabled={!canMutate}
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setFloatingMenu(null);
                onRequestNewProject?.();
              }}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-left"
            >
              <span className="flex items-center gap-3">
                <PackagePlus className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Novo projeto</span>
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                Estrutura completa
              </span>
            </button>

            <div className="my-1 border-t border-slate-200 dark:border-slate-800" />

            {/* Documento Word (with submenu) */}
            <div
              className="relative"
              onMouseEnter={() => setSub('word')}
            >
              <button
                type="button"
                disabled={!canMutate}
                onClick={() => {
                  setFloatingMenu(null);
                  onRequestNewFile?.('docx', 'blank');
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-left"
              >
                <span className="flex items-center gap-3">
                  <FileText className="w-4 h-4 text-[#2a5bd7] dark:text-[#86a8f2]" />
                  <span>Documento Word</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {canMutate && floatingMenu.openSubmenu === 'word' && (
                <div
                  className={`absolute top-0 ${subPositionClass} w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1 z-50`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onRequestNewFile?.('docx', 'blank');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Documento em branco (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onRequestNewFile?.('docx', 'report');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Modelo: relatório estruturado
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onRequestNewFile?.('docx', 'meeting');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Modelo: ata de reunião
                  </button>
                </div>
              )}
            </div>

            {/* Planilha Excel (with submenu) */}
            <div
              className="relative"
              onMouseEnter={() => setSub('excel')}
            >
              <button
                type="button"
                disabled={!canMutate}
                onClick={() => {
                  setFloatingMenu(null);
                  onRequestNewFile?.('xlsx', 'blank');
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-left"
              >
                <span className="flex items-center gap-3">
                  <FileSpreadsheet className="w-4 h-4 text-[#1f8a4f] dark:text-[#6fd09a]" />
                  <span>Planilha Excel</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {canMutate && floatingMenu.openSubmenu === 'excel' && (
                <div
                  className={`absolute top-0 ${subPositionClass} w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1 z-50`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onRequestNewFile?.('xlsx', 'blank');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Planilha em branco (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onRequestNewFile?.('xlsx', 'budget');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Modelo: controle financeiro
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onRequestNewFile?.('csv', 'blank');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Planilha CSV (.csv)
                  </button>
                </div>
              )}
            </div>

            {/* Nota e Texto (with submenu) */}
            <div
              className="relative"
              onMouseEnter={() => setSub('text')}
            >
              <button
                type="button"
                disabled={!canMutate}
                onClick={() => {
                  setFloatingMenu(null);
                  onRequestNewFile?.('md', 'blank');
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-left"
              >
                <span className="flex items-center gap-3">
                  <FilePlus2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>Nota e texto</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {canMutate && floatingMenu.openSubmenu === 'text' && (
                <div
                  className={`absolute top-0 ${subPositionClass} w-48 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1 z-50`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onRequestNewFile?.('md', 'blank');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Nota Markdown (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onRequestNewFile?.('txt', 'blank');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Arquivo de texto (.txt)
                  </button>
                </div>
              )}
            </div>

            <div className="my-1 border-t border-slate-200 dark:border-slate-800" />

            {/* Paste from local clipboard when active */}
            {canMutate && clipboardInfo && clipboardInfo.count > 0 && onPasteClipboard && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  setFloatingMenu(null);
                  onPasteClipboard();
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-left"
              >
                <span className="flex items-center gap-3">
                  <ClipboardPaste className="w-4 h-4" />
                  <span>
                    {clipboardInfo.mode === 'cut' ? 'Mover aqui' : 'Colar'}{' '}
                    ({clipboardInfo.count})
                  </span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Ctrl+V</span>
              </button>
            )}

            {/* Ordenar por submenu */}
            <div
              className="relative"
              onMouseEnter={() => setSub('sort')}
            >
              <button
                type="button"
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <span className="flex items-center gap-3">
                  <ArrowUpAZ className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>Ordenar por</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {floatingMenu.openSubmenu === 'sort' && (
                <div
                  className={`absolute bottom-0 ${subPositionClass} w-48 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1 z-50`}
                >
                  {(
                    [
                      ['name', 'Nome'],
                      ['category', 'Tipo'],
                      ['lastModified', 'Modificação'],
                      ['size', 'Tamanho'],
                    ] as [SortField, string][]
                  ).map(([field, label]) => (
                    <button
                      key={field}
                      type="button"
                      onClick={() => {
                        setFloatingMenu(null);
                        onColumnSort(field);
                      }}
                      className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                    >
                      <span>{label}</span>
                      {sortField === field && (
                        <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      )}
                    </button>
                  ))}
                  <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMenu(null);
                      onToggleSortDirection();
                    }}
                    className="w-full px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Ordem: {sortDirection === 'asc' ? 'Crescente ↑' : 'Decrescente ↓'}
                  </button>
                </div>
              )}
            </div>

            {/* Alternar visualização */}
            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setFloatingMenu(null);
                onChangeViewMode(viewMode === 'list' ? 'grid' : 'list');
              }}
              className="w-full flex items-center gap-3 px-3.5 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              {viewMode === 'list' ? (
                <LayoutGrid className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              ) : (
                <List className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              )}
              <span>
                {viewMode === 'list'
                  ? 'Visualizar em Grade'
                  : 'Visualizar em Lista'}
              </span>
            </button>

            {canMutate && activeSection === 'drive' && entries.length > 0 && onOpenFolderOrganizer && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  setFloatingMenu(null);
                  onOpenFolderOrganizer();
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2 text-[13px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-left"
              >
                <FolderTree className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Organizar arquivos por tipo...</span>
              </button>
            )}

            {onOpenStorageAnalyzer && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  setFloatingMenu(null);
                  onOpenStorageAnalyzer();
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <HardDrive className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <span>Analisar espaço e duplicados</span>
              </button>
            )}

            {entries.length > 0 && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  setFloatingMenu(null);
                  onToggleSelectAll();
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <span className="flex items-center gap-3">
                  <Check className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>
                    {allSelected ? 'Desmarcar todos' : 'Selecionar todos'}
                  </span>
                </span>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Ctrl+A
                </span>
              </button>
            )}

            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setFloatingMenu(null);
                onRefresh();
              }}
              className="w-full flex items-center gap-3 px-3.5 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              <RefreshCw className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span>Atualizar pasta</span>
            </button>

            {!canMutate && (
              <div className="mt-1 px-3.5 pt-1.5 pb-1 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-400 dark:text-slate-500 leading-snug">
                Modo fallback: conecte a pasta diretamente para criar pastas e arquivos no HD.
              </div>
            )}
          </div>
        );
      })()}

      {/* Subtle contextual drag status indicator */}
      {draggedEntries.length > 0 && (
        <div
          className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg max-w-[90vw]"
          role="status"
          aria-live="polite"
        >
          {isCopyDrag ? (
            <Copy className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
          ) : (
            <FolderInput className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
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
      {/* Marquee Drag Selection Overlay */}
      {marqueeBox && (
        <div
          className="fixed pointer-events-none z-40 border border-blue-500 bg-blue-500/15 rounded-xs"
          style={{
            left: marqueeBox.left,
            top: marqueeBox.top,
            width: marqueeBox.width,
            height: marqueeBox.height,
          }}
        />
      )}

      {/* Windows Explorer-style status bar */}
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-between gap-3 px-3 sm:px-4 py-1 border-t border-slate-200/70 dark:border-white/[0.06] bg-white/60 dark:bg-slate-900/40 text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums"
      >
        <span>{explorerStatusText(entries, selectedPaths)}</span>
        <span className="hidden sm:inline truncate">
          {viewMode === 'list' ? 'Detalhes' : viewMode === 'grid' ? 'Ícones' : 'Colunas'}
          {currentPath ? ` · ${currentPath}` : ''}
        </span>
      </div>
      <ExplorerZoomHud
        visible={zoomHudVisible}
        zoomLevel={zoomLevel}
        onChangeZoom={(lvl) => setZoomLevel(lvl, true)}
      />
    </div>
  );
});
