export type FileCategory =
  | 'folder'
  | 'document'
  | 'spreadsheet'
  | 'pdf'
  | 'text'
  | 'media'
  | 'other';

export type FilterCategory =
  | 'all'
  | 'document'
  | 'spreadsheet'
  | 'pdf'
  | 'text'
  | 'media';

export type SidebarSection =
  | 'dashboard'
  | 'drive'
  | 'google-drive'
  | 'network-hd'
  | 'organizer'
  | 'notes'
  | 'recent'
  | 'favorites'
  | 'trash';

export type ViewMode = 'list' | 'grid' | 'columns';

export type ListDensity = 'comfortable' | 'compact';

export type SortField = 'name' | 'category' | 'size' | 'lastModified' | 'createdAt';

export type SortDirection = 'asc' | 'desc';

export type ThemeMode = 'light' | 'dark';

export type UiProfileMode = 'essential' | 'studio';

export type PermissionMode =
  | 'disconnected'
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'fallback';

export type EditorKind =
  | 'docx'
  | 'spreadsheet'
  | 'pdf'
  | 'text'
  | 'media'
  | 'zip'
  | 'epub'
  | 'font'
  | 'rich-read'
  | 'sqlite'
  | 'unsupported';

export type NewFileType = 'txt' | 'md' | 'csv' | 'xlsx' | 'docx';

export interface FileSystemPermissionDescriptor {
  mode?: 'read' | 'readwrite';
}

export interface FileSystemPermissionMethods {
  queryPermission?: (
    descriptor?: FileSystemPermissionDescriptor
  ) => Promise<PermissionState>;
  requestPermission?: (
    descriptor?: FileSystemPermissionDescriptor
  ) => Promise<PermissionState>;
  move?: {
    (newName: string): Promise<void>;
    (
      destinationDirectory: FileSystemDirectoryHandle,
      newName?: string
    ): Promise<void>;
  };
}

export interface ExtendedFileSystemFileHandle
  extends FileSystemFileHandle,
    FileSystemPermissionMethods {}

export interface ExtendedFileSystemDirectoryHandle
  extends FileSystemDirectoryHandle,
    FileSystemPermissionMethods {
  getFileHandle(
    name: string,
    options?: FileSystemGetFileOptions
  ): Promise<ExtendedFileSystemFileHandle>;
  getDirectoryHandle(
    name: string,
    options?: FileSystemGetDirectoryOptions
  ): Promise<ExtendedFileSystemDirectoryHandle>;
  removeEntry(name: string, options?: FileSystemRemoveOptions): Promise<void>;
}

export interface LocalEntry {
  /** Normalized path relative to connected root, e.g. "Relatorios/2026/Resumo.docx" */
  path: string;
  /** Parent directory path relative to root ("" for root items) */
  parentPath: string;
  name: string;
  kind: 'file' | 'directory';
  extension: string;
  category: FileCategory;
  editorKind: EditorKind;
  size: number;
  lastModified: number;
  /** Creation time when the platform exposes it (desktop native bridge); 0/absent on the web. */
  createdAt?: number;
  mimeType: string;
  /** Real handle when connected via File System Access API */
  handle?: ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle;
  /** Real File object when connected via fallback webkitdirectory / file input */
  fallbackFile?: File;
  /** Optional lazy loader for remote files (e.g. Google Drive or LAN HD streaming on demand) */
  externalFileLoader?: () => Promise<File>;
  /** Optional direct writer for remote writable files (e.g. saving directly back to a paired LAN PC's HD) */
  externalFileWriter?: (
    data: Blob,
    options?: {
      onProgress?: (bytesWritten: number, totalBytes: number) => void;
      signal?: AbortSignal;
    }
  ) => Promise<{ size: number; lastModified: number }>;
  /** Optional remote thumbnail URL (e.g. Google Drive thumbnailLink or LAN HD thumb) */
  externalThumbnailUrl?: string | null;
  /** Optional Google Drive parent folder ID for moving files between albums */
  driveParentId?: string | null;
  /** Optional Google Drive file ID for Range streaming and IndexedDB media cache */
  driveFileId?: string;
}

export interface RecentFileMeta {
  path: string;
  name: string;
  extension: string;
  category: FileCategory;
  size: number;
  lastOpened: number;
}

export interface WorkspacePreferences {
  theme: ThemeMode;
  uiProfile?: UiProfileMode;
  viewMode: ViewMode;
  sortField: SortField;
  sortDirection: SortDirection;
  density: ListDensity;
  sidebarCollapsed: boolean;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  description?: string;
  action?: ToastAction;
  /** How long it stays on screen; default 5.5 s. */
  durationMs?: number;
}

