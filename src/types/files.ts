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

export type SidebarSection = 'drive' | 'recent' | 'favorites' | 'trash';

export type ViewMode = 'list' | 'grid';

export type ListDensity = 'comfortable' | 'compact';

export type SortField = 'name' | 'category' | 'size' | 'lastModified';

export type SortDirection = 'asc' | 'desc';

export type ThemeMode = 'light' | 'dark';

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
  mimeType: string;
  /** Real handle when connected via File System Access API */
  handle?: ExtendedFileSystemFileHandle | ExtendedFileSystemDirectoryHandle;
  /** Real File object when connected via fallback webkitdirectory / file input */
  fallbackFile?: File;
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