export interface FallbackTree {
  rootName: string;
  /** Maps normalized directory path ("" for root) to direct child entries */
  directories: Map<string, LocalEntry[]>;
  /** Flat list of all entries for instant global search & category filters */
  allEntries: LocalEntry[];
}

export type SearchMode = 'name' | 'content';

export interface ContentSearchHit {
  path: string;
  snippet: string;
  matchCount: number;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  handle: ExtendedFileSystemDirectoryHandle;
  lastUsed: number;
}

export interface FileSnapshot {
  id: string;
  workspaceKey: string;
  filePath: string;
  fileName: string;
  mimeType: string;
  size: number;
  savedAt: number;
  data: ArrayBuffer;
}

export interface FileTag {
  id: string;
  name: string;
  color: string;
}

export interface FileAnnotationMeta {
  tags: string[];
  note: string;
  updatedAt: number;
}

export type FileActivityType =
  | 'created'
  | 'renamed'
  | 'modified'
  | 'moved'
  | 'copied'
  | 'restored'
  | 'tagged'
  | 'note'
  | 'favorited'
  | 'converted'
  | 'optimized'
  | 'encrypted'
  | 'decrypted';

export interface FileActivityEvent {
  id: string;
  type: FileActivityType;
  timestamp: number;
  detail?: string;
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  entries: LocalEntry[];
}

export interface TrashItemMeta {
  id: string;
  originalName: string;
  originalParentPath: string;
  originalPath: string;
  kind: 'file' | 'directory';
  size: number;
  deletedAt: number;
  extension: string;
  category: FileCategory;
}

export type UndoOperation =
  | {
      id: string;
      type: 'trash';
      label: string;
      items: TrashItemMeta[];
    }
  | {
      id: string;
      type: 'move';
      label: string;
      movedEntries: { entry: LocalEntry; originalParentPath: string }[];
    }
  | {
      id: string;
      type: 'rename';
      label: string;
      entry: LocalEntry;
      oldName: string;
    };

export interface CachedFileHashRecord {
  key: string;
  workspaceKey: string;
  path: string;
  size: number;
  lastModified: number;
  partialHash?: string;
  fullHash?: string;
  updatedAt: number;
}

export interface NavLocation {
  section: SidebarSection;
  path: string;
  filter: FilterCategory;
  tagId: string | null;
}

export interface ExplorerTab {
  id: string;
  title?: string;
  workspaceId?: string | null;
  workspaceName?: string | null;
  fallbackTree?: FallbackTree | null;
  section: SidebarSection;
  path: string;
  filter: FilterCategory;
  tagId: string | null;
  history: NavLocation[];
  historyIdx: number;
  pinned?: boolean;
}

export interface PersistedTabRecord {
  id: string;
  title?: string;
  workspaceId: string | null;
  workspaceName: string | null;
  section: SidebarSection;
  path: string;
  filter: FilterCategory;
  tagId: string | null;
  history: NavLocation[];
  historyIdx: number;
  pinned?: boolean;
}

export interface WorkspaceSessionState {
  tabs: PersistedTabRecord[];
  activeTabId: string;
  splitViewOpen: boolean;
  splitPaneSource?: 'local' | 'google-drive';
  splitPaneWorkspaceId: string | null;
  splitPanePath: string;
  updatedAt: number;
}

export interface SavedSessionProfile {
  id: string;
  name: string;
  tabs: PersistedTabRecord[];
  activeTabId: string;
  splitViewOpen: boolean;
  splitPaneSource?: 'local' | 'google-drive';
  splitPaneWorkspaceId: string | null;
  splitPanePath: string;
  createdAt: number;
}

export type SizeFilterRange = 'any' | 'small' | 'medium' | 'large' | 'huge';
export type DateFilterRange = 'any' | 'today' | 'week' | 'month' | 'year';
export type TagMatchMode = 'all' | 'any';

export interface AdvancedFilterState {
  sizeRange: SizeFilterRange;
  dateRange: DateFilterRange;
  extension: string;
  tagIds: string[];
  tagMatchMode?: TagMatchMode;
}

export interface SmartFolder {
  id: string;
  name: string;
  query: string;
  category: FilterCategory;
  filters: AdvancedFilterState;
  createdAt: number;
}

export type BackgroundTaskStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'done'
  | 'error'
  | 'cancelled';

export interface BackgroundTask {
  id: string;
  title: string;
  detail?: string;
  progress: number; // 0 - 100
  status: BackgroundTaskStatus;
  cancellable?: boolean;
  pausable?: boolean;
  verified?: boolean;
  priority?: number;
  createdAt: number;
  bytesTransferred?: number;
  totalBytes?: number;
  speedBps?: number;
  etaSeconds?: number | null;
  completedItems?: number;
  totalItems?: number;
  currentItemName?: string;
}

export interface OperationHistoryItem {
  id: string;
  title: string;
  status: 'done' | 'error' | 'cancelled';
  detail?: string;
  totalBytes?: number;
  totalItems?: number;
  createdAt: number;
  finishedAt: number;
}

export interface ServerCapabilities {
  nodeConverters: boolean;
  sharp?: boolean;
  libreoffice: boolean;
  pandoc: boolean;
  ffmpeg: boolean;
  builtInFormats: { from: string[]; to: string }[];
}

export interface ConversionOption {
  ext: string;
  label: string;
}

export type AudioEqPresetId =
  | 'flat'
  | 'bass'
  | 'electronic'
  | 'pop'
  | 'rock'
  | 'hiphop'
  | 'acoustic'
  | 'jazz'
  | 'classical'
  | 'vocal'
  | 'loudness'
  | 'custom';

export interface AudioEqSettings {
  enabled: boolean;
  preset: AudioEqPresetId;
  /** 10-band ISO gain in dB for [32Hz, 64Hz, 125Hz, 250Hz, 500Hz, 1kHz, 2kHz, 4kHz, 8kHz, 16kHz], range -12..12 */
  bands: number[];
  /** Pre-amp gain in dB, range -12..12 */
  preamp?: number;
  /** Soft anti-clipping dynamics limiter */
  limiter?: boolean;
}

export interface MusicPlaylist {
  id: string;
  name: string;
  trackPaths: string[];
  createdAt: number;
  updatedAt: number;
}

export interface MediaResumeRecord {
  path: string;
  position: number;
  duration: number;
  updatedAt: number;
}

export interface CachedThumbnailRecord {
  key: string;
  workspaceKey: string;
  path: string;
  size: number;
  lastModified: number;
  dataUrl: string;
  updatedAt: number;
}

export type OrganizeRuleMode =
  | 'type'
  | 'category'
  | 'extension'
  | 'date'
  | 'size'
  | 'media-video'
  | 'media-music'
  | 'photo-exif'
  | 'flatten'
  | 'custom';

export type OrganizeScope = 'current' | 'selected' | 'recursive';

export type OrganizeConflictMode =
  | 'keep-both'
  | 'keep-both-numbered'
  | 'skip'
  | 'replace'
  | 'skip-identical'
  | 'quarantine-duplicate';

export type OrganizeOperationMode = 'move' | 'copy';

export type ExtensionFolderFormat = 'upper' | 'dot' | 'descriptive';

export type DateFolderTemplate =
  | 'year-month'
  | 'year'
  | 'year-month-name'
  | 'year-month-day'
  | 'month'
  | 'day'
  | 'iso-day';

export type GroupByMode =
  | 'none'
  | 'type'
  | 'date'
  | 'size'
  | 'extension'
  | 'tag';

export interface CustomOrganizeRule {
  id: string;
  name?: string;
  extensions: string[];
  /** Optional keyword list (separated by | or ,) or regex pattern matched against file name */
  namePattern?: string;
  /** When true, namePattern is evaluated as a case-insensitive RegExp */
  isRegex?: boolean;
  /** Optional minimum size filter in MB */
  minSizeMb?: number;
  /** Optional maximum size filter in MB */
  maxSizeMb?: number;
  /**
   * Target subfolder; supports dynamic tokens ({ano}, {mes}, {mes_nome},
   * {dia}, {data} = ano-mês-dia do download/criação, {tipo}, {ext},
   * {palavra} = palavra da regra capitalizada, {primeira_letra}, {origem}).
   */
  targetFolder: string;
}

export interface FolderOrganizeRoutine {
  id: string;
  name: string;
  mode: OrganizeRuleMode;
  /** Optional ordered chain of criteria combined into nested folders (e.g. ['type', 'date']). */
  modes?: OrganizeRuleMode[];
  minAgeDays: number;
  customRules?: CustomOrganizeRule[];
  /**
   * Name rules (tipo/extensão + palavra no nome → pasta), in priority
   * order. They win over the routine's criterion/preset; files that match
   * none follow the criterion normally.
   */
  nameRules?: CustomOrganizeRule[];
  baseSubfolder?: string;
  extensionFormat?: ExtensionFolderFormat;
  dateTemplate?: DateFolderTemplate;
  keepCompanionsTogether?: boolean;
  removeEmptyFolders?: boolean;
  createdAt: number;
  lastRunAt?: number;
}

export interface OrganizeHistoryMove {
  fromPath: string;
  toPath: string;
  fileName: string;
  fromParentPath: string;
  toParentPath: string;
}

export interface OrganizeHistoryRecord {
  id: string;
  workspaceKey: string;
  timestamp: number;
  mode: OrganizeRuleMode;
  operation: OrganizeOperationMode;
  baseFolderPath: string;
  movedCount: number;
  skippedCount: number;
  emptyFoldersRemoved?: number;
  revertedAt?: number;
  moves: OrganizeHistoryMove[];
}

export interface CachedWorkspaceEntryMeta {
  path: string;
  parentPath: string;
  name: string;
  kind: 'file' | 'directory';
  extension: string;
  category: FileCategory;
  editorKind: EditorKind;
  size: number;
  lastModified: number;
  mimeType: string;
}

export interface CachedWorkspaceIndexRecord {
  workspaceKey: string;
  updatedAt: number;
  entries: CachedWorkspaceEntryMeta[];
}

export interface SavedSignature {
  id: string;
  name: string;
  dataUrl: string;
  createdAt: number;
}

export interface PinnedFolderShortcut {
  path: string;
  name: string;
  pinnedAt: number;
}

export interface QuickAccessFolder {
  id: string;
  name: string;
  /** Real FileSystemDirectoryHandle persisted natively in IndexedDB */
  handle: ExtendedFileSystemDirectoryHandle;
  /** Optional parent workspace metadata if pinned from inside an already-connected HD */
  parentWorkspaceName?: string;
  relativePath?: string;
  pinnedAt: number;
}

export interface EpubResumeRecord {
  path: string;
  chapterIndex: number;
  scrollTop: number;
  updatedAt: number;
}

export interface SpatialBoardCard {
  id: string;
  entryPath: string;
  entryName: string;
  parentPath: string;
  kind: 'file' | 'directory';
  extension: string;
  x: number;
  y: number;
  width: number;
  note?: string;
}

export interface SpatialBoardNote {
  id: string;
  title: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: 'amber' | 'blue' | 'emerald' | 'rose' | 'slate';
}

export interface SpatialBoardEdge {
  id: string;
  fromId: string;
  toId: string;
}

export interface SpatialBoardState {
  cards: SpatialBoardCard[];
  notes: SpatialBoardNote[];
  edges: SpatialBoardEdge[];
  viewport: { x: number; y: number; zoom: number };
  updatedAt: number;
}

export interface Mp3Id3Metadata {
  title: string;
  artist: string;
  album: string;
  year: string;
  track: string;
  lyrics: string;
  coverDataUrl: string | null;
  coverMime: string | null;
  coverBytes: Uint8Array | null;
  /** Genre (ID3 TCON / Vorbis GENRE), when present. */
  genre?: string;
  /** Track gain in dB from REPLAYGAIN_TRACK_GAIN / R128_TRACK_GAIN tags. */
  replayGainDb?: number | null;
}

export type StudyNoteColor =
  | 'default'
  | 'amber'
  | 'emerald'
  | 'sky'
  | 'violet'
  | 'rose'
  | 'stone';

export type StudyMasteryLevel = 'to_review' | 'learning' | 'mastered';

export interface StudyChecklistItem {
  id: string;
  text: string;
  checked: boolean;
}

export type KeepDrawingPaperPattern = 'none' | 'ruled' | 'grid' | 'dots';

export type KeepDrawingToolKind = 'pen' | 'marker' | 'highlighter';

export interface KeepDrawingPoint {
  x: number;
  y: number;
  /** Normalized stylus pressure in [0.05..1] */
  p: number;
}

export interface KeepDrawingStroke {
  id: string;
  tool: KeepDrawingToolKind;
  color: string;
  size: number;
  opacity: number;
  points: KeepDrawingPoint[];
}

export interface KeepDrawingPage {
  id: string;
  paper: KeepDrawingPaperPattern;
  width: number;
  height: number;
  strokes: KeepDrawingStroke[];
}

export interface StudyNote {
  id: string;
  /** Real Markdown filename stored inside "<root>/Notas de Estudo/" */
  fileName: string;
  title: string;
  content: string;
  mode: 'note' | 'checklist';
  checklist: StudyChecklistItem[];
  /** Multi-page vector handwriting/drawing pages (Google Keep drawing mode) */
  drawings?: KeepDrawingPage[];
  color: StudyNoteColor;
  pinned: boolean;
  archived: boolean;
  trashed: boolean;
  subject: string;
  labels: string[];
  mastery: StudyMasteryLevel;
  /** Relative paths of real files in the connected HD linked to this study note */
  linkedPaths: string[];
  /** Optional YYYY-MM-DD scheduled review date */
  reviewDate?: string;
  createdAt: number;
  updatedAt: number;
}



