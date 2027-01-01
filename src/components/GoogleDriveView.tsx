import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpAZ,
  AudioLines,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Cloud,
  Columns2,
  Copy,
  CopyPlus,
  CornerLeftUp,
  Download,
  ExternalLink,
  Eye,
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  FileStack,
  FileText,
  FileUp,
  FileVideo,
  Folder,
  FolderInput,
  FolderPlus,
  FolderTree,
  FolderUp,
  GitCompareArrows,
  HardDrive,
  History,
  Images,
  Info,
  LayoutGrid,
  Link2,
  List,
  ListEnd,
  ListPlus,
  Loader2,
  Lock,
  LogOut,
  Minimize2,
  MoreVertical,
  Music2,
  Pencil,
  PictureInPicture2,
  PieChart,
  Play,
  Plus,
  Presentation,
  RefreshCw,
  RotateCcw,
  ScanText,
  Scissors,
  Search,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Star,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  classifyDriveMime,
  collectDriveFilesRecursive,
  copyDriveFile,
  createDriveFolder,
  createGoogleWorkspaceFile,
  downloadDriveFileBlob,
  DriveApiError,
  DriveAuthError,
  emptyDriveTrash,
  ensureDriveFolderPath,
  fetchDriveAbout,
  formatDriveQuotaPercent,
  getDriveFileMetadata,
  getEffectiveDriveMime,
  getWorkspaceExportOptions,
  isDriveFolder,
  isDriveShortcut,
  isGoogleWorkspaceDoc,
  listDriveFiles,
  listDriveFilesForAudit,
  listDriveFolders,
  listSharedDrives,
  moveDriveFile,
  permanentlyDeleteDriveFile,
  renameDriveFile,
  toggleDriveStar,
  trashDriveFile,
  uploadDriveFile,
  uploadDriveFileWithPath,
  type DriveAbout,
  type DriveFile,
  type DriveFileCategory,
  type DriveKind,
  type DriveModifiedPeriod,
  type DriveOwnerFilter,
  type DriveSearchMode,
  type DriveSection,
  type DriveSortOption,
  type GoogleWorkspaceCreateKind,
  type SharedDriveInfo,
  type WorkspaceExportOption,
} from '../services/googleDriveApi';
import {
  collectUploadItemsFromExternalDrop,
  createBlankFileForDrive,
  materializeDriveFileAsLocalEntry,
} from '../services/googleDriveBridge';
import { useGoogleDriveSession } from '../services/googleDriveSession';
import { CreateFoldersDialog } from './Dialogs';
import {
  driveFileToLocalEntry,
  filterDriveFilesByMinSize,
  groupDriveFilesVisually,
} from '../services/googleDriveOrganizer';
import { downloadBlobAsFile } from '../services/fileSystem';
import type {
  OrganizeExecutionOptions,
  OrganizeFolderPlanGroup,
} from '../services/folderOrganizer';
import {
  getAvailableConversionsForExt,
  isOptimizableExtension,
  recoverExternalTempFile,
} from '../services/serverApi';
import type {
  GroupByMode,
  ListDensity,
  LocalEntry,
  NewFileType,
  ServerCapabilities,
  ToastItem,
  ViewMode,
} from '../types/files';
import { captureExternalDropPayload } from '../utils/externalDrop';
import { formatBytes } from '../utils/fileHelpers';
import { BatchRenameModal } from './BatchRenameModal';
import { FolderOrganizerModal } from './FolderOrganizerModal';
import { GoogleDriveAuditModal } from './GoogleDriveAuditModal';
import { GoogleDriveRevisionsModal } from './GoogleDriveRevisionsModal';
import { ViewOptionsMenu } from './ViewOptionsMenu';
import { ExplorerStatusBar } from './ExplorerStatusBar';
import { ExplorerZoomHud, FolderColorMenuSection } from './FolderVisualControls';
import {
  getFolderColorPreset,
  getResponsiveGridColsClass,
  makeDriveFolderColorKey,
  useExplorerZoom,
  useFolderColors,
  type FolderColorId,
} from '../utils/folderVisuals';

interface GoogleDriveViewProps {
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
  canSaveToLocalHd?: boolean;
  localRootName?: string | null;
  onSaveBlobToLocalHd?: (blob: Blob, fileName: string) => Promise<void>;
  onOpenEntryInStudio?: (
    entry: LocalEntry,
    origin: {
      driveFile: DriveFile;
      exportedFromWorkspace: boolean;
      parentFolderId: string;
      /** Files of the same Drive folder, for previous/next in the viewer. */
      siblingEntries?: LocalEntry[];
      siblingDriveFiles?: DriveFile[];
    }
  ) => void;
  onOpenEntrySideBySide?: (
    entry: LocalEntry,
    origin: {
      driveFile: DriveFile;
      exportedFromWorkspace: boolean;
      parentFolderId: string;
    }
  ) => void;
  onPlayDriveAudio?: (
    entry: LocalEntry,
    queue: LocalEntry[],
    mode?: 'dock' | 'pip'
  ) => void;
  onEnqueueDriveAudio?: (entries: LocalEntry[], position: 'next' | 'end') => void;
  onPlayDriveVideoPip?: (entry: LocalEntry) => void;
  onConvertDriveEntry?: (entry: LocalEntry, targetExt: string) => void;
  onOptimizeDriveEntry?: (entry: LocalEntry) => void;
  onConvertDriveVideoToMp3?: (entry: LocalEntry) => void;
  serverCaps?: ServerCapabilities | null;
  onOpenDrivePhotoGallery?: (images: LocalEntry[], initialPath?: string) => void;
  onOpenDriveBatchImages?: (entries: LocalEntry[]) => void;
  onOpenDriveBatchPdf?: (entries: LocalEntry[]) => void;
  onOpenDriveOcr?: (entry: LocalEntry) => void;
  onOpenDrivePrivacySanitizer?: (entries: LocalEntry[]) => void;
  onOpenDriveIntegrity?: (entries: LocalEntry[]) => void;
  onOpenDriveCompare?: (pair: [LocalEntry, LocalEntry]) => void;
  onOpenDriveVault?: (entry: LocalEntry) => void;
  onOpenDriveDossier?: (entries: LocalEntry[]) => void;
  splitViewOpen?: boolean;
  onToggleSplitWithLocal?: () => void;
  onDropLocalPathsFromPane?: (
    paths: string[],
    sourceWorkspaceId: string | null,
    targetDriveFolderId: string,
    targetDriveFolderName: string
  ) => void;
}

interface BreadcrumbItem {
  id: string;
  name: string;
}

interface DriveNavSnapshot {
  section: DriveSection;
  breadcrumbs: BreadcrumbItem[];
  driveId?: string | null;
}

interface DriveClipboard {
  mode: 'copy' | 'cut';
  files: DriveFile[];
}

interface DriveUndoOrganizeRecord {
  createdAt: number;
  sourceFolderId: string;
  sourceFolderName: string;
  moves: Array<{
    fileId: string;
    fileName: string;
    fromParentId: string;
    toParentId: string;
  }>;
}

type ConfirmActionState =
  | { kind: 'trash'; files: DriveFile[] }
  | { kind: 'restore'; files: DriveFile[] }
  | { kind: 'delete-permanent'; files: DriveFile[] }
  | { kind: 'empty-trash' }
  | { kind: 'star'; file: DriveFile; nextStarred: boolean }
  | { kind: 'duplicate'; file: DriveFile }
  | { kind: 'paste'; clipboard: DriveClipboard; targetFolder: BreadcrumbItem }
  | { kind: 'drop-move'; files: DriveFile[]; targetFolder: DriveFile }
  | { kind: 'undo-organize'; record: DriveUndoOrganizeRecord }
  | null;

interface PreviewState {
  file: DriveFile;
  loading: boolean;
  error: string | null;
  objectUrl: string | null;
  textContent: string | null;
  mimeType: string;
  filename: string;
  blob: Blob | null;
}

type ContextMenuState =
  | {
      kind: 'item';
      x: number;
      y: number;
      file: DriveFile;
      openSubmenu?: 'convert' | 'tools' | null;
    }
  | {
      kind: 'workspace';
      x: number;
      y: number;
      openSubmenu?: 'google' | 'word' | 'excel' | 'text' | 'sort' | null;
    };

const SECTION_ITEMS: Array<{
  id: DriveSection;
  label: string;
  icon: typeof Cloud;
}> = [
  { id: 'my-drive', label: 'Meu Drive', icon: Cloud },
  { id: 'shared-drives', label: 'Drives de Equipe', icon: HardDrive },
  { id: 'shared', label: 'Compartilhados', icon: Users },
  { id: 'starred', label: 'Com estrela', icon: Star },
  { id: 'recent', label: 'Recentes', icon: Clock },
  { id: 'trash', label: 'Lixeira', icon: Trash2 },
];

const CATEGORY_OPTIONS: Array<{ value: DriveFileCategory; label: string }> = [
  { value: 'all', label: 'Todos os tipos' },
  { value: 'folder', label: 'Pastas' },
  { value: 'document', label: 'Documentos' },
  { value: 'spreadsheet', label: 'Planilhas' },
  { value: 'presentation', label: 'Apresentações' },
  { value: 'pdf', label: 'PDFs' },
  { value: 'image', label: 'Imagens' },
  { value: 'video', label: 'Vídeos' },
  { value: 'audio', label: 'Áudios' },
];

const MIN_SIZE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Qualquer tamanho' },
  { value: 1024 * 1024, label: '> 1 MB' },
  { value: 10 * 1024 * 1024, label: '> 10 MB' },
  { value: 50 * 1024 * 1024, label: '> 50 MB' },
];

const MODIFIED_PERIOD_OPTIONS: Array<{ value: DriveModifiedPeriod; label: string }> = [
  { value: 'all', label: 'Qualquer data' },
  { value: 'today', label: 'Hoje' },
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: 'year', label: 'Este ano' },
];

const OWNER_FILTER_OPTIONS: Array<{ value: DriveOwnerFilter; label: string }> = [
  { value: 'all', label: 'Qualquer dono' },
  { value: 'me', label: 'Meus arquivos' },
  { value: 'others', label: 'De outras pessoas' },
];

function isZipArchiveFile(file: DriveFile): boolean {
  if (isDriveFolder(file)) return false;
  const name = file.name.toLowerCase();
  const mime = getEffectiveDriveMime(file).toLowerCase();
  return (
    name.endsWith('.zip') ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'multipart/x-zip'
  );
}

const SORT_OPTIONS: Array<{ value: DriveSortOption; label: string }> = [
  { value: 'folder_name', label: 'Pastas primeiro' },
  { value: 'modified_desc', label: 'Modificados recentemente' },
  { value: 'name_asc', label: 'Nome (A–Z)' },
  { value: 'size_desc', label: 'Maior tamanho' },
];

function formatDriveDate(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || 'G').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function DriveKindIcon({
  kind,
  className = 'w-5 h-5',
  folderColor,
}: {
  kind: DriveKind;
  className?: string;
  folderColor?: FolderColorId | null;
}) {
  switch (kind) {
    case 'folder': {
      const preset = getFolderColorPreset(folderColor);
      return <Folder className={`${className} ${preset.iconClass}`} />;
    }
    case 'document':
      return <FileText className={`${className} text-blue-600 dark:text-blue-400`} />;
    case 'spreadsheet':
      return (
        <FileSpreadsheet
          className={`${className} text-emerald-600 dark:text-emerald-400`}
        />
      );
    case 'presentation':
      return (
        <Presentation className={`${className} text-orange-500 dark:text-orange-400`} />
      );
    case 'pdf':
      return <FileText className={`${className} text-rose-600 dark:text-rose-400`} />;
    case 'image':
      return (
        <FileImage className={`${className} text-violet-600 dark:text-violet-400`} />
      );
    case 'video':
      return <FileVideo className={`${className} text-pink-600 dark:text-pink-400`} />;
    case 'audio':
      return <FileAudio className={`${className} text-cyan-600 dark:text-cyan-400`} />;
    case 'archive':
      return <Archive className={`${className} text-amber-600 dark:text-amber-400`} />;
    case 'code':
      return (
        <FileCode2 className={`${className} text-indigo-600 dark:text-indigo-400`} />
      );
    default:
      return <File className={`${className} text-slate-500 dark:text-slate-400`} />;
  }
}

function GoogleLogoSvg() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 48 48"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function GoogleDriveView({
  onNotify,
  canSaveToLocalHd = false,
  localRootName = null,
  onSaveBlobToLocalHd,
  onOpenEntryInStudio,
  onOpenEntrySideBySide,
  onPlayDriveAudio,
  onEnqueueDriveAudio,
  onPlayDriveVideoPip,
  onConvertDriveEntry,
  onOptimizeDriveEntry,
  onConvertDriveVideoToMp3,
  serverCaps = null,
  onOpenDrivePhotoGallery,
  onOpenDriveBatchImages,
  onOpenDriveBatchPdf,
  onOpenDriveOcr,
  onOpenDrivePrivacySanitizer,
  onOpenDriveIntegrity,
  onOpenDriveCompare,
  onOpenDriveVault,
  onOpenDriveDossier,
  splitViewOpen = false,
  onToggleSplitWithLocal,
  onDropLocalPathsFromPane,
}: GoogleDriveViewProps) {
  // Shared optional Google Drive session (token kept strictly in memory)
  const gdrive = useGoogleDriveSession();
  const {
    authReady,
    user,
    accessToken,
    authFailureReason,
    authBusy,
    authError,
    unauthorizedDomainInfo,
    driveRefreshTick,
    sessionExpiringSoon,
    sessionMinutesLeft,
    setCurrentDriveFolder: syncSessionDriveFolder,
    handleAuthExpired: sessionHandleAuthExpired,
  } = gdrive;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const handleAuthExpiredRef = useRef(sessionHandleAuthExpired);
  handleAuthExpiredRef.current = sessionHandleAuthExpired;
  const [copiedDomain, setCopiedDomain] = useState(false);

  // Navigation & View preferences
  const [about, setAbout] = useState<DriveAbout | null>(null);
  const [section, setSection] = useState<DriveSection>('my-drive');
  const [activeDriveId, setActiveDriveId] = useState<string | null>(null);
  const [sharedDrives, setSharedDrives] = useState<SharedDriveInfo[]>([]);
  const [sharedDrivesLoading, setSharedDrivesLoading] = useState(false);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const initialNavSnapshot: DriveNavSnapshot[] = [
    {
      section: 'my-drive',
      breadcrumbs: [{ id: 'root', name: 'Meu Drive' }],
      driveId: null,
    },
  ];
  const [navHistory, setNavHistory] = useState<DriveNavSnapshot[]>(initialNavSnapshot);
  const [navHistoryIdx, setNavHistoryIdx] = useState(0);
  const navHistoryRef = useRef<DriveNavSnapshot[]>(navHistory);
  navHistoryRef.current = navHistory;
  const navHistoryIdxRef = useRef<number>(navHistoryIdx);
  navHistoryIdxRef.current = navHistoryIdx;
  const filesAbortRef = useRef<AbortController | null>(null);
  const filesRequestSeqRef = useRef(0);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [searchMode, setSearchMode] = useState<DriveSearchMode>('name');
  const [category, setCategory] = useState<DriveFileCategory>('all');
  const [minSizeBytes, setMinSizeBytes] = useState<number>(0);
  const [modifiedPeriod, setModifiedPeriod] = useState<DriveModifiedPeriod>('all');
  const [ownerFilter, setOwnerFilter] = useState<DriveOwnerFilter>('all');
  const [sortOption, setSortOption] = useState<DriveSortOption>('folder_name');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [density, setDensity] = useState<ListDensity>('comfortable');
  const [groupBy, setGroupBy] = useState<GroupByMode>('none');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [openMode, setOpenMode] = useState<'single' | 'double'>('double');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const driveViewportRef = useRef<HTMLDivElement>(null);
  const {
    zoomLevel,
    setZoomLevel,
    hudVisible: zoomHudVisible,
  } = useExplorerZoom(driveViewportRef, Boolean(accessToken));
  const { folderColors, setFolderColor } = useFolderColors();

  // Data state
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [focusedFileId, setFocusedFileId] = useState<string | null>(null);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Set<string>>(() => new Set());

  // Management, Organization & Studio Tools state
  const [clipboard, setClipboard] = useState<DriveClipboard | null>(null);
  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [batchRenameOpen, setBatchRenameOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditScope, setAuditScope] = useState<'folder' | 'all-drive'>('folder');
  const [auditFiles, setAuditFiles] = useState<DriveFile[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditScannedCount, setAuditScannedCount] = useState(0);
  const auditAbortRef = useRef<AbortController | null>(null);
  const [revisionsFile, setRevisionsFile] = useState<DriveFile | null>(null);
  const [lastOrganizeUndo, setLastOrganizeUndo] =
    useState<DriveUndoOrganizeRecord | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    label: string;
    current: number;
    total: number;
  } | null>(null);
  const [exportingZip, setExportingZip] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);

  // Context menu & internal/external drag-drop onto Drive folders
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [draggedDriveIds, setDraggedDriveIds] = useState<string[]>([]);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const uploadFolderInputRef = useRef<HTMLInputElement>(null);

  // Modals & explicit confirmation dialogs
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [createFileModalType, setCreateFileModalType] = useState<
    NewFileType | GoogleWorkspaceCreateKind | null
  >(null);
  const [newFileName, setNewFileName] = useState('');
  const [createdWorkspaceFile, setCreatedWorkspaceFile] = useState<DriveFile | null>(null);
  const [extractZipModal, setExtractZipModal] = useState<{
    file: DriveFile;
    createSubfolder: boolean;
  } | null>(null);
  const [renameTarget, setRenameTarget] = useState<DriveFile | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState>(null);
  const [mutationBusy, setMutationBusy] = useState(false);

  // Move folder picker modal
  const [moveTargets, setMoveTargets] = useState<DriveFile[]>([]);
  const [movePath, setMovePath] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [moveDriveId, setMoveDriveId] = useState<string | undefined>(undefined);
  const [moveFolders, setMoveFolders] = useState<DriveFile[]>([]);
  const [moveFoldersLoading, setMoveFoldersLoading] = useState(false);

  // Export format picker modal for Google Docs / Sheets / Slides
  const [exportModalFile, setExportModalFile] = useState<{
    file: DriveFile;
    destination: 'download' | 'local-hd';
  } | null>(null);

  // In-app preview modal
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const previewRequestSeqRef = useRef(0);
  const previewObjectUrlRef = useRef<string | null>(null);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1] ?? {
    id: 'root',
    name: 'Meu Drive',
  };
  const inWritableDriveFolder =
    section === 'my-drive' || (section === 'shared-drives' && Boolean(activeDriveId));
  const writableFolderId = inWritableDriveFolder ? currentFolder.id : 'root';
  const writableFolderName = inWritableDriveFolder ? currentFolder.name : 'Meu Drive';

  const navigateTo = useCallback(
    (
      nextSection: DriveSection,
      nextBreadcrumbs: BreadcrumbItem[],
      nextDriveId: string | null = null
    ) => {
      setSection(nextSection);
      setBreadcrumbs(nextBreadcrumbs);
      setActiveDriveId(nextDriveId);
      setSelectedIds(new Set());
      setFocusedFileId(null);
      const sliced = navHistoryRef.current.slice(0, navHistoryIdxRef.current + 1);
      const next = [
        ...sliced,
        {
          section: nextSection,
          breadcrumbs: nextBreadcrumbs,
          driveId: nextDriveId,
        },
      ].slice(-30);
      navHistoryRef.current = next;
      navHistoryIdxRef.current = next.length - 1;
      setNavHistory(next);
      setNavHistoryIdx(next.length - 1);
    },
    []
  );

  const canGoBack = navHistoryIdx > 0;
  const canGoForward = navHistoryIdx < navHistory.length - 1;
  const canGoUp =
    (section === 'my-drive' || section === 'shared-drives') &&
    breadcrumbs.length > 1;

  const handleGoBack = () => {
    if (!canGoBack) return;
    const targetIdx = navHistoryIdx - 1;
    const snap = navHistory[targetIdx];
    if (!snap) return;
    navHistoryIdxRef.current = targetIdx;
    setNavHistoryIdx(targetIdx);
    setSection(snap.section);
    setBreadcrumbs(snap.breadcrumbs);
    setActiveDriveId(snap.driveId ?? null);
    setSelectedIds(new Set());
    setFocusedFileId(null);
  };

  const handleGoForward = () => {
    if (!canGoForward) return;
    const targetIdx = navHistoryIdx + 1;
    const snap = navHistory[targetIdx];
    if (!snap) return;
    navHistoryIdxRef.current = targetIdx;
    setNavHistoryIdx(targetIdx);
    setSection(snap.section);
    setBreadcrumbs(snap.breadcrumbs);
    setActiveDriveId(snap.driveId ?? null);
    setSelectedIds(new Set());
    setFocusedFileId(null);
  };

  const handleGoUp = () => {
    if (!canGoUp) return;
    const nextCrumbs = breadcrumbs.slice(0, -1);
    const nextDriveId =
      section === 'shared-drives' && nextCrumbs.length <= 1 ? null : activeDriveId;
    navigateTo(section, nextCrumbs, nextDriveId);
  };

  useEffect(() => {
    syncSessionDriveFolder(
      section === 'my-drive' || (section === 'shared-drives' && Boolean(activeDriveId))
        ? currentFolder
        : { id: 'root', name: 'Meu Drive' }
    );
  }, [activeDriveId, currentFolder.id, currentFolder.name, section, syncSessionDriveFolder]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!toolsMenuOpen && !newMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (toolsMenuOpen && toolsMenuRef.current && !toolsMenuRef.current.contains(target)) {
        setToolsMenuOpen(false);
      }
      if (newMenuOpen && newMenuRef.current && !newMenuRef.current.contains(target)) {
        setNewMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setToolsMenuOpen(false);
        setNewMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [newMenuOpen, toolsMenuOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (contextMenuRef.current?.contains(e.target as Node)) return;
      setContextMenu(null);
    };
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  useEffect(() => {
    const el = contextMenuRef.current;
    if (!contextMenu || !el) return;
    const rect = el.getBoundingClientRect();
    let nextX = contextMenu.x;
    let nextY = contextMenu.y;
    if (rect.right > window.innerWidth - 8) {
      nextX = Math.max(8, window.innerWidth - rect.width - 8);
    }
    if (rect.bottom > window.innerHeight - 8) {
      nextY = Math.max(8, window.innerHeight - rect.height - 8);
    }
    if (nextX !== contextMenu.x || nextY !== contextMenu.y) {
      setContextMenu((curr) => (curr ? { ...curr, x: nextX, y: nextY } : null));
    }
  }, [contextMenu]);

  useEffect(() => {
    return () => {
      filesRequestSeqRef.current += 1;
      filesAbortRef.current?.abort();
      previewRequestSeqRef.current += 1;
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
    };
  }, []);

  const handleDriveError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof DriveAuthError) {
        handleAuthExpiredRef.current(err.message);
        return;
      }
      const message =
        err instanceof DriveApiError || err instanceof Error
          ? err.message
          : fallbackMessage;
      onNotifyRef.current({
        type: 'error',
        title: fallbackMessage,
        description: message,
      });
    },
    []
  );

  const loadAbout = useCallback(
    async (token: string) => {
      try {
        const info = await fetchDriveAbout(token);
        setAbout(info);
        setAvatarFailed(false);
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleDriveError(err, 'Falha na autenticação do Google Drive');
        }
      }
    },
    [handleDriveError]
  );

  const loadFiles = useCallback(
    async (opts?: { append?: boolean; pageToken?: string }) => {
      if (!accessToken) return;

      const isAppend = Boolean(opts?.append && opts?.pageToken);
      const seq = ++filesRequestSeqRef.current;
      if (!isAppend) {
        filesAbortRef.current?.abort();
      }
      const controller = new AbortController();
      filesAbortRef.current = controller;

      // Root of "Drives de Equipe" lists Shared Drives instead of files
      if (section === 'shared-drives' && !activeDriveId && !debouncedSearch) {
        setSharedDrivesLoading(true);
        setLoading(false);
        setLoadingMore(false);
        setListError(null);
        setFiles([]);
        setNextPageToken(undefined);
        setSelectedIds(new Set());
        try {
          const drives = await listSharedDrives(accessToken, {
            signal: controller.signal,
          });
          if (controller.signal.aborted || seq !== filesRequestSeqRef.current) return;
          setSharedDrives(drives);
        } catch (err) {
          if (
            controller.signal.aborted ||
            seq !== filesRequestSeqRef.current ||
            (err instanceof DOMException && err.name === 'AbortError') ||
            (err instanceof Error && err.name === 'AbortError')
          ) {
            return;
          }
          if (err instanceof DriveAuthError) {
            handleDriveError(err, 'Sessão expirada');
          } else {
            setListError(
              err instanceof Error
                ? err.message
                : 'Não foi possível carregar os Drives de Equipe.'
            );
          }
        } finally {
          if (seq === filesRequestSeqRef.current) {
            setSharedDrivesLoading(false);
          }
        }
        return;
      }

      if (isAppend) {
        setLoadingMore(true);
      } else {
        setSharedDrivesLoading(false);
        setLoading(true);
        setLoadingMore(false);
        setListError(null);
        setFiles([]);
        setNextPageToken(undefined);
        setSelectedIds(new Set());
        setFocusedFileId(null);
      }

      try {
        const result = await listDriveFiles(accessToken, {
          section,
          folderId: currentFolder.id,
          driveId: activeDriveId || undefined,
          search: debouncedSearch,
          searchMode,
          category,
          modifiedPeriod,
          ownerFilter: section === 'shared-drives' ? 'all' : ownerFilter,
          sort: sortOption,
          pageSize: 60,
          pageToken: isAppend ? opts?.pageToken : undefined,
          signal: controller.signal,
        });

        if (controller.signal.aborted || seq !== filesRequestSeqRef.current) {
          return;
        }
        setFiles((prev) => (isAppend ? [...prev, ...result.files] : result.files));
        setNextPageToken(result.nextPageToken);
      } catch (err) {
        if (
          controller.signal.aborted ||
          seq !== filesRequestSeqRef.current ||
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        if (err instanceof DriveAuthError) {
          handleDriveError(err, 'Sessão expirada');
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Não foi possível carregar os arquivos do Google Drive.';
          setListError(msg);
        }
      } finally {
        if (seq === filesRequestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [
      accessToken,
      activeDriveId,
      category,
      currentFolder.id,
      debouncedSearch,
      handleDriveError,
      modifiedPeriod,
      ownerFilter,
      searchMode,
      section,
      sortOption,
    ]
  );

  useEffect(() => {
    if (!accessToken) {
      filesRequestSeqRef.current += 1;
      filesAbortRef.current?.abort();
      setAbout(null);
      setFiles([]);
      setNextPageToken(undefined);
      setSelectedIds(new Set());
      setFocusedFileId(null);
      setClipboard(null);
      return;
    }
    void loadAbout(accessToken);
  }, [accessToken, loadAbout]);

  useEffect(() => {
    if (!accessToken) return;
    void loadFiles();
  }, [accessToken, driveRefreshTick, loadFiles]);

  useEffect(() => {
    if (!accessToken || driveRefreshTick === 0) return;
    void loadAbout(accessToken);
  }, [accessToken, driveRefreshTick, loadAbout]);

  const visibleFiles = useMemo(
    () => filterDriveFilesByMinSize(files, minSizeBytes),
    [files, minSizeBytes]
  );

  const visualGroups = useMemo(
    () => groupDriveFilesVisually(visibleFiles, groupBy),
    [visibleFiles, groupBy]
  );

  const selectedFiles = useMemo(
    () => visibleFiles.filter((f) => selectedIds.has(f.id)),
    [visibleFiles, selectedIds]
  );

  const driveStatusStats = useMemo(() => {
    let folderCount = 0;
    let fileCount = 0;
    let totalBytes = 0;
    let selectedBytes = 0;
    for (const f of visibleFiles) {
      if (isDriveFolder(f)) {
        folderCount += 1;
      } else {
        fileCount += 1;
        const sizeNum = f.size ? Number(f.size) : 0;
        if (Number.isFinite(sizeNum) && sizeNum > 0) {
          totalBytes += sizeNum;
          if (selectedIds.has(f.id)) {
            selectedBytes += sizeNum;
          }
        }
      }
    }
    return { folderCount, fileCount, totalBytes, selectedBytes };
  }, [selectedIds, visibleFiles]);

  const focusedFile = useMemo(() => {
    if (focusedFileId) {
      const found = visibleFiles.find((f) => f.id === focusedFileId);
      if (found) return found;
    }
    if (selectedFiles.length === 1) return selectedFiles[0];
    return null;
  }, [focusedFileId, selectedFiles, visibleFiles]);

  const allVisibleSelected =
    visibleFiles.length > 0 && visibleFiles.every((file) => selectedIds.has(file.id));

  // Map DriveFiles -> LocalEntry[] for FolderOrganizerModal & BatchRenameModal
  const driveEntriesById = useMemo(() => {
    const map = new Map<string, DriveFile>();
    for (const f of visibleFiles) map.set(f.id, f);
    return map;
  }, [visibleFiles]);

  const currentFolderPathLabel = useMemo(
    () => breadcrumbs.map((b) => b.name).join('/'),
    [breadcrumbs]
  );

  const localEntryAdapters = useMemo<LocalEntry[]>(
    () =>
      visibleFiles.map((file) =>
        driveFileToLocalEntry(file, currentFolderPathLabel)
      ),
    [visibleFiles, currentFolderPathLabel]
  );

  const selectedLocalEntryAdapters = useMemo<LocalEntry[]>(
    () =>
      selectedFiles.map((file) =>
        driveFileToLocalEntry(file, currentFolderPathLabel)
      ),
    [selectedFiles, currentFolderPathLabel]
  );

  const handleSignIn = async () => {
    if (authFailureReason === 'token-expired' && user) {
      await gdrive.reconnectSmoothly();
      return;
    }
    await gdrive.signIn();
  };

  const handleSignOut = async () => {
    await gdrive.signOut();
    setAbout(null);
    setFiles([]);
    setSharedDrives([]);
    setActiveDriveId(null);
    setSelectedIds(new Set());
    setFocusedFileId(null);
    setClipboard(null);
    setLastOrganizeUndo(null);
    setBreadcrumbs([{ id: 'root', name: 'Meu Drive' }]);
    setSection('my-drive');
    const initialHistory: DriveNavSnapshot[] = [
      {
        section: 'my-drive',
        breadcrumbs: [{ id: 'root', name: 'Meu Drive' }],
        driveId: null,
      },
    ];
    navHistoryRef.current = initialHistory;
    navHistoryIdxRef.current = 0;
    setNavHistory(initialHistory);
    setNavHistoryIdx(0);
  };

  const handleSwitchSection = (next: DriveSection) => {
    setSearchInput('');
    setDebouncedSearch('');
    if (next === 'my-drive') {
      navigateTo('my-drive', [{ id: 'root', name: 'Meu Drive' }], null);
      return;
    }
    if (next === 'shared-drives') {
      navigateTo(
        'shared-drives',
        [{ id: 'shared-drives', name: 'Drives de Equipe' }],
        null
      );
      return;
    }
    const labelMap: Record<Exclude<DriveSection, 'my-drive' | 'shared-drives'>, string> = {
      shared: 'Compartilhados comigo',
      starred: 'Com estrela',
      recent: 'Recentes',
      trash: 'Lixeira',
    };
    navigateTo(next, [{ id: next, name: labelMap[next] }], null);
  };

  const handleOpenSharedDrive = (drive: SharedDriveInfo) => {
    setSearchInput('');
    navigateTo(
      'shared-drives',
      [
        { id: 'shared-drives', name: 'Drives de Equipe' },
        { id: drive.id, name: drive.name },
      ],
      drive.id
    );
  };

  const handleOpenFolder = (folder: DriveFile) => {
    if (section === 'trash') return;
    setSearchInput('');
    const targetId = folder.shortcutDetails?.targetId || folder.id;

    if (section === 'shared-drives' && activeDriveId) {
      const existingIdx = breadcrumbs.findIndex((item) => item.id === targetId);
      const nextCrumbs =
        existingIdx >= 0
          ? breadcrumbs.slice(0, existingIdx + 1)
          : [...breadcrumbs, { id: targetId, name: folder.name }];
      navigateTo('shared-drives', nextCrumbs, activeDriveId);
      return;
    }

    if (section !== 'my-drive') {
      navigateTo(
        'my-drive',
        [
          { id: 'root', name: 'Meu Drive' },
          { id: targetId, name: folder.name },
        ],
        folder.driveId ?? null
      );
      return;
    }
    const existingIdx = breadcrumbs.findIndex((item) => item.id === targetId);
    const nextCrumbs =
      existingIdx >= 0
        ? breadcrumbs.slice(0, existingIdx + 1)
        : [...breadcrumbs, { id: targetId, name: folder.name }];
    navigateTo('my-drive', nextCrumbs, activeDriveId);
  };

  const handleBreadcrumbClick = (index: number) => {
    setSearchInput('');
    const nextCrumbs = breadcrumbs.slice(0, index + 1);
    if (section === 'shared-drives') {
      navigateTo('shared-drives', nextCrumbs, index === 0 ? null : activeDriveId);
      return;
    }
    navigateTo('my-drive', nextCrumbs, null);
  };

  const toggleSelectFile = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setFocusedFileId(id);
  };

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleFiles.map((f) => f.id)));
    }
  };

  const executeDownloadOrSave = async (
    file: DriveFile,
    destination: 'download' | 'local-hd',
    exportOption?: WorkspaceExportOption
  ) => {
    if (!accessToken) return;
    setBusyFileId(file.id);
    try {
      const { blob, filename } = await downloadDriveFileBlob(
        accessToken,
        file,
        exportOption
      );
      if (destination === 'local-hd' && onSaveBlobToLocalHd) {
        await onSaveBlobToLocalHd(blob, filename);
        onNotify({
          type: 'success',
          title: 'Salvo no HD conectado',
          description: `"${filename}" gravado em ${localRootName || 'sua pasta local'}.`,
        });
      } else {
        downloadBlobAsFile(blob, filename);
        onNotify({
          type: 'success',
          title: 'Download concluído',
          description: filename,
        });
      }
    } catch (err) {
      handleDriveError(
        err,
        destination === 'local-hd'
          ? 'Erro ao salvar arquivo no HD local'
          : 'Erro ao baixar arquivo do Google Drive'
      );
    } finally {
      setBusyFileId(null);
    }
  };

  const handleRequestDownload = (
    file: DriveFile,
    destination: 'download' | 'local-hd'
  ) => {
    if (isDriveFolder(file)) return;
    if (isGoogleWorkspaceDoc(file.mimeType)) {
      const options = getWorkspaceExportOptions(file.mimeType);
      if (options.length > 1) {
        setExportModalFile({ file, destination });
        return;
      }
      void executeDownloadOrSave(file, destination, options[0]);
      return;
    }
    void executeDownloadOrSave(file, destination);
  };

  const handleBatchDownloadZip = async (overrideTargets?: DriveFile[]) => {
    if (!accessToken) return;
    const targets = overrideTargets && overrideTargets.length > 0 ? overrideTargets : selectedFiles;
    if (targets.length === 0) {
      onNotify({
        type: 'warning',
        title: 'Selecione ao menos um arquivo ou pasta',
        description: 'Marque arquivos ou pastas para baixar compactados em .ZIP.',
      });
      return;
    }
    setExportingZip(true);
    setBatchProgress({
      label: 'Mapeando arquivos e subpastas do Google Drive...',
      current: 0,
      total: targets.length,
    });
    try {
      const collected = await collectDriveFilesRecursive(accessToken, targets, {
        maxFiles: 500,
        driveId: activeDriveId || undefined,
        onProgress: (count, folderName) => {
          setBatchProgress({
            label: `Mapeando "${folderName}" (${count} arquivo(s))...`,
            current: Math.min(count, 500),
            total: 500,
          });
        },
      });

      if (collected.length === 0) {
        onNotify({
          type: 'info',
          title: 'Nenhum arquivo encontrado',
          description: 'As pastas selecionadas não contêm arquivos para compactar.',
        });
        return;
      }

      const zip = new JSZip();
      const usedPaths = new Set<string>();
      for (let i = 0; i < collected.length; i += 1) {
        const entry = collected[i];
        setBatchProgress({
          label: `Baixando para .ZIP: ${entry.relativeDir ? `${entry.relativeDir}/` : ''}${entry.file.name}`,
          current: i + 1,
          total: collected.length,
        });
        const { blob, filename } = await downloadDriveFileBlob(accessToken, entry.file);
        const rawPath = entry.relativeDir ? `${entry.relativeDir}/${filename}` : filename;
        let unique = rawPath;
        let suffix = 2;
        while (usedPaths.has(unique.toLowerCase())) {
          const lastSlash = rawPath.lastIndexOf('/');
          const dirPart = lastSlash >= 0 ? rawPath.slice(0, lastSlash + 1) : '';
          const namePart = lastSlash >= 0 ? rawPath.slice(lastSlash + 1) : rawPath;
          const dot = namePart.lastIndexOf('.');
          unique =
            dot > 0
              ? `${dirPart}${namePart.slice(0, dot)} (${suffix})${namePart.slice(dot)}`
              : `${dirPart}${namePart} (${suffix})`;
          suffix += 1;
        }
        usedPaths.add(unique.toLowerCase());
        zip.file(unique, blob);
      }

      setBatchProgress({
        label: 'Gerando arquivo .ZIP...',
        current: collected.length,
        total: collected.length,
      });
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const baseTitle =
        targets.length === 1
          ? targets[0].name
          : currentFolder.name || 'google-drive';
      const archiveName = `${baseTitle.replace(/[\\/:*?"<>|]+/g, '_') || 'google-drive'}.zip`;
      downloadBlobAsFile(zipBlob, archiveName);
      onNotify({
        type: 'success',
        title: 'Arquivo .ZIP baixado',
        description: `${collected.length} arquivo(s) compactados em ${archiveName}.`,
      });
    } catch (err) {
      handleDriveError(err, 'Erro ao gerar arquivo .ZIP do Google Drive');
    } finally {
      setExportingZip(false);
      setBatchProgress(null);
    }
  };

  const handleConfirmExtractZip = async () => {
    if (!accessToken || !extractZipModal) return;
    const { file, createSubfolder } = extractZipModal;
    setExtractZipModal(null);
    setMutationBusy(true);
    setBatchProgress({
      label: `Baixando "${file.name}" para extrair...`,
      current: 0,
      total: 1,
    });
    try {
      const { blob } = await downloadDriveFileBlob(accessToken, file);
      const archive = await JSZip.loadAsync(blob);
      const zipEntries = Object.values(archive.files).filter(
        (entry) =>
          !entry.dir &&
          !entry.name.startsWith('__MACOSX/') &&
          !entry.name.endsWith('/.DS_Store') &&
          entry.name !== '.DS_Store'
      );

      if (zipEntries.length === 0) {
        onNotify({
          type: 'info',
          title: 'Arquivo .ZIP vazio',
          description: `"${file.name}" não possui arquivos para extrair.`,
        });
        return;
      }

      const currentParentId =
        section === 'my-drive' || (section === 'shared-drives' && activeDriveId)
          ? currentFolder.id
          : 'root';

      let extractRootId = currentParentId;
      let destLabel =
        section === 'my-drive' || (section === 'shared-drives' && activeDriveId)
          ? currentFolder.name
          : 'Meu Drive';

      if (createSubfolder) {
        const folderBaseName =
          file.name.replace(/\.zip$/i, '').trim() || 'Extraído';
        const createdFolder = await createDriveFolder(
          accessToken,
          folderBaseName,
          currentParentId
        );
        extractRootId = createdFolder.id;
        destLabel = `${destLabel} / ${createdFolder.name}`;
      }

      const folderCache = new Map<string, string>();
      for (let i = 0; i < zipEntries.length; i += 1) {
        const entry = zipEntries[i];
        const cleanRel = entry.name
          .replace(/\\/g, '/')
          .replace(/^\/+/, '')
          .split('/')
          .filter((seg) => seg && seg !== '.' && seg !== '..')
          .join('/');
        if (!cleanRel) continue;
        const filename = cleanRel.split('/').pop() || 'arquivo';
        setBatchProgress({
          label: `Extraindo (${i + 1}/${zipEntries.length}): ${cleanRel}`,
          current: i + 1,
          total: zipEntries.length,
        });
        const fileBlob = await entry.async('blob');
        const uploadFileObj = new globalThis.File([fileBlob], filename, {
          type: fileBlob.type || 'application/octet-stream',
        });
        await uploadDriveFileWithPath(
          accessToken,
          uploadFileObj,
          extractRootId,
          cleanRel,
          folderCache
        );
      }

      onNotify({
        type: 'success',
        title: '.ZIP extraído no Google Drive',
        description: `${zipEntries.length} arquivo(s) enviados para "${destLabel}".`,
      });
      await loadFiles();
      await loadAbout(accessToken);
    } catch (err) {
      handleDriveError(err, 'Não foi possível extrair o arquivo .ZIP no Drive');
    } finally {
      setMutationBusy(false);
      setBatchProgress(null);
    }
  };

  const handleOpenPreview = useCallback(
    async (file: DriveFile) => {
      if (!accessToken || isDriveFolder(file)) return;

      const seq = ++previewRequestSeqRef.current;
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }

      const { kind } = classifyDriveMime(file.mimeType);
      const isWorkspace = isGoogleWorkspaceDoc(file.mimeType);
      const pdfOption = isWorkspace
        ? getWorkspaceExportOptions(file.mimeType).find(
            (o) => o.mimeType === 'application/pdf'
          )
        : undefined;

      setPreview({
        file,
        loading: true,
        error: null,
        objectUrl: null,
        textContent: null,
        mimeType: file.mimeType,
        filename: file.name,
        blob: null,
      });

      try {
        const { blob, filename, mimeType } = await downloadDriveFileBlob(
          accessToken,
          file,
          pdfOption
        );

        if (previewRequestSeqRef.current !== seq) return;

        const isTextLike =
          kind === 'code' ||
          mimeType.startsWith('text/') ||
          mimeType === 'application/json';

        if (isTextLike && blob.size <= 1_500_000) {
          const text = await blob.text();
          if (previewRequestSeqRef.current !== seq) return;
          setPreview({
            file,
            loading: false,
            error: null,
            objectUrl: null,
            textContent: text,
            mimeType,
            filename,
            blob,
          });
          return;
        }

        const objectUrl = URL.createObjectURL(blob);
        if (previewRequestSeqRef.current !== seq) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        previewObjectUrlRef.current = objectUrl;
        setPreview({
          file,
          loading: false,
          error: null,
          objectUrl,
          textContent: null,
          mimeType,
          filename,
          blob,
        });
      } catch (err) {
        if (previewRequestSeqRef.current !== seq) return;
        if (err instanceof DriveAuthError) {
          setPreview(null);
          handleDriveError(err, 'Sessão expirada');
          return;
        }
        setPreview({
          file,
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível pré-visualizar este arquivo.',
          objectUrl: null,
          textContent: null,
          mimeType: file.mimeType,
          filename: file.name,
          blob: null,
        });
      }
    },
    [accessToken, handleDriveError]
  );

  const closePreview = useCallback(() => {
    previewRequestSeqRef.current += 1;
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
    setPreview(null);
  }, []);

  // Run Automatic Folder Organization inside Google Drive
  const handleRunDriveOrganize = async (
    groups: OrganizeFolderPlanGroup[],
    options: OrganizeExecutionOptions
  ) => {
    if (!accessToken) return;
    const baseParentId = writableFolderId;
    const baseParentName = writableFolderName;

    const allOps: Array<{ targetSubpath: string; file: DriveFile }> = [];
    for (const group of groups) {
      for (const entry of group.files) {
        const driveFile = driveEntriesById.get(entry.path);
        if (driveFile && !isDriveFolder(driveFile)) {
          allOps.push({ targetSubpath: group.folderName, file: driveFile });
        }
      }
    }

    if (allOps.length === 0) return;

    setOrganizerOpen(false);
    setBatchProgress({
      label: 'Preparando pastas no Google Drive...',
      current: 0,
      total: allOps.length,
    });

    const folderCache = new Map<string, string>();
    const moveLog: DriveUndoOrganizeRecord['moves'] = [];
    let completed = 0;

    try {
      for (const op of allOps) {
        setBatchProgress({
          label: `${options.operation === 'copy' ? 'Copiando' : 'Movendo'} "${op.file.name}" → ${op.targetSubpath}`,
          current: completed + 1,
          total: allOps.length,
        });

        const destFolderId = await ensureDriveFolderPath(
          accessToken,
          baseParentId,
          op.targetSubpath,
          folderCache
        );

        if (options.operation === 'copy') {
          await copyDriveFile(accessToken, op.file.id, {
            name: op.file.name,
            parentId: destFolderId,
          });
        } else {
          const oldParents = op.file.parents ?? [baseParentId];
          if (!oldParents.includes(destFolderId)) {
            await moveDriveFile(accessToken, op.file.id, oldParents, destFolderId);
            moveLog.push({
              fileId: op.file.id,
              fileName: op.file.name,
              fromParentId: oldParents[0] || baseParentId,
              toParentId: destFolderId,
            });
          }
        }
        completed += 1;
      }

      if (moveLog.length > 0) {
        setLastOrganizeUndo({
          createdAt: Date.now(),
          sourceFolderId: baseParentId,
          sourceFolderName: baseParentName,
          moves: moveLog,
        });
      }

      onNotify({
        type: 'success',
        title: 'Organização no Google Drive concluída',
        description: `${completed} ${completed === 1 ? 'arquivo organizado' : 'arquivos organizados'} em ${groups.length} ${groups.length === 1 ? 'pasta' : 'pastas'}.`,
      });
      await loadFiles();
      await loadAbout(accessToken);
    } catch (err) {
      handleDriveError(err, 'Erro durante a organização automática do Google Drive');
    } finally {
      setBatchProgress(null);
    }
  };

  // Run Batch Rename inside Google Drive
  const handleRunDriveBatchRename = async (
    plans: { entry: LocalEntry; newName: string }[]
  ) => {
    if (!accessToken || plans.length === 0) return;
    setBatchRenameOpen(false);
    setBatchProgress({
      label: 'Renomeando itens no Google Drive...',
      current: 0,
      total: plans.length,
    });
    let renamedCount = 0;
    try {
      for (let i = 0; i < plans.length; i += 1) {
        const plan = plans[i];
        setBatchProgress({
          label: `Renomeando "${plan.entry.name}" → "${plan.newName}"`,
          current: i + 1,
          total: plans.length,
        });
        await renameDriveFile(accessToken, plan.entry.path, plan.newName);
        renamedCount += 1;
      }
      onNotify({
        type: 'success',
        title: 'Renomeação em lote concluída',
        description: `${renamedCount} ${renamedCount === 1 ? 'item renomeado' : 'itens renomeados'} no Google Drive.`,
      });
      await loadFiles();
    } catch (err) {
      handleDriveError(err, 'Erro ao renomear arquivos em lote');
    } finally {
      setBatchProgress(null);
    }
  };

  // Duplicate & Storage Audit scan (up to 1,200 files with live progress & cancel)
  const handleCancelAuditScan = useCallback(() => {
    auditAbortRef.current?.abort();
  }, []);

  const runDriveAuditScan = useCallback(
    async (scope: 'folder' | 'all-drive') => {
      if (!accessToken) return;
      auditAbortRef.current?.abort();
      const controller = new AbortController();
      auditAbortRef.current = controller;
      setAuditLoading(true);
      setAuditScannedCount(0);
      try {
        if (scope === 'folder') {
          const localOnly = files.filter((f) => !isDriveFolder(f) && !f.trashed);
          setAuditFiles(localOnly);
          setAuditScannedCount(localOnly.length);
        } else {
          const scanned = await listDriveFilesForAudit(accessToken, {
            maxFiles: 1200,
            signal: controller.signal,
            onProgress: (count) => {
              setAuditScannedCount(count);
            },
          });
          setAuditFiles(scanned);
          setAuditScannedCount(scanned.length);
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          // User cancelled deep scan cleanly; keep whatever partial files exist
        } else {
          handleDriveError(err, 'Não foi possível analisar o Google Drive');
        }
      } finally {
        if (auditAbortRef.current === controller) {
          auditAbortRef.current = null;
        }
        setAuditLoading(false);
      }
    },
    [accessToken, files, handleDriveError]
  );

  const handleOpenAudit = (scope: 'folder' | 'all-drive' = 'folder') => {
    setAuditScope(scope);
    setAuditOpen(true);
    void runDriveAuditScan(scope);
  };

  // Explicit confirmation handlers for mutations
  const handleConfirmCreateFolder = async (overrideName?: string) => {
    const trimmed = (overrideName ?? newFolderName).trim();
    if (!accessToken || !trimmed) return;
    setMutationBusy(true);
    try {
      const parentId = writableFolderId;
      await createDriveFolder(accessToken, trimmed, parentId);
      setCreateFolderOpen(false);
      setNewFolderName('');
      onNotify({
        type: 'success',
        title: 'Pasta criada no Google Drive',
        description: `"${trimmed}" adicionada em ${writableFolderName}.`,
      });
      await loadFiles();
      await loadAbout(accessToken);
    } catch (err) {
      handleDriveError(err, 'Não foi possível criar a pasta');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleConfirmCreateFoldersBatch = async (folderPaths: string[]) => {
    if (!accessToken || folderPaths.length === 0) return;
    setMutationBusy(true);
    try {
      const rootParentId = writableFolderId;
      // Cache intermediate created folder IDs so nested paths like "2026/Jan" and "2026/Fev" share "2026".
      const createdByPath = new Map<string, string>();
      // Seed with already visible folders in the current directory to avoid unnecessary duplicates.
      for (const f of files) {
        if (f.mimeType === 'application/vnd.google-apps.folder' && !f.trashed) {
          createdByPath.set(f.name.toLowerCase(), f.id);
        }
      }
      let createdCount = 0;
      for (const rawPath of folderPaths) {
        const segments = rawPath.split('/').filter(Boolean);
        let parentId = rootParentId;
        let accPath = '';
        for (const seg of segments) {
          accPath = accPath ? `${accPath}/${seg}` : seg;
          const key = accPath.toLowerCase();
          const existingId = createdByPath.get(key);
          if (existingId) {
            parentId = existingId;
          } else {
            const created = await createDriveFolder(accessToken, seg, parentId);
            createdByPath.set(key, created.id);
            parentId = created.id;
            createdCount += 1;
          }
        }
      }
      setCreateFolderOpen(false);
      setNewFolderName('');
      onNotify({
        type: 'success',
        title: `${createdCount} ${createdCount === 1 ? 'pasta criada' : 'pastas criadas'} no Google Drive`,
        description: `Criadas dentro de ${writableFolderName}.`,
      });
      await loadFiles();
      await loadAbout(accessToken);
    } catch (err) {
      handleDriveError(err, 'Não foi possível criar as pastas');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleConfirmCreateFile = async () => {
    if (!accessToken || !createFileModalType) return;
    const trimmed = newFileName.trim();
    if (!trimmed) return;
    setMutationBusy(true);
    try {
      const parentId = writableFolderId;
      const destLabel = writableFolderName;

      if (
        createFileModalType === 'doc' ||
        createFileModalType === 'sheet' ||
        createFileModalType === 'slide'
      ) {
        const created = await createGoogleWorkspaceFile(accessToken, {
          name: trimmed,
          kind: createFileModalType,
          parentId,
        });
        setCreateFileModalType(null);
        setNewFileName('');
        setCreatedWorkspaceFile(created);
        onNotify({
          type: 'success',
          title: 'Documento Google criado',
          description: `"${created.name}" adicionado em ${destLabel}.`,
        });
        await loadFiles();
        await loadAbout(accessToken);
        return;
      }

      const file = await createBlankFileForDrive(createFileModalType, trimmed);
      const created = await uploadDriveFile(accessToken, file, parentId);
      setCreateFileModalType(null);
      setNewFileName('');
      onNotify({
        type: 'success',
        title: 'Arquivo criado no Google Drive',
        description: `"${created.name}" adicionado em ${destLabel}.`,
      });
      await loadFiles();
      await loadAbout(accessToken);
      if (onOpenEntryInStudio) {
        const entry: LocalEntry = {
          ...driveFileToLocalEntry(created, currentFolderPathLabel),
          path: `gdrive://${created.id}/${created.name}`,
          fallbackFile: file,
          size: file.size,
          mimeType: file.type || created.mimeType,
        };
        onOpenEntryInStudio(entry, {
          driveFile: created,
          exportedFromWorkspace: false,
          parentFolderId: parentId,
        });
      }
    } catch (err) {
      handleDriveError(err, 'Não foi possível criar o arquivo');
    } finally {
      setMutationBusy(false);
    }
  };

  // Studio Integration Helpers (materialize Drive files on-demand into LocalEntry for full Studio Editors, Media & Tools)
  const materializeFilesWithProgress = useCallback(
    async (
      targets: DriveFile[],
      label: string
    ): Promise<Array<{ entry: LocalEntry; driveFile: DriveFile; exportedFromWorkspace: boolean }>> => {
      if (!accessToken || targets.length === 0) return [];
      const results: Array<{
        entry: LocalEntry;
        driveFile: DriveFile;
        exportedFromWorkspace: boolean;
      }> = [];
      setBatchProgress({ label, current: 0, total: targets.length });
      try {
        for (let i = 0; i < targets.length; i += 1) {
          const item = targets[i];
          setBatchProgress({
            label: `${label}: ${item.name}`,
            current: i + 1,
            total: targets.length,
          });
          const mat = await materializeDriveFileAsLocalEntry(
            accessToken,
            item,
            currentFolderPathLabel
          );
          results.push({
            entry: mat.entry,
            driveFile: item,
            exportedFromWorkspace: mat.exportedFromWorkspace,
          });
        }
        return results;
      } catch (err) {
        handleDriveError(err, 'Não foi possível carregar arquivo do Google Drive');
        return [];
      } finally {
        setBatchProgress(null);
      }
    },
    [accessToken, currentFolderPathLabel, handleDriveError]
  );

  const handleOpenFileInStudio = useCallback(
    async (file: DriveFile) => {
      if (!accessToken || isDriveFolder(file)) return;
      if (!onOpenEntryInStudio) {
        await handleOpenPreview(file);
        return;
      }
      setBusyFileId(file.id);
      try {
        const { entry, exportedFromWorkspace } = await materializeDriveFileAsLocalEntry(
          accessToken,
          file,
          currentFolderPathLabel
        );
        const parentId = file.parents?.[0] || writableFolderId;
        const siblingDriveFiles = visibleFiles.filter((f) => !isDriveFolder(f));
        onOpenEntryInStudio(entry, {
          driveFile: file,
          exportedFromWorkspace,
          parentFolderId: parentId,
          siblingDriveFiles,
          siblingEntries: siblingDriveFiles.map((f) => ({
            ...driveFileToLocalEntry(f, currentFolderPathLabel),
            path: `gdrive://${f.id}/${f.name}`,
          })),
        });
      } catch (err) {
        handleDriveError(err, 'Não foi possível abrir o arquivo no Studio');
      } finally {
        setBusyFileId(null);
      }
    },
    [
      accessToken,
      currentFolderPathLabel,
      handleDriveError,
      handleOpenPreview,
      onOpenEntryInStudio,
      visibleFiles,
      writableFolderId,
    ]
  );

  const handleOpenFileSideBySide = useCallback(
    async (file: DriveFile) => {
      if (!accessToken || !onOpenEntrySideBySide || isDriveFolder(file)) return;
      setBusyFileId(file.id);
      try {
        const { entry, exportedFromWorkspace } = await materializeDriveFileAsLocalEntry(
          accessToken,
          file,
          currentFolderPathLabel
        );
        const parentId = file.parents?.[0] || writableFolderId;
        onOpenEntrySideBySide(entry, {
          driveFile: file,
          exportedFromWorkspace,
          parentFolderId: parentId,
        });
      } catch (err) {
        handleDriveError(err, 'Não foi possível abrir o arquivo lado a lado');
      } finally {
        setBusyFileId(null);
      }
    },
    [
      accessToken,
      currentFolderPathLabel,
      handleDriveError,
      onOpenEntrySideBySide,
      writableFolderId,
    ]
  );

  const handlePlayDriveAudioSingle = useCallback(
    async (file: DriveFile, mode: 'dock' | 'pip' = 'dock') => {
      if (!accessToken || !onPlayDriveAudio || isDriveFolder(file)) return;
      setBusyFileId(file.id);
      try {
        const { entry } = await materializeDriveFileAsLocalEntry(
          accessToken,
          file,
          currentFolderPathLabel
        );
        onPlayDriveAudio(entry, [entry], mode);
      } catch (err) {
        handleDriveError(err, 'Não foi possível reproduzir o áudio');
      } finally {
        setBusyFileId(null);
      }
    },
    [accessToken, currentFolderPathLabel, handleDriveError, onPlayDriveAudio]
  );

  const handleEnqueueDriveAudioFiles = useCallback(
    async (targets: DriveFile[], position: 'next' | 'end') => {
      if (!onEnqueueDriveAudio || targets.length === 0) return;
      const loaded = await materializeFilesWithProgress(
        targets,
        position === 'next' ? 'Preparando áudio para tocar a seguir' : 'Adicionando à fila de reprodução'
      );
      if (loaded.length > 0) {
        onEnqueueDriveAudio(
          loaded.map((r) => r.entry),
          position
        );
      }
    },
    [materializeFilesWithProgress, onEnqueueDriveAudio]
  );

  const handlePlayDriveVideoPipSingle = useCallback(
    async (file: DriveFile) => {
      if (!accessToken || !onPlayDriveVideoPip || isDriveFolder(file)) return;
      setBusyFileId(file.id);
      try {
        const { entry } = await materializeDriveFileAsLocalEntry(
          accessToken,
          file,
          currentFolderPathLabel
        );
        onPlayDriveVideoPip(entry);
      } catch (err) {
        handleDriveError(err, 'Não foi possível abrir o vídeo em PiP');
      } finally {
        setBusyFileId(null);
      }
    },
    [accessToken, currentFolderPathLabel, handleDriveError, onPlayDriveVideoPip]
  );

  const handleConvertDriveItem = useCallback(
    async (file: DriveFile, targetExt: string) => {
      if (!onConvertDriveEntry || isDriveFolder(file)) return;
      const loaded = await materializeFilesWithProgress(
        [file],
        `Preparando "${file.name}" para converter (.${targetExt.toUpperCase()})`
      );
      if (loaded[0]) {
        onConvertDriveEntry(loaded[0].entry, targetExt);
      }
    },
    [materializeFilesWithProgress, onConvertDriveEntry]
  );

  const handleOptimizeDriveItem = useCallback(
    async (file: DriveFile) => {
      if (!onOptimizeDriveEntry || isDriveFolder(file)) return;
      const loaded = await materializeFilesWithProgress(
        [file],
        `Preparando "${file.name}" para otimizar`
      );
      if (loaded[0]) {
        onOptimizeDriveEntry(loaded[0].entry);
      }
    },
    [materializeFilesWithProgress, onOptimizeDriveEntry]
  );

  const handleConvertDriveVideoItemToMp3 = useCallback(
    async (file: DriveFile) => {
      if (!onConvertDriveVideoToMp3 || isDriveFolder(file)) return;
      const loaded = await materializeFilesWithProgress(
        [file],
        `Carregando "${file.name}" para extrair áudio .MP3`
      );
      if (loaded[0]) {
        onConvertDriveVideoToMp3(loaded[0].entry);
      }
    },
    [materializeFilesWithProgress, onConvertDriveVideoToMp3]
  );

  const handleLaunchDriveTool = async (
    tool:
      | 'gallery'
      | 'audio-queue'
      | 'batch-images'
      | 'batch-pdf'
      | 'ocr'
      | 'privacy'
      | 'integrity'
      | 'compare'
      | 'vault'
      | 'dossier'
  ) => {
    setToolsMenuOpen(false);
    const pool = (selectedFiles.length > 0 ? selectedFiles : visibleFiles).filter(
      (f) => !isDriveFolder(f)
    );
    if (pool.length === 0) {
      onNotify({
        type: 'info',
        title: 'Nenhum arquivo disponível',
        description: 'Abra uma pasta com arquivos ou selecione os itens desejados.',
      });
      return;
    }

    if (tool === 'gallery' && onOpenDrivePhotoGallery) {
      const imgs = pool.filter((f) => classifyDriveMime(f.mimeType).kind === 'image').slice(0, 30);
      if (imgs.length === 0) {
        onNotify({ type: 'info', title: 'Nenhuma imagem nesta seleção ou pasta' });
        return;
      }
      const loaded = await materializeFilesWithProgress(imgs, 'Carregando fotos para a Galeria');
      if (loaded.length > 0) {
        onOpenDrivePhotoGallery(
          loaded.map((r) => r.entry),
          loaded[0].entry.path
        );
      }
      return;
    }

    if (tool === 'audio-queue' && onPlayDriveAudio) {
      const audios = pool.filter((f) => classifyDriveMime(f.mimeType).kind === 'audio').slice(0, 20);
      if (audios.length === 0) {
        onNotify({ type: 'info', title: 'Nenhum áudio nesta seleção ou pasta' });
        return;
      }
      const loaded = await materializeFilesWithProgress(audios, 'Carregando músicas no Player');
      if (loaded.length > 0) {
        const entries = loaded.map((r) => r.entry);
        onPlayDriveAudio(entries[0], entries);
      }
      return;
    }

    if (tool === 'batch-images' && onOpenDriveBatchImages) {
      const imgs = pool.filter((f) => classifyDriveMime(f.mimeType).kind === 'image').slice(0, 25);
      if (imgs.length === 0) {
        onNotify({ type: 'info', title: 'Selecione ou abra uma pasta com imagens' });
        return;
      }
      const loaded = await materializeFilesWithProgress(imgs, 'Preparando imagens');
      if (loaded.length > 0) onOpenDriveBatchImages(loaded.map((r) => r.entry));
      return;
    }

    if (tool === 'batch-pdf' && onOpenDriveBatchPdf) {
      const pdfs = pool
        .filter((f) => classifyDriveMime(f.mimeType).kind === 'pdf')
        .slice(0, 20);
      if (pdfs.length === 0) {
        onNotify({ type: 'info', title: 'Nenhum PDF nesta seleção ou pasta' });
        return;
      }
      const loaded = await materializeFilesWithProgress(pdfs, 'Preparando PDFs');
      if (loaded.length > 0) onOpenDriveBatchPdf(loaded.map((r) => r.entry));
      return;
    }

    if (tool === 'ocr' && onOpenDriveOcr) {
      const target =
        pool.find((f) => {
          const k = classifyDriveMime(f.mimeType).kind;
          return k === 'image' || k === 'pdf';
        }) ?? pool[0];
      const loaded = await materializeFilesWithProgress([target], 'Carregando arquivo para OCR');
      if (loaded[0]) onOpenDriveOcr(loaded[0].entry);
      return;
    }

    if (tool === 'privacy' && onOpenDrivePrivacySanitizer) {
      const targets = pool.slice(0, 20);
      const loaded = await materializeFilesWithProgress(targets, 'Preparando arquivos para higienização');
      if (loaded.length > 0) onOpenDrivePrivacySanitizer(loaded.map((r) => r.entry));
      return;
    }

    if (tool === 'integrity' && onOpenDriveIntegrity) {
      const targets = pool.slice(0, 25);
      const loaded = await materializeFilesWithProgress(targets, 'Carregando arquivos para SHA-256');
      if (loaded.length > 0) onOpenDriveIntegrity(loaded.map((r) => r.entry));
      return;
    }

    if (tool === 'compare' && onOpenDriveCompare) {
      const pair = (selectedFiles.filter((f) => !isDriveFolder(f)).length >= 2
        ? selectedFiles.filter((f) => !isDriveFolder(f))
        : pool
      ).slice(0, 2);
      if (pair.length < 2) {
        onNotify({
          type: 'info',
          title: 'Selecione 2 arquivos para comparar',
          description: 'Marque dois arquivos no Google Drive para ver a comparação lado a lado.',
        });
        return;
      }
      const loaded = await materializeFilesWithProgress(pair, 'Carregando arquivos para comparar');
      if (loaded.length === 2) {
        onOpenDriveCompare([loaded[0].entry, loaded[1].entry]);
      }
      return;
    }

    if (tool === 'vault' && onOpenDriveVault) {
      const target = pool[0];
      const loaded = await materializeFilesWithProgress([target], 'Carregando arquivo para o Cofre AES-256');
      if (loaded[0]) onOpenDriveVault(loaded[0].entry);
      return;
    }

    if (tool === 'dossier' && onOpenDriveDossier) {
      const targets = pool.slice(0, 15);
      const loaded = await materializeFilesWithProgress(targets, 'Carregando arquivos para Dossiê PDF');
      if (loaded.length > 0) onOpenDriveDossier(loaded.map((r) => r.entry));
    }
  };

  const handleConfirmRename = async () => {
    if (!accessToken || !renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setMutationBusy(true);
    try {
      const updated = await renameDriveFile(accessToken, renameTarget.id, trimmed);
      setFiles((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      setRenameTarget(null);
      onNotify({
        type: 'success',
        title: 'Item renomeado no Google Drive',
        description: `"${renameTarget.name}" → "${updated.name}"`,
      });
    } catch (err) {
      handleDriveError(err, 'Não foi possível renomear o item');
    } finally {
      setMutationBusy(false);
    }
  };

  const loadMovePickerFolders = useCallback(
    async (parentId: string, driveIdOverride?: string) => {
      if (!accessToken) return;
      setMoveFoldersLoading(true);
      try {
        const list = await listDriveFolders(
          accessToken,
          parentId,
          driveIdOverride ?? moveDriveId
        );
        setMoveFolders(list);
      } catch (err) {
        handleDriveError(err, 'Não foi possível listar pastas de destino');
      } finally {
        setMoveFoldersLoading(false);
      }
    },
    [accessToken, handleDriveError, moveDriveId]
  );

  const openMoveModal = (targets: DriveFile[]) => {
    if (targets.length === 0) return;
    setMoveTargets(targets);
    if (section === 'shared-drives' && activeDriveId) {
      const rootCrumb = breadcrumbs[1] ?? {
        id: activeDriveId,
        name: currentFolder.name,
      };
      setMoveDriveId(activeDriveId);
      setMovePath([rootCrumb]);
      void loadMovePickerFolders(rootCrumb.id, activeDriveId);
    } else {
      setMoveDriveId(undefined);
      setMovePath([{ id: 'root', name: 'Meu Drive' }]);
      void loadMovePickerFolders('root', undefined);
    }
  };

  const handleConfirmMove = async () => {
    if (!accessToken || moveTargets.length === 0) return;
    const destination = movePath[movePath.length - 1] ?? {
      id: 'root',
      name: 'Meu Drive',
    };
    setMutationBusy(true);
    try {
      for (const item of moveTargets) {
        if (item.id === destination.id) continue;
        await moveDriveFile(
          accessToken,
          item.id,
          item.parents ?? [],
          destination.id
        );
      }
      setMoveTargets([]);
      setSelectedIds(new Set());
      onNotify({
        type: 'success',
        title:
          moveTargets.length === 1
            ? 'Item movido no Google Drive'
            : `${moveTargets.length} itens movidos no Google Drive`,
        description: `Destino: ${destination.name}`,
      });
      await loadFiles();
    } catch (err) {
      handleDriveError(err, 'Não foi possível mover os itens');
    } finally {
      setMutationBusy(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!accessToken || !confirmAction) return;
    setMutationBusy(true);
    try {
      if (confirmAction.kind === 'star') {
        const updated = await toggleDriveStar(
          accessToken,
          confirmAction.file.id,
          confirmAction.nextStarred
        );
        setFiles((prev) =>
          section === 'starred' && !confirmAction.nextStarred
            ? prev.filter((item) => item.id !== updated.id)
            : prev.map((item) => (item.id === updated.id ? updated : item))
        );
        onNotify({
          type: 'success',
          title: confirmAction.nextStarred
            ? 'Adicionado aos itens com estrela'
            : 'Removido dos itens com estrela',
          description: confirmAction.file.name,
        });
      } else if (confirmAction.kind === 'duplicate') {
        const parentId = confirmAction.file.parents?.[0] || writableFolderId;
        const copy = await copyDriveFile(accessToken, confirmAction.file.id, {
          name: `Cópia de ${confirmAction.file.name}`,
          parentId,
        });
        onNotify({
          type: 'success',
          title: 'Arquivo duplicado no Google Drive',
          description: copy.name,
        });
        await loadFiles();
        await loadAbout(accessToken);
      } else if (confirmAction.kind === 'paste') {
        const { clipboard: clip, targetFolder } = confirmAction;
        for (const item of clip.files) {
          if (clip.mode === 'copy') {
            if (isDriveFolder(item)) continue;
            await copyDriveFile(accessToken, item.id, {
              name: item.name,
              parentId: targetFolder.id,
            });
          } else {
            if (item.id === targetFolder.id) continue;
            await moveDriveFile(
              accessToken,
              item.id,
              item.parents ?? [],
              targetFolder.id
            );
          }
        }
        if (clip.mode === 'cut') {
          setClipboard(null);
        }
        onNotify({
          type: 'success',
          title:
            clip.mode === 'copy'
              ? 'Itens colados (cópia) no Google Drive'
              : 'Itens movidos para a pasta atual',
          description: `Destino: ${targetFolder.name}`,
        });
        await loadFiles();
        await loadAbout(accessToken);
      } else if (confirmAction.kind === 'drop-move') {
        for (const item of confirmAction.files) {
          if (item.id === confirmAction.targetFolder.id) continue;
          await moveDriveFile(
            accessToken,
            item.id,
            item.parents ?? [],
            confirmAction.targetFolder.id
          );
        }
        onNotify({
          type: 'success',
          title:
            confirmAction.files.length === 1
              ? `"${confirmAction.files[0].name}" movido`
              : `${confirmAction.files.length} itens movidos`,
          description: `Pasta: ${confirmAction.targetFolder.name}`,
        });
        await loadFiles();
      } else if (confirmAction.kind === 'undo-organize') {
        const { moves } = confirmAction.record;
        for (const m of moves) {
          await moveDriveFile(accessToken, m.fileId, [m.toParentId], m.fromParentId);
        }
        setLastOrganizeUndo(null);
        onNotify({
          type: 'success',
          title: 'Organização desfeita no Google Drive',
          description: `${moves.length} arquivos voltaram para "${confirmAction.record.sourceFolderName}".`,
        });
        await loadFiles();
      } else if (confirmAction.kind === 'trash') {
        for (const item of confirmAction.files) {
          await trashDriveFile(accessToken, item.id, true);
        }
        onNotify({
          type: 'success',
          title:
            confirmAction.files.length === 1
              ? 'Item movido para a lixeira'
              : `${confirmAction.files.length} itens movidos para a lixeira`,
        });
        await loadFiles();
        await loadAbout(accessToken);
        if (auditOpen) {
          void runDriveAuditScan(auditScope);
        }
      } else if (confirmAction.kind === 'restore') {
        for (const item of confirmAction.files) {
          await trashDriveFile(accessToken, item.id, false);
        }
        onNotify({
          type: 'success',
          title:
            confirmAction.files.length === 1
              ? 'Item restaurado da lixeira'
              : `${confirmAction.files.length} itens restaurados da lixeira`,
        });
        await loadFiles();
        await loadAbout(accessToken);
      } else if (confirmAction.kind === 'delete-permanent') {
        for (const item of confirmAction.files) {
          await permanentlyDeleteDriveFile(accessToken, item.id);
        }
        onNotify({
          type: 'success',
          title:
            confirmAction.files.length === 1
              ? 'Item excluído definitivamente'
              : `${confirmAction.files.length} itens excluídos definitivamente`,
        });
        await loadFiles();
        await loadAbout(accessToken);
      } else if (confirmAction.kind === 'empty-trash') {
        await emptyDriveTrash(accessToken);
        onNotify({
          type: 'success',
          title: 'Lixeira do Google Drive esvaziada',
        });
        await loadFiles();
        await loadAbout(accessToken);
      }
      setConfirmAction(null);
      setSelectedIds(new Set());
    } catch (err) {
      handleDriveError(err, 'Não foi possível concluir a operação no Google Drive');
    } finally {
      setMutationBusy(false);
    }
  };

  const isExternalFileDrag = (e: DragEvent): boolean => {
    if (draggedDriveIds.length > 0) return false;
    const types = Array.from(e.dataTransfer.types ?? []);
    return (
      types.includes('Files') ||
      types.includes('application/x-localdrive-paths')
    );
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (section === 'trash' && accessToken) return;
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (section === 'trash' && accessToken) return;
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!isExternalFileDrag(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDragActive(false);
    }
  };

  const handleExternalDropToFolder = async (
    e: DragEvent,
    targetFolderId: string,
    targetFolderName: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDragActive(false);
    setDropTargetFolderId(null);

    const rawLocalPaths = e.dataTransfer.getData('application/x-localdrive-paths');
    if (rawLocalPaths && onDropLocalPathsFromPane) {
      try {
        const paths = JSON.parse(rawLocalPaths) as string[];
        if (Array.isArray(paths) && paths.length > 0) {
          const sourceWsId =
            e.dataTransfer.getData('application/x-localdrive-source-workspace') ||
            null;
          onDropLocalPathsFromPane(
            paths,
            sourceWsId,
            targetFolderId,
            targetFolderName
          );
          return;
        }
      } catch {
        // ignore
      }
    }

    const captured = captureExternalDropPayload(e.dataTransfer);
    const { items, emptyArchiveDrops } =
      await collectUploadItemsFromExternalDrop(captured, {
        recoverTempFile: recoverExternalTempFile,
      });
    if (emptyArchiveDrops.length > 0) {
      const sample = emptyArchiveDrops.slice(0, 3).join(', ');
      onNotify({
        type: 'warning',
        title:
          emptyArchiveDrops.length === 1
            ? 'Arquivo do WinRAR/ZIP chegou vazio'
            : `${emptyArchiveDrops.length} arquivos do WinRAR/ZIP chegaram vazios`,
        description: `O navegador não recebeu o conteúdo de ${sample}. Extraia primeiro para uma pasta do computador ou use o botão Enviar.`,
      });
    }
    if (items.length === 0) {
      if (emptyArchiveDrops.length === 0) {
        onNotify({
          type: 'warning',
          title: 'Nenhum arquivo encontrado ao soltar',
          description:
            'Tente arrastar arquivos ou pastas diretamente do Explorador de Arquivos.',
        });
      }
      return;
    }

    gdrive.requestDriveUpload(items, {
      defaultFolderId: targetFolderId,
      defaultFolderName: targetFolderName,
    });
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (draggedDriveIds.length > 0) return;
    const types = Array.from(e.dataTransfer.types ?? []);
    if (
      !types.includes('Files') &&
      !types.includes('application/x-localdrive-paths')
    ) {
      return;
    }
    const targetId = accessToken ? writableFolderId : 'root';
    const targetName = accessToken ? writableFolderName : 'Meu Drive';
    void handleExternalDropToFolder(e, targetId, targetName);
  };

  const handleItemDragStart = (e: DragEvent, file: DriveFile) => {
    if (section === 'trash') return;
    const ids = selectedIds.has(file.id)
      ? Array.from(selectedIds)
      : [file.id];
    const draggedFiles = visibleFiles.filter((f) => ids.includes(f.id));
    setDraggedDriveIds(ids);
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('application/x-localdrive-gdrive-ids', JSON.stringify(ids));
    e.dataTransfer.setData(
      'application/x-localdrive-gdrive-pane-files',
      JSON.stringify(draggedFiles.length > 0 ? draggedFiles : [file])
    );
  };

  const handleItemDragEnd = () => {
    setDraggedDriveIds([]);
    setDropTargetFolderId(null);
  };

  const handleFolderDrop = (e: DragEvent, targetFolder: DriveFile) => {
    if (!isDriveFolder(targetFolder) || section === 'trash') return;

    const types = Array.from(e.dataTransfer.types ?? []);
    // External OS files/folders or Local HD pane files dropped onto a specific Drive subfolder
    if (
      draggedDriveIds.length === 0 &&
      (types.includes('Files') ||
        types.includes('application/x-localdrive-paths'))
    ) {
      void handleExternalDropToFolder(e, targetFolder.id, targetFolder.name);
      return;
    }

    if (draggedDriveIds.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    setDropTargetFolderId(null);
    const itemsToMove = visibleFiles.filter(
      (f) => draggedDriveIds.includes(f.id) && f.id !== targetFolder.id
    );
    setDraggedDriveIds([]);
    if (itemsToMove.length > 0) {
      setConfirmAction({
        kind: 'drop-move',
        files: itemsToMove,
        targetFolder,
      });
    }
  };

  const handleOpenContextMenu = (e: ReactMouseEvent, file: DriveFile) => {
    e.preventDefault();
    e.stopPropagation();
    setFocusedFileId(file.id);
    const menuWidth = 260;
    const menuHeight = 460;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 10);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 10);
    setContextMenu({
      kind: 'item',
      x: Math.max(8, x),
      y: Math.max(8, y),
      file,
      openSubmenu: null,
    });
  };

  const handleWorkspaceContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (section === 'trash') return;
    if (section === 'shared-drives' && !activeDriveId && !debouncedSearch) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select')) return;
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 280;
    const menuHeight = 440;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 10);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 10);
    setContextMenu({
      kind: 'workspace',
      x: Math.max(8, x),
      y: Math.max(8, y),
      openSubmenu: null,
    });
  };

  const resolveDriveShortcutFile = async (file: DriveFile): Promise<DriveFile> => {
    if (!isDriveShortcut(file) || !file.shortcutDetails?.targetId || !accessToken) {
      return file;
    }
    try {
      return await getDriveFileMetadata(accessToken, file.shortcutDetails.targetId);
    } catch {
      return file;
    }
  };

  const handleActivateDriveFile = (file: DriveFile) => {
    if (isDriveFolder(file)) {
      handleOpenFolder(file);
      return;
    }
    void (async () => {
      const target = await resolveDriveShortcutFile(file);
      if (isDriveFolder(target)) {
        handleOpenFolder(target);
        return;
      }
      const { kind } = classifyDriveMime(getEffectiveDriveMime(target));
      if (kind === 'audio' && onPlayDriveAudio) {
        await handlePlayDriveAudioSingle(target);
        return;
      }
      if (onOpenEntryInStudio) {
        await handleOpenFileInStudio(target);
        return;
      }
      await handleOpenPreview(target);
    })();
  };

  const handlePrimaryItemClick = (file: DriveFile) => {
    setFocusedFileId(file.id);
    if (openMode === 'single') {
      handleActivateDriveFile(file);
    }
  };

  const handlePrimaryItemDoubleClick = (file: DriveFile) => {
    if (openMode === 'double') {
      handleActivateDriveFile(file);
    }
  };

  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const quotaPercent = about
    ? formatDriveQuotaPercent(about.storageQuota.usage, about.storageQuota.limit)
    : null;

  const displayName =
    about?.user.displayName || user?.displayName || 'Conta Google';
  const displayEmail = about?.user.emailAddress || user?.email || '';
  const photoUrl = about?.user.photoLink || user?.photoURL || undefined;

  const directFileCount = useMemo(
    () => visibleFiles.filter((f) => !isDriveFolder(f)).length,
    [visibleFiles]
  );

  const previewableFiles = useMemo(
    () => visibleFiles.filter((f) => !isDriveFolder(f)),
    [visibleFiles]
  );

  const previewIndex = useMemo(
    () =>
      preview
        ? previewableFiles.findIndex((f) => f.id === preview.file.id)
        : -1,
    [preview, previewableFiles]
  );

  const handleStepPreview = useCallback(
    (delta: -1 | 1) => {
      if (previewIndex < 0) return;
      const nextFile = previewableFiles[previewIndex + delta];
      if (!nextFile) return;
      void handleOpenPreview(nextFile);
    },
    [handleOpenPreview, previewIndex, previewableFiles]
  );

  // Keyboard navigation inside Preview modal (Escape + Left/Right gallery arrows)
  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closePreview();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepPreview(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepPreview(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closePreview, handleStepPreview, preview]);

  const explorerKeyDownRef = useRef<(e: KeyboardEvent) => void>(() => {});
  explorerKeyDownRef.current = (e: KeyboardEvent) => {
    const hasBlockingOverlay = Boolean(
      contextMenu ||
        newMenuOpen ||
        toolsMenuOpen ||
        organizerOpen ||
        batchRenameOpen ||
        auditOpen ||
        revisionsFile ||
        createFolderOpen ||
        createFileModalType ||
        createdWorkspaceFile ||
        extractZipModal ||
        renameTarget ||
        confirmAction ||
        moveTargets.length > 0 ||
        exportModalFile ||
        preview
    );
    if (hasBlockingOverlay) return;
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      target?.isContentEditable
    ) {
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    const activeTargets =
      selectedFiles.length > 0
        ? selectedFiles
        : focusedFile
          ? [focusedFile]
          : [];

    if (mod && e.key.toLowerCase() === 'a') {
      if (visibleFiles.length === 0) return;
      e.preventDefault();
      setSelectedIds(new Set(visibleFiles.map((f) => f.id)));
      return;
    }

    if (mod && e.key.toLowerCase() === 'c') {
      const copyable = activeTargets.filter((f) => !isDriveFolder(f));
      if (section === 'trash' || copyable.length === 0) return;
      e.preventDefault();
      setClipboard({ mode: 'copy', files: copyable });
      onNotify({
        type: 'info',
        title: `${copyable.length} item(ns) copiado(s)`,
        description: 'Abra a pasta destino e pressione Ctrl+V ou "Colar aqui".',
      });
      return;
    }

    if (mod && e.key.toLowerCase() === 'x') {
      if (section === 'trash' || activeTargets.length === 0) return;
      e.preventDefault();
      setClipboard({ mode: 'cut', files: activeTargets });
      onNotify({
        type: 'info',
        title: `${activeTargets.length} item(ns) recortado(s)`,
        description: 'Abra a pasta destino e pressione Ctrl+V ou "Colar aqui".',
      });
      return;
    }

    if (mod && e.key.toLowerCase() === 'v') {
      const canPasteHere = Boolean(clipboard) && inWritableDriveFolder;
      if (!canPasteHere || !clipboard) return;
      e.preventDefault();
      setConfirmAction({
        kind: 'paste',
        clipboard,
        targetFolder: currentFolder,
      });
      return;
    }

    if (e.key === 'F2') {
      if (section === 'trash' || activeTargets.length !== 1) return;
      e.preventDefault();
      setRenameTarget(activeTargets[0]);
      setRenameValue(activeTargets[0].name);
      return;
    }

    if (e.key === 'Delete') {
      if (activeTargets.length === 0) return;
      e.preventDefault();
      setConfirmAction({
        kind: section === 'trash' ? 'delete-permanent' : 'trash',
        files: activeTargets,
      });
      return;
    }

    if (e.key === ' ' && focusedFile && section !== 'trash') {
      if (tag === 'BUTTON' || tag === 'A') return;
      e.preventDefault();
      if (isDriveFolder(focusedFile)) {
        setDetailsOpen(true);
      } else {
        void handleOpenPreview(focusedFile);
      }
      return;
    }

    if (e.key === 'Enter' && focusedFile && section !== 'trash') {
      if (tag === 'BUTTON' || tag === 'A') return;
      e.preventDefault();
      handleActivateDriveFile(focusedFile);
      return;
    }

    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && visibleFiles.length > 0) {
      e.preventDefault();
      const currentIdx = focusedFile
        ? visibleFiles.findIndex((f) => f.id === focusedFile.id)
        : -1;
      const nextIdx =
        e.key === 'ArrowDown'
          ? currentIdx < 0
            ? 0
            : Math.min(visibleFiles.length - 1, currentIdx + 1)
          : currentIdx < 0
            ? 0
            : Math.max(0, currentIdx - 1);
      const nextFile = visibleFiles[nextIdx];
      if (nextFile) {
        setFocusedFileId(nextFile.id);
        setSelectedIds(new Set([nextFile.id]));
      }
    }
  };

  // Explorer-style keyboard shortcuts on the Drive file list
  useEffect(() => {
    if (!accessToken) return;
    const listener = (e: KeyboardEvent) => explorerKeyDownRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [accessToken]);

  // Unauthenticated / Reconnect screen
  if (!authReady) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 ld-glass-main">
        <div className="flex items-center gap-3 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-blue-400" />
          <span>Verificando sessão do Google Drive...</span>
        </div>
      </div>
    );
  }

  if (!accessToken) {
    const isReconnect = authFailureReason === 'token-expired' && Boolean(user);
    return (
      <div
        className="relative flex-1 overflow-y-auto ld-glass-main flex items-center justify-center p-6"
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {dragActive && (
          <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/90 dark:bg-blue-950/85 backdrop-blur-[2px] flex flex-col items-center justify-center text-center p-6">
            <Upload className="w-10 h-10 text-blue-600 dark:text-blue-400 mb-3" />
            <p className="text-base font-semibold text-blue-900 dark:text-blue-100">
              Solte para enviar ao Google Drive
            </p>
            <p className="text-xs text-blue-700 dark:text-blue-300 mt-1">
              Você poderá conectar sua conta e escolher a pasta destino antes de enviar.
            </p>
          </div>
        )}
        <div className="w-full max-w-lg rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/70 dark:border-blue-800/70 flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                {isReconnect
                  ? 'Reconectar ao Google Drive'
                  : 'Conectar Google Drive'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isReconnect
                  ? `Sessão encerrada para ${user?.email || user?.displayName}`
                  : 'Gerencie e organize seus arquivos na nuvem direto pelo programa'}
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-5">
            {isReconnect
              ? 'Por segurança, o token de acesso do Google Drive fica guardado apenas em memória enquanto o programa está aberto. Clique abaixo para autorizar novamente.'
              : 'Associe sua conta do Google para organizar pastas automaticamente por tipo, data ou regras, renomear em lote, localizar duplicados, copiar/mover arquivos, exportar documentos e salvar direto no HD conectado.'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-6 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800">
              <FolderTree className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <span>Organização automática em pastas + renomeação em lote</span>
            </div>
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800">
              <PieChart className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>Detector de duplicados (MD5) e análise de espaço por tipo</span>
            </div>
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800">
              <HardDrive className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
              <span>Baixar em .ZIP ou salvar direto no seu HD conectado</span>
            </div>
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>Confirmação obrigatória antes de alterar ou excluir</span>
            </div>
          </div>

          {authError && (
            <div className="mb-5 px-3.5 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300 space-y-2.5">
              <p className="font-medium">{authError}</p>
              {unauthorizedDomainInfo && (
                <div className="pt-2 border-t border-red-200/70 dark:border-red-900/60 space-y-2 text-slate-700 dark:text-slate-200">
                  <p className="text-[11px] leading-relaxed">
                    Para liberar o login neste domínio publicado (ex.: Vercel), adicione o endereço abaixo em{' '}
                    <span className="font-semibold">
                      Firebase Console → Authentication → Settings → Authorized domains
                    </span>
                    :
                  </p>
                  {unauthorizedDomainInfo.hostname && (
                    <div className="flex items-center gap-2">
                      <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-800 dark:text-slate-100">
                        {unauthorizedDomainInfo.hostname}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(unauthorizedDomainInfo.hostname)
                            .then(() => {
                              setCopiedDomain(true);
                              window.setTimeout(() => setCopiedDomain(false), 2000);
                            });
                        }}
                        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 shrink-0 whitespace-nowrap"
                      >
                        {copiedDomain ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedDomain ? 'Copiado' : 'Copiar domínio'}</span>
                      </button>
                    </div>
                  )}
                  {unauthorizedDomainInfo.projectId && (
                    <a
                      href={`https://console.firebase.google.com/project/${unauthorizedDomainInfo.projectId}/authentication/settings`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 dark:text-blue-400 hover:underline"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>
                        Abrir Domínios Autorizados no Firebase ({unauthorizedDomainInfo.projectId})
                      </span>
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSignIn()}
              disabled={authBusy}
              className="inline-flex items-center justify-center gap-3 h-11 px-5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 shadow-xs transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {authBusy ? (
                <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
              ) : (
                <GoogleLogoSvg />
              )}
              <span>
                {isReconnect
                  ? 'Reconectar com o Google'
                  : 'Entrar com o Google'}
              </span>
            </button>

            {isReconnect && (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={authBusy}
                className="h-11 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                Usar outra conta
              </button>
            )}

            {onToggleSplitWithLocal && (
              <button
                type="button"
                onClick={onToggleSplitWithLocal}
                className={`inline-flex items-center gap-2 h-11 px-4 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                  splitViewOpen
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Columns2 className="w-4 h-4" />
                <span>{splitViewOpen ? 'Fechar HD Local ao lado' : 'Dividir com HD Local'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const renderFileRows = (items: DriveFile[]) => {
    const rowPadding =
      zoomLevel === 1
        ? 'py-1'
        : zoomLevel === 2
          ? 'py-1.5'
          : zoomLevel === 3
            ? density === 'compact'
              ? 'py-1.5'
              : 'py-2'
            : zoomLevel === 4
              ? 'py-2.5'
              : 'py-3';
    const iconTileClass =
      zoomLevel >= 5
        ? 'w-10 h-10 rounded-lg'
        : zoomLevel === 4
          ? 'w-9 h-9 rounded-lg'
          : zoomLevel === 1
            ? 'w-6 h-6 rounded-md'
            : density === 'compact' || zoomLevel === 2
              ? 'w-7 h-7 rounded-md'
              : 'w-8 h-8 rounded-lg';
    const iconSizeClass =
      zoomLevel >= 5
        ? 'w-6 h-6'
        : zoomLevel === 4
          ? 'w-5 h-5'
          : zoomLevel === 1
            ? 'w-3.5 h-3.5'
            : density === 'compact' || zoomLevel === 2
              ? 'w-4 h-4'
              : 'w-5 h-5';
    const nameTextClass =
      zoomLevel >= 5
        ? 'text-[15px]'
        : zoomLevel === 4
          ? 'text-sm'
          : zoomLevel === 1
            ? 'text-xs'
            : density === 'compact' || zoomLevel === 2
              ? 'text-[13px]'
              : 'text-sm';

    return items.map((file, idx) => {
      const { kind, label } = classifyDriveMime(getEffectiveDriveMime(file));
      const folder = isDriveFolder(file);
      const shortcut = isDriveShortcut(file);
      const selected = selectedIds.has(file.id);
      const focused = focusedFile?.id === file.id;
      const isBusy = busyFileId === file.id;
      const isDropHover = dropTargetFolderId === file.id;
      const sizeBytes = file.size ? Number(file.size) : 0;
      const folderColor = folder
        ? folderColors[makeDriveFolderColorKey(file.id)] ?? null
        : null;
      const folderPreset = getFolderColorPreset(folderColor);

      return (
        <div
          key={file.id}
          draggable={section !== 'trash'}
          onDragStart={(e) => handleItemDragStart(e, file)}
          onDragEnd={handleItemDragEnd}
          onDragOver={(e) => {
            if (!folder || section === 'trash') return;
            if (draggedDriveIds.length > 0 && !draggedDriveIds.includes(file.id)) {
              e.preventDefault();
              e.stopPropagation();
              if (dropTargetFolderId !== file.id) setDropTargetFolderId(file.id);
              return;
            }
            if (isExternalFileDrag(e)) {
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'copy';
              if (dropTargetFolderId !== file.id) setDropTargetFolderId(file.id);
            }
          }}
          onDragLeave={() => {
            if (dropTargetFolderId === file.id) setDropTargetFolderId(null);
          }}
          onDrop={(e) => handleFolderDrop(e, file)}
          onContextMenu={(e) => handleOpenContextMenu(e, file)}
          className={`group grid grid-cols-[32px_minmax(0,1fr)_auto] sm:grid-cols-[32px_minmax(0,1fr)_136px_176px] md:grid-cols-[32px_minmax(0,1fr)_116px_136px_176px] lg:grid-cols-[32px_minmax(0,1fr)_116px_136px_92px_176px] items-center gap-2 px-3 ${rowPadding} text-xs transition-colors ${
            isDropHover
              ? 'bg-blue-100/90 dark:bg-blue-900/50 ring-1 ring-inset ring-blue-500'
              : selected
                ? 'bg-blue-50/75 dark:bg-blue-950/40'
                : focused
                  ? 'bg-slate-100/80 dark:bg-slate-800/70'
                  : idx % 2 === 1
                    ? 'bg-slate-50/55 dark:bg-white/[0.018] hover:bg-slate-100/75 dark:hover:bg-slate-800/60'
                    : 'hover:bg-slate-100/75 dark:hover:bg-slate-800/60'
          }`}
        >
          <button
            type="button"
            onClick={() => toggleSelectFile(file.id)}
            className={`flex items-center justify-center transition-opacity ${
              selected
                ? 'text-blue-600 dark:text-blue-400 opacity-100'
                : 'text-slate-400 opacity-50 group-hover:opacity-100 hover:text-blue-600 dark:hover:text-blue-400'
            }`}
            aria-label={`Selecionar ${file.name}`}
          >
            {selected ? (
              <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => handlePrimaryItemClick(file)}
            onDoubleClick={() => handlePrimaryItemDoubleClick(file)}
            className="flex items-center gap-2.5 min-w-0 text-left"
          >
            {folder ? (
              <span
                className={`${iconTileClass} border ${folderPreset.tileClass} flex items-center justify-center shrink-0 transition-transform group-hover:scale-[1.03]`}
              >
                <DriveKindIcon
                  kind="folder"
                  folderColor={folderColor}
                  className={iconSizeClass}
                />
              </span>
            ) : (
              <span
                className={`${iconTileClass} flex items-center justify-center shrink-0`}
              >
                <DriveKindIcon kind={kind} className={iconSizeClass} />
              </span>
            )}
            <span
              className={`truncate ${nameTextClass} ${
                folder ? 'font-semibold' : 'font-medium'
              } text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-300`}
              title={file.name}
            >
              {file.name}
            </span>
            {folder && (
              <ChevronRight
                className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                aria-hidden="true"
              />
            )}
            {shortcut && (
              <span
                title="Atalho do Google Drive"
                className="inline-flex items-center gap-0.5 text-[11px] text-slate-500 dark:text-slate-400 shrink-0"
              >
                <Link2 className="w-3 h-3" />
                <span className="hidden sm:inline">Atalho</span>
              </span>
            )}
            {file.starred && (
              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
            )}
          </button>

          <span className="hidden md:block text-slate-500 dark:text-slate-400 truncate">
            {shortcut ? `Atalho · ${label}` : label}
          </span>

          <span className="hidden sm:block text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            {formatDriveDate(file.modifiedTime)}
          </span>

          <span className="hidden lg:block text-right text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
            {folder || !sizeBytes ? '—' : formatBytes(sizeBytes)}
          </span>

          <div
            className={`flex items-center justify-end gap-0.5 transition-opacity ${
              isBusy || selected
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
            }`}
          >
            {section !== 'trash' ? (
              <>
                {!folder && (
                  <>
                    {kind === 'audio' && onPlayDriveAudio && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handlePlayDriveAudioSingle(file)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-cyan-600 dark:text-slate-400 dark:hover:text-cyan-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40"
                        title="Tocar no Player de Música"
                        aria-label={`Tocar ${file.name}`}
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onOpenEntryInStudio && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleOpenFileInStudio(file)}
                        className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40"
                        title="Abrir / Editar no Studio"
                        aria-label={`Abrir ${file.name} no Studio`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleRequestDownload(file, 'download')}
                      className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40"
                      title="Baixar / Exportar"
                      aria-label={`Baixar ${file.name}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {canSaveToLocalHd && onSaveBlobToLocalHd && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRequestDownload(file, 'local-hd')}
                        className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-40"
                        title={`Salvar direto no HD (${localRootName || 'pasta local'})`}
                        aria-label={`Salvar ${file.name} no HD conectado`}
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      kind: 'star',
                      file,
                      nextStarred: !file.starred,
                    })
                  }
                  className="p-1.5 rounded-md text-slate-500 hover:text-amber-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                  title={
                    file.starred ? 'Remover estrela' : 'Marcar com estrela'
                  }
                  aria-label={`Estrela para ${file.name}`}
                >
                  <Star
                    className={`w-3.5 h-3.5 ${
                      file.starred ? 'text-amber-500 fill-amber-400' : ''
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRenameTarget(file);
                    setRenameValue(file.name);
                  }}
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                  title="Renomear"
                  aria-label={`Renomear ${file.name}`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => openMoveModal([file])}
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                  title="Mover para outra pasta"
                  aria-label={`Mover ${file.name}`}
                >
                  <FolderInput className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({ kind: 'trash', files: [file] })
                  }
                  className="p-1.5 rounded-md text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                  title="Mover para a lixeira"
                  aria-label={`Mover ${file.name} para a lixeira`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      kind: 'restore',
                      files: [file],
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Restaurar</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      kind: 'delete-permanent',
                      files: [file],
                    })
                  }
                  className="p-1.5 rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                  title="Excluir definitivamente"
                  aria-label={`Excluir ${file.name} definitivamente`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      );
    });
  };

  const renderGridCards = (items: DriveFile[], showSectionHeaders = true) => {
    const folderItems = items.filter((f) => isDriveFolder(f));
    const fileItems = items.filter((f) => !isDriveFolder(f));
    const gridColsClass = getResponsiveGridColsClass(zoomLevel);
    const gridGapClass = density === 'compact' || zoomLevel <= 2 ? 'gap-2.5' : 'gap-3';
    const isLargeVerticalFolder = zoomLevel >= 4;
    const isExtraLargeFolder = zoomLevel >= 5;
    const folderCardHeightClass =
      zoomLevel === 1
        ? 'min-h-[48px]'
        : zoomLevel === 2
          ? 'min-h-[62px]'
          : zoomLevel === 3
            ? density === 'compact'
              ? 'min-h-[68px]'
              : 'min-h-[78px]'
            : zoomLevel === 4
              ? 'h-[152px]'
              : 'h-[192px]';
    const fileThumbHeightClass =
      zoomLevel === 1
        ? 'h-20'
        : zoomLevel === 2
          ? 'h-24'
          : zoomLevel === 3
            ? density === 'compact'
              ? 'h-24'
              : 'h-28'
            : zoomLevel === 4
              ? 'h-36'
              : 'h-44';

    const renderFolderCard = (file: DriveFile) => {
      const shortcut = isDriveShortcut(file);
      const selected = selectedIds.has(file.id);
      const focused = focusedFile?.id === file.id;
      const isDropHover = dropTargetFolderId === file.id;
      const folderColor = folderColors[makeDriveFolderColorKey(file.id)] ?? null;
      const folderPreset = getFolderColorPreset(folderColor);

      const commonHandlers = {
        draggable: section !== 'trash',
        onDragStart: (e: React.DragEvent<HTMLDivElement>) =>
          handleItemDragStart(e, file),
        onDragEnd: handleItemDragEnd,
        onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
          if (section === 'trash') return;
          if (draggedDriveIds.length > 0 && !draggedDriveIds.includes(file.id)) {
            e.preventDefault();
            e.stopPropagation();
            if (dropTargetFolderId !== file.id) setDropTargetFolderId(file.id);
            return;
          }
          if (isExternalFileDrag(e)) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'copy';
            if (dropTargetFolderId !== file.id) setDropTargetFolderId(file.id);
          }
        },
        onDragLeave: () => {
          if (dropTargetFolderId === file.id) setDropTargetFolderId(null);
        },
        onDrop: (e: React.DragEvent<HTMLDivElement>) =>
          handleFolderDrop(e, file),
        onContextMenu: (e: React.MouseEvent<HTMLDivElement>) =>
          handleOpenContextMenu(e, file),
        onClick: () => handlePrimaryItemClick(file),
        onDoubleClick: () => handlePrimaryItemDoubleClick(file),
      };

      const cardSurfaceClass = isDropHover
        ? 'border-blue-500 ring-2 ring-blue-500/40 bg-blue-50/60 dark:bg-blue-950/50'
        : selected
          ? 'border-blue-500 ring-1 ring-blue-500/35 bg-blue-50/40 dark:bg-blue-950/35'
          : focused
            ? 'border-blue-400/70 dark:border-blue-400/50 ring-1 ring-blue-500/30 bg-white dark:bg-slate-900'
            : `border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 ${folderPreset.cardAccentClass}`;

      if (isLargeVerticalFolder) {
        return (
          <div
            key={file.id}
            {...commonHandlers}
            className={`group relative flex flex-col justify-between ${isExtraLargeFolder ? 'p-4' : 'p-3.5'} ${folderCardHeightClass} rounded-xl border cursor-pointer select-none transition-colors ${cardSurfaceClass}`}
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSelectFile(file.id);
                }}
                className={`p-0.5 rounded transition-opacity ${
                  selected
                    ? 'opacity-100 text-blue-600 dark:text-blue-400'
                    : 'opacity-0 group-hover:opacity-100 text-slate-400 hover:text-blue-600'
                }`}
                aria-label={`Selecionar ${file.name}`}
              >
                {selected ? (
                  <CheckSquare className="w-4 h-4" />
                ) : (
                  <Square className="w-4 h-4" />
                )}
              </button>
              <div className="flex items-center gap-0.5">
                {file.starred && (
                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenContextMenu(e, file);
                  }}
                  className="p-1 rounded-md text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-opacity"
                  aria-label={`Ações para ${file.name}`}
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 flex items-center justify-center py-1">
              <div
                className={`${isExtraLargeFolder ? 'w-20 h-20 rounded-2xl' : 'w-14 h-14 rounded-xl'} border ${folderPreset.tileClass} flex items-center justify-center transition-transform group-hover:scale-105`}
              >
                <DriveKindIcon
                  kind="folder"
                  folderColor={folderColor}
                  className={isExtraLargeFolder ? 'w-11 h-11' : 'w-8 h-8'}
                />
              </div>
            </div>

            <div className="min-w-0 text-center">
              <p
                className={`${isExtraLargeFolder ? 'text-[15px]' : 'text-sm'} font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 leading-snug break-words`}
                title={file.name}
              >
                {file.name}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {isDropHover
                  ? 'Solte para mover aqui'
                  : shortcut
                    ? 'Atalho · Pasta'
                    : file.modifiedTime
                      ? `Pasta · ${formatDriveDate(file.modifiedTime)}`
                      : 'Pasta'}
              </p>
            </div>
          </div>
        );
      }

      const tileSizeClass =
        zoomLevel === 1
          ? 'w-7 h-7 rounded-md'
          : zoomLevel === 2
            ? 'w-9 h-9 rounded-lg'
            : 'w-11 h-11 rounded-xl';
      const iconSizeClass =
        zoomLevel === 1 ? 'w-4 h-4' : zoomLevel === 2 ? 'w-5 h-5' : 'w-6 h-6';

      return (
        <div
          key={file.id}
          {...commonHandlers}
          className={`group relative flex items-center justify-between gap-2 ${zoomLevel === 1 ? 'px-2.5 py-1.5' : zoomLevel === 2 ? 'px-3 py-2' : 'px-3.5 py-2.5'} ${folderCardHeightClass} rounded-xl border cursor-pointer select-none transition-colors ${cardSurfaceClass}`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="relative shrink-0">
              <div
                className={`${tileSizeClass} border ${folderPreset.tileClass} flex items-center justify-center transition-transform group-hover:scale-[1.04]`}
              >
                <DriveKindIcon
                  kind="folder"
                  folderColor={folderColor}
                  className={iconSizeClass}
                />
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSelectFile(file.id);
                }}
                className={`absolute -top-1.5 -left-1.5 p-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 transition-opacity ${
                  selected
                    ? 'opacity-100 text-blue-600 dark:text-blue-400'
                    : 'opacity-0 group-hover:opacity-100 text-slate-400 hover:text-blue-600'
                }`}
                aria-label={`Selecionar ${file.name}`}
              >
                {selected ? (
                  <CheckSquare className="w-3.5 h-3.5" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 min-w-0">
                <span
                  className={`${zoomLevel === 1 ? 'text-xs truncate' : zoomLevel === 2 ? 'text-[13px] line-clamp-2 leading-snug' : 'text-sm line-clamp-2 leading-snug'} font-semibold text-slate-900 dark:text-slate-100 break-words`}
                  title={file.name}
                >
                  {file.name}
                </span>
                {file.starred && (
                  <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />
                )}
              </div>
              {isDropHover ? (
                <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 block mt-0.5">
                  Solte para mover
                </span>
              ) : (
                zoomLevel >= 3 && (
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                    {shortcut
                      ? 'Atalho · Pasta'
                      : file.modifiedTime
                        ? `Pasta · ${formatDriveDate(file.modifiedTime)}`
                        : 'Pasta'}
                  </p>
                )
              )}
            </div>
          </div>

          <div className="flex items-center shrink-0">
            <ChevronRight
              className="w-4 h-4 text-slate-400 dark:text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity hidden sm:block"
              aria-hidden="true"
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleOpenContextMenu(e, file);
              }}
              className="p-1 rounded-md text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-opacity"
              aria-label={`Ações para ${file.name}`}
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          </div>
        </div>
      );
    };

    const renderFileCard = (file: DriveFile) => {
      const { kind, label } = classifyDriveMime(getEffectiveDriveMime(file));
      const selected = selectedIds.has(file.id);
      const showThumb =
        Boolean(file.thumbnailLink) && !failedThumbIds.has(file.id);
      const sizeBytes = file.size ? Number(file.size) : 0;

      return (
        <div
          key={file.id}
          draggable={section !== 'trash'}
          onDragStart={(e) => handleItemDragStart(e, file)}
          onDragEnd={handleItemDragEnd}
          onContextMenu={(e) => handleOpenContextMenu(e, file)}
          className={`group relative rounded-xl border transition-colors flex flex-col overflow-hidden bg-white dark:bg-slate-900 ${
            selected
              ? 'border-blue-500 ring-1 ring-blue-500/30'
              : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <button
            type="button"
            onClick={() => toggleSelectFile(file.id)}
            className={`absolute top-2 left-2 z-10 p-1 rounded-md bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700 transition-opacity ${
              selected
                ? 'opacity-100 text-blue-600 dark:text-blue-400'
                : 'opacity-0 group-hover:opacity-100 text-slate-500 hover:text-blue-600'
            }`}
            aria-label={`Selecionar ${file.name}`}
          >
            {selected ? (
              <CheckSquare className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            ) : (
              <Square className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => handlePrimaryItemClick(file)}
            onDoubleClick={() => handlePrimaryItemDoubleClick(file)}
            className={`${fileThumbHeightClass} bg-slate-50 dark:bg-slate-950/60 flex items-center justify-center overflow-hidden border-b border-slate-100 dark:border-slate-800/80`}
          >
            {showThumb ? (
              <img
                src={file.thumbnailLink}
                alt={file.name}
                referrerPolicy="no-referrer"
                onError={() =>
                  setFailedThumbIds((prev) => new Set(prev).add(file.id))
                }
                className="w-full h-full object-cover"
              />
            ) : (
              <DriveKindIcon
                kind={kind}
                className={zoomLevel >= 4 ? 'w-11 h-11' : 'w-9 h-9'}
              />
            )}
          </button>

          <div className="p-2.5 flex-1 flex flex-col gap-1.5">
            <div className="flex items-start justify-between gap-1.5">
              <button
                type="button"
                onClick={() => handlePrimaryItemClick(file)}
                onDoubleClick={() => handlePrimaryItemDoubleClick(file)}
                className={`${zoomLevel >= 5 ? 'text-[15px] line-clamp-2 leading-snug' : zoomLevel >= 3 ? 'text-[13px] line-clamp-2 leading-snug' : 'text-xs truncate'} font-medium text-slate-800 dark:text-slate-100 text-left hover:text-blue-600 dark:hover:text-blue-400 break-words`}
                title={file.name}
              >
                {file.name}
              </button>
              {file.starred && (
                <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0 mt-0.5" />
              )}
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {label}
              {sizeBytes > 0 ? ` · ${formatBytes(sizeBytes)}` : ''}
            </p>

            <div className="mt-auto pt-1.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-1">
              {section !== 'trash' ? (
                <>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        handleRequestDownload(file, 'download')
                      }
                      className="p-1 rounded text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400"
                      title="Baixar"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {canSaveToLocalHd && onSaveBlobToLocalHd && (
                      <button
                        type="button"
                        onClick={() =>
                          handleRequestDownload(file, 'local-hd')
                        }
                        className="p-1 rounded text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400"
                        title="Salvar no HD conectado"
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setRenameTarget(file);
                        setRenameValue(file.name);
                      }}
                      className="p-1 rounded text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                      title="Renomear"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openMoveModal([file])}
                      className="p-1 rounded text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100"
                      title="Mover"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({ kind: 'trash', files: [file] })
                    }
                    className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                    title="Mover para a lixeira"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              ) : (
                <div className="flex items-center justify-between w-full">
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({ kind: 'restore', files: [file] })
                    }
                    className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                  >
                    Restaurar
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        kind: 'delete-permanent',
                        files: [file],
                      })
                    }
                    className="text-[11px] font-medium text-red-600 dark:text-red-400 hover:underline"
                  >
                    Excluir
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    };

    return (
      <div className="space-y-5">
        {folderItems.length > 0 && (
          <div>
            {showSectionHeaders && (
              <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums pb-2">
                Pastas{' '}
                <span className="font-normal opacity-75">
                  · {folderItems.length}
                </span>
              </h2>
            )}
            <div className={`grid ${gridGapClass} ${gridColsClass}`}>
              {folderItems.map(renderFolderCard)}
            </div>
          </div>
        )}

        {fileItems.length > 0 && (
          <div
            className={
              folderItems.length > 0 && showSectionHeaders
                ? 'pt-3 border-t border-slate-200/70 dark:border-slate-800/80'
                : ''
            }
          >
            {showSectionHeaders && (
              <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums pb-2">
                Arquivos{' '}
                <span className="font-normal opacity-75">
                  · {fileItems.length}
                </span>
              </h2>
            )}
            <div className={`grid ${gridGapClass} ${gridColsClass}`}>
              {fileItems.map(renderFileCard)}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="relative flex-1 min-h-0 flex flex-col ld-glass-main overflow-hidden"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden file input for uploading files */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          if (picked.length > 0) {
            gdrive.requestDriveUpload(
              picked.map((file) => ({ file })),
              {
                defaultFolderId: writableFolderId,
                defaultFolderName: writableFolderName,
              }
            );
          }
          e.target.value = '';
        }}
      />

      {/* Hidden folder input for uploading entire directory trees */}
      <input
        ref={uploadFolderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          if (picked.length > 0) {
            gdrive.requestDriveUpload(
              picked.map((file) => ({
                file,
                relativePath:
                  (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
                  file.name,
              })),
              {
                defaultFolderId: writableFolderId,
                defaultFolderName: writableFolderName,
              }
            );
          }
          e.target.value = '';
        }}
      />

      {/* Drag-and-drop upload overlay — translucent frame keeps folders visible for direct dropping */}
      {dragActive && !dropTargetFolderId && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-blue-500/80 bg-blue-500/[0.06] dark:bg-blue-400/[0.08] flex items-end justify-center p-5">
          <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white/95 dark:bg-slate-900/95 border border-blue-200 dark:border-blue-800 shadow-lg backdrop-blur-sm">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Upload className="w-4 h-4" />
            </div>
            <div className="text-left">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                Solte para enviar para &ldquo;{writableFolderName}&rdquo;
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Ou arraste diretamente sobre uma pasta visível · Subpastas são preservadas
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Account, Quota & Primary Organization Actions Bar */}
      <div className="relative z-20 px-4 sm:px-6 py-2.5 border-b ld-glass-strip flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {photoUrl && !avatarFailed ? (
            <img
              src={photoUrl}
              alt={displayName}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-blue-600 text-white text-xs font-semibold flex items-center justify-center shrink-0">
              {getInitials(displayName, displayEmail)}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                Google Drive
              </h1>
              <span className="text-xs text-slate-400">·</span>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">
                {displayEmail || displayName}
              </span>
            </div>
            {about && (
              <div className="flex items-center gap-2.5 mt-0.5">
                {quotaPercent !== null && (
                  <div className="w-28 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden shrink-0">
                    <div
                      className={`h-full rounded-full transition-all ${
                        quotaPercent >= 90
                          ? 'bg-red-500'
                          : quotaPercent >= 75
                            ? 'bg-amber-500'
                            : 'bg-blue-600 dark:bg-blue-400'
                      }`}
                      style={{ width: `${Math.max(2, quotaPercent)}%` }}
                    />
                  </div>
                )}
                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                  {formatBytes(about.storageQuota.usage)}
                  {about.storageQuota.limit > 0
                    ? ` de ${formatBytes(about.storageQuota.limit)} (${quotaPercent}%)`
                    : ' usados'}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {section !== 'trash' && (
            <>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg ld-btn-primary text-xs font-medium whitespace-nowrap shrink-0"
                title="Enviar arquivos para o Google Drive (ou arraste e solte aqui)"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Enviar arquivos</span>
              </button>
              <button
                type="button"
                onClick={() => uploadFolderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors"
                title="Enviar pasta inteira preservando subpastas"
              >
                <FolderUp className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Enviar pasta</span>
              </button>

              {/* New Folder / New Document dropdown */}
              <div ref={newMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNewMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Novo</span>
                  <ChevronDown className="w-3 h-3 opacity-70" />
                </button>
                {newMenuOpen && (
                  <div className="absolute right-0 top-full mt-1.5 z-[95] w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl py-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setNewMenuOpen(false);
                        setNewFolderName('');
                        setCreateFolderOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
                      <span>Nova pasta</span>
                    </button>
                    {(
                      [
                        ['doc', 'Documento Google', 'Novo Documento'],
                        ['sheet', 'Planilha Google', 'Nova Planilha'],
                        ['slide', 'Apresentação Google', 'Nova Apresentação'],
                      ] as const
                    ).map(([kind, label, defName]) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => {
                          setNewMenuOpen(false);
                          setNewFileName(defName);
                          setCreateFileModalType(kind);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                        <span>{label}</span>
                      </button>
                    ))}
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                    {(
                      [
                        ['docx', 'Documento Word (.docx)', 'Novo_Documento'],
                        ['xlsx', 'Planilha Excel (.xlsx)', 'Nova_Planilha'],
                        ['csv', 'Planilha CSV (.csv)', 'dados'],
                        ['md', 'Nota Markdown (.md)', 'anotacoes'],
                        ['txt', 'Texto simples (.txt)', 'notas'],
                      ] as const
                    ).map(([kind, label, defName]) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => {
                          setNewMenuOpen(false);
                          setNewFileName(defName);
                          setCreateFileModalType(kind);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <FilePlus2 className="w-3.5 h-3.5 text-blue-500" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={directFileCount === 0}
                onClick={() => setOrganizerOpen(true)}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/75 dark:bg-blue-950/50 hover:bg-blue-100/80 dark:hover:bg-blue-900/50 text-xs font-medium text-blue-700 dark:text-blue-300 whitespace-nowrap shrink-0 transition-colors disabled:opacity-40"
                title="Organizar arquivos desta pasta automaticamente em subpastas (por tipo, extensão, data, regras...)"
              >
                <FolderTree className="w-3.5 h-3.5" />
                <span>Organizar</span>
              </button>
              <button
                type="button"
                disabled={visibleFiles.length === 0}
                onClick={() => setBatchRenameOpen(true)}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors disabled:opacity-40"
                title="Renomear vários arquivos de uma vez com prefixos, numeração, data ou regex"
              >
                <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                <span className="hidden md:inline">Renomear em lote</span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenAudit('folder')}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors"
                title="Encontrar arquivos duplicados (MD5) e ver espaço ocupado por tipo"
              >
                <PieChart className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="hidden lg:inline">Duplicados e espaço</span>
              </button>

              {/* Full Studio Tools Menu on Google Drive files */}
              <div ref={toolsMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setToolsMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors"
                  title="Usar todas as ferramentas do Studio nos arquivos do Google Drive"
                >
                  <Wrench className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span className="hidden md:inline">Ferramentas</span>
                  <ChevronDown className="w-3 h-3 opacity-70" />
                </button>
                {toolsMenuOpen && (
                  <div className="absolute right-0 top-full mt-1.5 z-[95] w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl py-1.5 text-xs">
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {selectedFiles.length > 0
                        ? `Aplicar a ${selectedFiles.length} selecionado(s)`
                        : 'Aplicar aos arquivos da pasta'}
                    </div>
                    {onPlayDriveAudio && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('audio-queue')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Music2 className="w-3.5 h-3.5 text-cyan-500" />
                        <span>Tocar músicas no Player</span>
                      </button>
                    )}
                    {onOpenDrivePhotoGallery && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('gallery')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Images className="w-3.5 h-3.5 text-violet-500" />
                        <span>Galeria de Fotos (EXIF)</span>
                      </button>
                    )}
                    {onOpenDriveBatchImages && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('batch-images')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <FileImage className="w-3.5 h-3.5 text-pink-500" />
                        <span>Converter / Redimensionar Imagens</span>
                      </button>
                    )}
                    {onOpenDriveBatchPdf && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('batch-pdf')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <FileStack className="w-3.5 h-3.5 text-rose-500" />
                        <span>Ferramentas PDF em lote</span>
                      </button>
                    )}
                    {onOpenDriveDossier && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('dossier')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <FileText className="w-3.5 h-3.5 text-blue-500" />
                        <span>Montar Dossiê PDF</span>
                      </button>
                    )}
                    {onOpenDriveOcr && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('ocr')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <ScanText className="w-3.5 h-3.5 text-amber-500" />
                        <span>OCR (Extrair texto)</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                    {onOpenDriveCompare && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('compare')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <GitCompareArrows className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Comparar 2 arquivos</span>
                      </button>
                    )}
                    {onOpenDrivePrivacySanitizer && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('privacy')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <ShieldOff className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Limpar Metadados / Privacidade</span>
                      </button>
                    )}
                    {onOpenDriveIntegrity && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('integrity')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-teal-500" />
                        <span>Verificar Integridade (SHA-256)</span>
                      </button>
                    )}
                    {onOpenDriveVault && (
                      <button
                        type="button"
                        onClick={() => void handleLaunchDriveTool('vault')}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Lock className="w-3.5 h-3.5 text-slate-500" />
                        <span>Cofre Criptografado (AES-256)</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              {lastOrganizeUndo && (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      kind: 'undo-organize',
                      record: lastOrganizeUndo,
                    })
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 whitespace-nowrap shrink-0"
                  title={`Desfazer última organização (${lastOrganizeUndo.moves.length} arquivos)`}
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Desfazer organização</span>
                </button>
              )}
              {clipboard && inWritableDriveFolder && (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      kind: 'paste',
                      clipboard,
                      targetFolder: currentFolder,
                    })
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap shrink-0"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>
                    Colar aqui ({clipboard.files.length})
                  </span>
                </button>
              )}
            </>
          )}
          {onToggleSplitWithLocal && (
            <button
              type="button"
              onClick={onToggleSplitWithLocal}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                splitViewOpen
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
              title="Dividir a tela: Google Drive de um lado e HD Local do outro"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Dividir com HD</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void loadFiles();
              if (accessToken) void loadAbout(accessToken);
            }}
            disabled={loading}
            className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 inline-flex items-center justify-center shrink-0 transition-colors"
            title="Atualizar Google Drive"
            aria-label="Atualizar Google Drive"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            disabled={authBusy}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-red-50 dark:hover:bg-red-950/40 hover:border-red-200 dark:hover:border-red-900 hover:text-red-600 dark:hover:text-red-400 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0 transition-colors"
            title="Desconectar conta Google"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">Desconectar</span>
          </button>
        </div>
      </div>

      {/* Smooth 1-click session renewal banner when approaching 1h OAuth expiry */}
      {sessionExpiringSoon && (
        <div className="px-4 sm:px-6 py-2 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/35 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="truncate">
              Sessão do Google Drive expira{' '}
              {sessionMinutesLeft !== null && sessionMinutesLeft > 0
                ? `em ~${sessionMinutesLeft} min`
                : 'em breve'}
              . Renove sem perder a pasta atual.
            </span>
          </div>
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void gdrive.reconnectSmoothly()}
            className="inline-flex items-center gap-1.5 h-7 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {authBusy ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <RefreshCw className="w-3 h-3" />
            )}
            <span>Renovar com 1 clique</span>
          </button>
        </div>
      )}

      {/* Sections + Search + Filters + Sort + ViewOptionsMenu */}
      <div className="relative z-10 px-4 sm:px-6 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div
          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
          role="tablist"
          aria-label="Seções do Google Drive"
        >
          {SECTION_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSwitchSection(item.id)}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/80'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap flex-1 sm:flex-initial justify-end min-w-0">
          <div className="flex items-center gap-1 flex-1 sm:flex-initial min-w-[200px]">
            <div className="relative flex-1 sm:w-48 sm:flex-initial min-w-[130px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={
                  searchMode === 'fullText'
                    ? 'Buscar dentro do conteúdo...'
                    : 'Pesquisar por nome...'
                }
                aria-label="Pesquisar no Google Drive"
                className="w-full h-8 pl-8 pr-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label="Limpar busca"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div
              className="inline-flex h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800/80 p-0.5 shrink-0"
              role="group"
              aria-label="Modo de busca no Google Drive"
            >
              <button
                type="button"
                onClick={() => setSearchMode('name')}
                title="Buscar pelo nome do arquivo"
                className={`px-2 rounded-md text-[11px] font-medium transition-colors ${
                  searchMode === 'name'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                Nome
              </button>
              <button
                type="button"
                onClick={() => setSearchMode('fullText')}
                title="Buscar dentro do conteúdo de PDFs, Docs e textos"
                className={`px-2 rounded-md text-[11px] font-medium transition-colors ${
                  searchMode === 'fullText'
                    ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                Conteúdo
              </button>
            </div>
          </div>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as DriveFileCategory)}
            aria-label="Filtrar por tipo"
            className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={minSizeBytes}
            onChange={(e) => setMinSizeBytes(Number(e.target.value))}
            aria-label="Filtrar por tamanho mínimo"
            className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 hidden md:block"
          >
            {MIN_SIZE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={modifiedPeriod}
            onChange={(e) => setModifiedPeriod(e.target.value as DriveModifiedPeriod)}
            aria-label="Filtrar por data de modificação"
            className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {MODIFIED_PERIOD_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {section !== 'shared-drives' && (
            <select
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value as DriveOwnerFilter)}
              aria-label="Filtrar por proprietário"
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {OWNER_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {(category !== 'all' ||
            minSizeBytes > 0 ||
            modifiedPeriod !== 'all' ||
            ownerFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setCategory('all');
                setMinSizeBytes(0);
                setModifiedPeriod('all');
                setOwnerFilter('all');
              }}
              className="h-8 px-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 whitespace-nowrap"
              title="Limpar filtros de tipo, tamanho, data e proprietário"
            >
              Limpar filtros
            </button>
          )}

          <select
            value={sortOption}
            onChange={(e) => setSortOption(e.target.value as DriveSortOption)}
            aria-label="Ordenar arquivos"
            className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <ViewOptionsMenu
            viewMode={viewMode}
            density={density}
            detailsOpen={detailsOpen}
            groupBy={groupBy}
            zoomLevel={zoomLevel}
            onChangeZoomLevel={(lvl) => setZoomLevel(lvl, true)}
            onChangeViewMode={setViewMode}
            onChangeDensity={setDensity}
            onChangeGroupBy={setGroupBy}
            onToggleDetails={() => setDetailsOpen((v) => !v)}
            openMode={openMode}
            onChangeOpenMode={setOpenMode}
          />
        </div>
      </div>

      {/* Navigation Back/Forward/Up + Breadcrumbs OR Contextual Multi-Select Batch Bar */}
      <div className="px-4 sm:px-6 py-1.5 border-b border-slate-200/70 dark:border-white/[0.07] ld-glass-strip flex flex-wrap items-center justify-between gap-2 shrink-0 min-h-[40px]">
        {selectedFiles.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex items-center gap-2.5 text-xs font-medium text-blue-700 dark:text-blue-300">
              <span className="tabular-nums">
                {selectedFiles.length}{' '}
                {selectedFiles.length === 1 ? 'selecionado' : 'selecionados'}
              </span>
              <button
                type="button"
                onClick={toggleSelectAll}
                className="underline hover:no-underline"
              >
                {allVisibleSelected ? 'Desmarcar todos' : 'Selecionar todos'}
              </button>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {section !== 'trash' ? (
                <>
                  <button
                    type="button"
                    disabled={exportingZip}
                    onClick={() => void handleBatchDownloadZip()}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap disabled:opacity-40"
                  >
                    {exportingZip ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Archive className="w-3.5 h-3.5" />
                    )}
                    <span>Baixar .ZIP</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrganizerOpen(true)}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 whitespace-nowrap"
                  >
                    <FolderTree className="w-3.5 h-3.5" />
                    <span>Organizar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchRenameOpen(true)}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    <span>Renomear em lote</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClipboard({ mode: 'copy', files: selectedFiles });
                      onNotify({
                        type: 'info',
                        title: `${selectedFiles.length} item(ns) copiado(s)`,
                        description:
                          'Abra a pasta de destino no Google Drive e clique em "Colar aqui".',
                      });
                    }}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClipboard({ mode: 'cut', files: selectedFiles });
                      onNotify({
                        type: 'info',
                        title: `${selectedFiles.length} item(ns) recortado(s)`,
                        description:
                          'Abra a pasta de destino no Google Drive e clique em "Colar aqui".',
                      });
                    }}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>Recortar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openMoveModal(selectedFiles)}
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <FolderInput className="w-3.5 h-3.5" />
                    <span>Mover</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({ kind: 'trash', files: selectedFiles })
                    }
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Lixeira</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({ kind: 'restore', files: selectedFiles })
                    }
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restaurar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        kind: 'delete-permanent',
                        files: selectedFiles,
                      })
                    }
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir definitivamente</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="h-7 px-2 rounded-lg text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 w-full min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={!canGoBack}
                  onClick={handleGoBack}
                  className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-35 inline-flex items-center justify-center"
                  title="Voltar"
                  aria-label="Voltar"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canGoForward}
                  onClick={handleGoForward}
                  className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-35 inline-flex items-center justify-center"
                  title="Avançar"
                  aria-label="Avançar"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canGoUp}
                  onClick={handleGoUp}
                  className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-35 inline-flex items-center justify-center"
                  title="Subir para pasta pai"
                  aria-label="Subir pasta"
                >
                  <CornerLeftUp className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0" />

              <nav
                aria-label="Caminho no Google Drive"
                className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar text-xs"
              >
                {(section === 'my-drive' || section === 'shared-drives') && !debouncedSearch ? (
                  breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === breadcrumbs.length - 1;
                    return (
                      <div
                        key={crumb.id}
                        className="flex items-center gap-1 shrink-0"
                      >
                        {idx > 0 && (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        <button
                          type="button"
                          onClick={() => handleBreadcrumbClick(idx)}
                          disabled={isLast}
                          className={`px-1.5 py-0.5 rounded-md truncate max-w-[180px] ${
                            isLast
                              ? 'font-semibold text-slate-900 dark:text-slate-100'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {crumb.name}
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                    {debouncedSearch
                      ? `Resultados (${searchMode === 'fullText' ? 'conteúdo' : 'nome'}) para "${debouncedSearch}"`
                      : SECTION_ITEMS.find((s) => s.id === section)?.label}
                  </span>
                )}
              </nav>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                {visibleFiles.length}{' '}
                {visibleFiles.length === 1 ? 'item' : 'itens'}
              </span>
              <button
                type="button"
                onClick={() => setDetailsOpen((v) => !v)}
                className={`h-7 px-2 rounded-md border text-xs inline-flex items-center gap-1 transition-colors ${
                  detailsOpen
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
                title="Alternar painel lateral de detalhes"
              >
                <Info className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Detalhes</span>
              </button>
              {section === 'trash' && visibleFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmAction({ kind: 'empty-trash' })}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Esvaziar lixeira</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Active Batch Operation Progress Strip */}
      {batchProgress && (
        <div className="px-4 sm:px-6 py-2 bg-blue-50 dark:bg-blue-950/40 border-b border-blue-200/80 dark:border-blue-900/70 flex items-center gap-3 shrink-0 text-xs">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 text-blue-800 dark:text-blue-200">
              <span className="truncate font-medium">
                {batchProgress.label} ({batchProgress.current}/{batchProgress.total})
              </span>
              <span className="tabular-nums font-semibold shrink-0">
                {batchProgress.total > 0
                  ? `${Math.round((batchProgress.current / batchProgress.total) * 100)}%`
                  : '0%'}
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-blue-200/80 dark:bg-blue-900 overflow-hidden">
              <div
                className="h-full bg-blue-600 dark:bg-blue-400 transition-all"
                style={{
                  width: `${
                    batchProgress.total > 0
                      ? Math.round((batchProgress.current / batchProgress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Content + Optional Details Inspector Split */}
      <div className="relative z-0 flex-1 min-h-0 flex overflow-hidden">
        <div
          ref={driveViewportRef}
          onContextMenu={handleWorkspaceContextMenu}
          className="flex-1 min-w-0 overflow-y-auto px-4 sm:px-6 py-3"
        >
          {listError && (
            <div className="mb-3 px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
              <span>{listError}</span>
              <button
                type="button"
                onClick={() => void loadFiles()}
                className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-medium whitespace-nowrap"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {loading && visibleFiles.length === 0 ? (
            <div className="space-y-2 py-2">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-11 rounded-lg bg-slate-100/80 dark:bg-slate-800/50 animate-pulse"
                />
              ))}
            </div>
          ) : section === 'shared-drives' && !activeDriveId && !debouncedSearch ? (
            sharedDrivesLoading ? (
              <div className="space-y-2 py-2">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-14 rounded-xl bg-slate-100/80 dark:bg-slate-800/50 animate-pulse"
                  />
                ))}
              </div>
            ) : sharedDrives.length === 0 ? (
              <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-6 py-12">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-center mb-3">
                  <HardDrive className="w-6 h-6 text-slate-400" />
                </div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  Nenhum Drive de Equipe encontrado
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                  Drives Compartilhados (Shared Drives) aparecem aqui automaticamente para contas Google Workspace que participam de drives de equipe.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {sharedDrives.map((drive) => (
                  <button
                    key={drive.id}
                    type="button"
                    onClick={() => handleOpenSharedDrive(drive)}
                    className="group flex items-center gap-3 p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-400 dark:hover:border-blue-600 hover:bg-blue-50/30 dark:hover:bg-blue-950/20 text-left transition-colors"
                  >
                    <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200/70 dark:border-blue-800/70 flex items-center justify-center shrink-0">
                      <HardDrive className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-blue-700 dark:group-hover:text-blue-300">
                        {drive.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Drive Compartilhado
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 shrink-0" />
                  </button>
                ))}
              </div>
            )
          ) : visibleFiles.length === 0 ? (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-6 py-12">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-center mb-3">
                <Cloud className="w-6 h-6 text-slate-400" />
              </div>
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {debouncedSearch ||
                minSizeBytes > 0 ||
                category !== 'all' ||
                modifiedPeriod !== 'all' ||
                ownerFilter !== 'all'
                  ? 'Nenhum arquivo corresponde aos filtros ativos'
                  : section === 'trash'
                    ? 'A lixeira do Google Drive está vazia'
                    : 'Nenhum item nesta pasta'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                {section !== 'trash'
                  ? 'Arraste arquivos do computador para cá ou use "Enviar", "Nova pasta" e "Organizar".'
                  : 'Itens excluídos no Google Drive aparecem aqui antes da remoção permanente.'}
              </p>
            </div>
          ) : viewMode === 'list' ? (
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="grid grid-cols-[32px_minmax(0,1fr)_auto] sm:grid-cols-[32px_minmax(0,1fr)_136px_176px] md:grid-cols-[32px_minmax(0,1fr)_116px_136px_176px] lg:grid-cols-[32px_minmax(0,1fr)_116px_136px_92px_176px] items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  aria-label={
                    allVisibleSelected ? 'Desmarcar todos' : 'Selecionar todos'
                  }
                >
                  {allVisibleSelected ? (
                    <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
                <span>Nome</span>
                <span className="hidden md:block">Tipo</span>
                <span className="hidden sm:block">Modificado</span>
                <span className="hidden lg:block text-right">Tamanho</span>
                <span className="text-right">Ações</span>
              </div>

              {groupBy !== 'none' && groupBy !== 'tag' ? (
                <div>
                  {visualGroups.map((group) => {
                    const collapsed = collapsedGroups.has(group.key);
                    return (
                      <div key={group.key}>
                        <button
                          type="button"
                          onClick={() => toggleGroupCollapse(group.key)}
                          className="w-full sticky top-0 z-10 flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-100/95 dark:bg-slate-950/95 border-y border-slate-200/80 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800/80 transition-colors"
                        >
                          <span className="flex items-center gap-1.5">
                            {collapsed ? (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            )}
                            <span>{group.label}</span>
                            <span className="text-[11px] font-normal text-slate-400 tabular-nums">
                              ({group.files.length})
                            </span>
                          </span>
                          {group.totalBytes > 0 && (
                            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatBytes(group.totalBytes)}
                            </span>
                          )}
                        </button>
                        {!collapsed && (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {renderFileRows(group.files)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (() => {
                const listFolders = visibleFiles.filter((f) => isDriveFolder(f));
                const listRegularFiles = visibleFiles.filter((f) => !isDriveFolder(f));
                const showSections =
                  listFolders.length > 0 && listRegularFiles.length > 0;
                return (
                  <div>
                    {listFolders.length > 0 && (
                      <div>
                        {showSections && (
                          <div className="px-3 py-1.5 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-200/70 dark:border-slate-800/80 text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                            Pastas{' '}
                            <span className="font-normal opacity-75">
                              · {listFolders.length}
                            </span>
                          </div>
                        )}
                        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {renderFileRows(listFolders)}
                        </div>
                      </div>
                    )}
                    {listRegularFiles.length > 0 && (
                      <div>
                        {showSections && (
                          <div className="px-3 py-1.5 bg-slate-50/70 dark:bg-slate-950/40 border-y border-slate-200/70 dark:border-slate-800/80 text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                            Arquivos{' '}
                            <span className="font-normal opacity-75">
                              · {listRegularFiles.length}
                            </span>
                          </div>
                        )}
                        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {renderFileRows(listRegularFiles)}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          ) : groupBy !== 'none' && groupBy !== 'tag' ? (
            <div className="space-y-4">
              {visualGroups.map((group) => {
                const collapsed = collapsedGroups.has(group.key);
                return (
                  <div key={group.key} className="space-y-2">
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapse(group.key)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-100/90 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      <span className="flex items-center gap-1.5">
                        {collapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        <span>{group.label}</span>
                        <span className="text-[11px] font-normal text-slate-400 tabular-nums">
                          ({group.files.length})
                        </span>
                      </span>
                      {group.totalBytes > 0 && (
                        <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatBytes(group.totalBytes)}
                        </span>
                      )}
                    </button>
                    {!collapsed && renderGridCards(group.files, false)}
                  </div>
                );
              })}
            </div>
          ) : (
            renderGridCards(visibleFiles, true)
          )}

          {nextPageToken && (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() =>
                  void loadFiles({ append: true, pageToken: nextPageToken })
                }
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Carregar mais arquivos</span>
              </button>
            </div>
          )}
        </div>

        {/* Right-Hand Details Inspector Panel */}
        {detailsOpen && (
          <aside className="hidden md:flex w-72 shrink-0 border-l border-slate-200/90 dark:border-slate-800 ld-glass-panel-right flex-col overflow-y-auto p-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-slate-800">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Detalhes do item
              </span>
              <button
                type="button"
                onClick={() => setDetailsOpen(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Fechar painel de detalhes"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {focusedFile ? (
              <div className="pt-4 space-y-4">
                <div className="h-32 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-center overflow-hidden">
                  {focusedFile.thumbnailLink &&
                  !isDriveFolder(focusedFile) &&
                  !failedThumbIds.has(focusedFile.id) ? (
                    <img
                      src={focusedFile.thumbnailLink}
                      alt={focusedFile.name}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedThumbIds((prev) =>
                          new Set(prev).add(focusedFile.id)
                        )
                      }
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <DriveKindIcon
                      kind={classifyDriveMime(focusedFile.mimeType).kind}
                      className="w-11 h-11"
                    />
                  )}
                </div>

                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                    {focusedFile.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {classifyDriveMime(focusedFile.mimeType).label}
                  </p>
                </div>

                <dl className="space-y-2 text-xs border-t border-slate-200/80 dark:border-slate-800 pt-3">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Tamanho</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-100 tabular-nums">
                      {focusedFile.size
                        ? formatBytes(Number(focusedFile.size))
                        : '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Modificado</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-100 tabular-nums text-right">
                      {formatDriveDate(focusedFile.modifiedTime)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Criado</dt>
                    <dd className="font-medium text-slate-800 dark:text-slate-100 tabular-nums text-right">
                      {formatDriveDate(focusedFile.createdTime)}
                    </dd>
                  </div>
                  {focusedFile.owners?.[0]?.displayName && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500 dark:text-slate-400">
                        Proprietário
                      </dt>
                      <dd className="font-medium text-slate-800 dark:text-slate-100 truncate text-right">
                        {focusedFile.owners[0].displayName}
                      </dd>
                    </div>
                  )}
                  {focusedFile.md5Checksum && (
                    <div className="space-y-0.5 pt-1">
                      <dt className="text-slate-500 dark:text-slate-400">
                        Assinatura MD5
                      </dt>
                      <dd className="font-mono text-[10px] text-slate-600 dark:text-slate-300 break-all bg-slate-100 dark:bg-slate-800/80 px-2 py-1 rounded">
                        {focusedFile.md5Checksum}
                      </dd>
                    </div>
                  )}
                </dl>

                <div className="space-y-1.5 border-t border-slate-200/80 dark:border-slate-800 pt-3">
                  {!isDriveFolder(focusedFile) && section !== 'trash' && (
                    <>
                      {onOpenEntryInStudio && (
                        <button
                          type="button"
                          onClick={() => void handleOpenFileInStudio(focusedFile)}
                          className="w-full h-8 px-3 rounded-lg ld-btn-primary text-xs font-medium inline-flex items-center justify-center gap-1.5"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Abrir / Editar no Studio</span>
                        </button>
                      )}
                      {classifyDriveMime(focusedFile.mimeType).kind === 'audio' &&
                        onPlayDriveAudio && (
                          <button
                            type="button"
                            onClick={() => void handlePlayDriveAudioSingle(focusedFile)}
                            className="w-full h-8 px-3 rounded-lg border border-cyan-200 dark:border-cyan-800 bg-cyan-50 dark:bg-cyan-950/40 text-xs font-medium text-cyan-700 dark:text-cyan-300 inline-flex items-center justify-center gap-1.5"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>Tocar no Player de Música</span>
                          </button>
                        )}
                      {classifyDriveMime(focusedFile.mimeType).kind === 'video' &&
                        onPlayDriveVideoPip && (
                          <button
                            type="button"
                            onClick={() => void handlePlayDriveVideoPipSingle(focusedFile)}
                            className="w-full h-8 px-3 rounded-lg border border-pink-200 dark:border-pink-800 bg-pink-50 dark:bg-pink-950/40 text-xs font-medium text-pink-700 dark:text-pink-300 inline-flex items-center justify-center gap-1.5"
                          >
                            <PictureInPicture2 className="w-3.5 h-3.5" />
                            <span>Abrir vídeo em PiP</span>
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => void handleOpenPreview(focusedFile)}
                        className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Pré-visualização rápida</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleRequestDownload(focusedFile, 'download')
                        }
                        className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Baixar / Exportar</span>
                      </button>
                      {isZipArchiveFile(focusedFile) && (
                        <button
                          type="button"
                          onClick={() =>
                            setExtractZipModal({
                              file: focusedFile,
                              createSubfolder: true,
                            })
                          }
                          className="w-full h-8 px-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 inline-flex items-center justify-center gap-1.5"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          <span>Extrair .ZIP no Drive</span>
                        </button>
                      )}
                      {!isGoogleWorkspaceDoc(focusedFile.mimeType) && (
                        <button
                          type="button"
                          onClick={() => setRevisionsFile(focusedFile)}
                          className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
                        >
                          <History className="w-3.5 h-3.5" />
                          <span>Histórico de versões</span>
                        </button>
                      )}
                      {canSaveToLocalHd && onSaveBlobToLocalHd && (
                        <button
                          type="button"
                          onClick={() =>
                            handleRequestDownload(focusedFile, 'local-hd')
                          }
                          className="w-full h-8 px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 inline-flex items-center justify-center gap-1.5"
                        >
                          <HardDrive className="w-3.5 h-3.5" />
                          <span>Salvar no HD conectado</span>
                        </button>
                      )}
                    </>
                  )}
                  {isDriveFolder(focusedFile) && section !== 'trash' && (
                    <button
                      type="button"
                      disabled={exportingZip}
                      onClick={() => void handleBatchDownloadZip([focusedFile])}
                      className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      <span>Baixar pasta (.ZIP)</span>
                    </button>
                  )}
                  {focusedFile.webViewLink && (
                    <a
                      href={focusedFile.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Abrir no Google Drive</span>
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-3 text-xs text-slate-400">
                <Info className="w-7 h-7 mb-2 opacity-60" />
                <p>Selecione um arquivo ou pasta para inspecionar os detalhes.</p>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* RustyFiles-style native bottom status bar for Google Drive */}
      <ExplorerStatusBar
        folderCount={driveStatusStats.folderCount}
        fileCount={driveStatusStats.fileCount}
        totalBytes={driveStatusStats.totalBytes}
        selectedCount={selectedFiles.length}
        selectedBytes={driveStatusStats.selectedBytes}
        viewMode={viewMode === 'columns' ? 'list' : viewMode}
        onChangeViewMode={(mode) => setViewMode(mode === 'columns' ? 'list' : mode)}
        allowColumnsView={false}
        zoomLevel={zoomLevel}
        onChangeZoomLevel={(lvl) => setZoomLevel(lvl, true)}
        connectionLabel="Google Drive conectado"
        extraStatusLabel={
          nextPageToken ? 'Mais itens disponíveis' : undefined
        }
      />

      {/* Right-Click Context Menu (Item & Empty Workspace) */}
      {contextMenu?.kind === 'item' && (() => {
        const f = contextMenu.file;
        const isFolder = isDriveFolder(f);
        const effMime = getEffectiveDriveMime(f);
        const { kind } = classifyDriveMime(effMime);
        const rawExt = (
          f.fileExtension ||
          (f.name.includes('.') ? f.name.split('.').pop() || '' : '')
        ).toLowerCase();
        const isWorkspace = isGoogleWorkspaceDoc(effMime);
        const isZip = isZipArchiveFile(f);
        const convertOptions =
          !isFolder && !isWorkspace
            ? getAvailableConversionsForExt(rawExt, serverCaps)
            : [];
        const canOptimize =
          !isFolder && !isWorkspace && isOptimizableExtension(rawExt);
        const isMulti = selectedIds.has(f.id) && selectedFiles.length > 1;
        const targetList = isMulti ? selectedFiles : [f];
        const countSuffix = targetList.length > 1 ? ` (${targetList.length})` : '';
        const selectedAudioTargets = targetList.filter(
          (item) => !isDriveFolder(item) && classifyDriveMime(getEffectiveDriveMime(item)).kind === 'audio'
        );
        const flipSubmenuLeft = contextMenu.x + 256 + 216 > window.innerWidth;
        const subPositionClass = flipSubmenuLeft ? 'right-full mr-1' : 'left-full ml-1';
        const setSubmenu = (sub: 'convert' | 'tools' | null) =>
          setContextMenu((curr) =>
            curr?.kind === 'item' ? { ...curr, openSubmenu: sub } : curr
          );

        return (
          <div
            ref={contextMenuRef}
            role="menu"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="fixed z-[80] w-64 rounded-xl border ld-glass-popover ld-animate-pop py-1.5 text-xs select-none"
          >
            <div className="px-3 py-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate border-b border-slate-100 dark:border-slate-800 mb-1">
              {isMulti ? `${targetList.length} itens selecionados` : f.name}
            </div>
            {section !== 'trash' ? (
              <>
                {!isFolder && onOpenEntryInStudio && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      setContextMenu(null);
                      void handleOpenFileInStudio(f);
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                  >
                    <span className="flex items-center gap-2">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Abrir / Editar no Studio</span>
                    </span>
                    <span className="text-[10px] text-slate-400">Enter</span>
                  </button>
                )}

                {!isFolder && onOpenEntrySideBySide && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      setContextMenu(null);
                      void handleOpenFileSideBySide(f);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                  >
                    <Columns2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Abrir lado a lado</span>
                  </button>
                )}

                {!isFolder && kind === 'audio' && onPlayDriveAudio && (
                  <>
                    <button
                      type="button"
                      onMouseEnter={() => setSubmenu(null)}
                      onClick={() => {
                        setContextMenu(null);
                        void handlePlayDriveAudioSingle(f, 'dock');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-left font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                    >
                      <Music2 className="w-3.5 h-3.5" />
                      <span>Tocar em segundo plano</span>
                    </button>
                    <button
                      type="button"
                      onMouseEnter={() => setSubmenu(null)}
                      onClick={() => {
                        setContextMenu(null);
                        void handlePlayDriveAudioSingle(f, 'pip');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <PictureInPicture2 className="w-3.5 h-3.5 text-slate-400" />
                      <span>Música em Picture-in-Picture</span>
                    </button>
                    {onEnqueueDriveAudio && (
                      <>
                        <button
                          type="button"
                          onMouseEnter={() => setSubmenu(null)}
                          onClick={() => {
                            const tracks =
                              selectedAudioTargets.length > 1 ? selectedAudioTargets : [f];
                            setContextMenu(null);
                            void handleEnqueueDriveAudioFiles(tracks, 'next');
                          }}
                          className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <ListPlus className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            Tocar a seguir
                            {selectedAudioTargets.length > 1
                              ? ` (${selectedAudioTargets.length})`
                              : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          onMouseEnter={() => setSubmenu(null)}
                          onClick={() => {
                            const tracks =
                              selectedAudioTargets.length > 1 ? selectedAudioTargets : [f];
                            setContextMenu(null);
                            void handleEnqueueDriveAudioFiles(tracks, 'end');
                          }}
                          className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <ListEnd className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            Adicionar ao fim da fila
                            {selectedAudioTargets.length > 1
                              ? ` (${selectedAudioTargets.length})`
                              : ''}
                          </span>
                        </button>
                      </>
                    )}
                  </>
                )}

                {!isFolder && kind === 'video' && onPlayDriveVideoPip && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      setContextMenu(null);
                      void handlePlayDriveVideoPipSingle(f);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Assistir em Picture-in-Picture</span>
                  </button>
                )}

                {!isFolder && kind === 'video' && onConvertDriveVideoToMp3 && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      setContextMenu(null);
                      void handleConvertDriveVideoItemToMp3(f);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                  >
                    <AudioLines className="w-3.5 h-3.5" />
                    <span>Converter vídeo em áudio .mp3</span>
                  </button>
                )}

                {!isFolder &&
                  ((kind === 'image' && rawExt !== 'svg') || kind === 'pdf') &&
                  onOpenDriveOcr && (
                    <button
                      type="button"
                      onMouseEnter={() => setSubmenu(null)}
                      onClick={() => {
                        setContextMenu(null);
                        void materializeFilesWithProgress(
                          [f],
                          'Carregando arquivo para OCR'
                        ).then((res) => {
                          if (res[0]) onOpenDriveOcr(res[0].entry);
                        });
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <ScanText className="w-3.5 h-3.5 text-amber-500" />
                      <span>Extrair texto (OCR)</span>
                    </button>
                  )}

                <button
                  type="button"
                  onMouseEnter={() => setSubmenu(null)}
                  onClick={() => {
                    setContextMenu(null);
                    if (isFolder) handleOpenFolder(f);
                    else void handleOpenPreview(f);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2">
                    <Eye className="w-3.5 h-3.5 text-slate-400" />
                    <span>{isFolder ? 'Abrir pasta' : 'Visualização rápida'}</span>
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {isFolder ? 'Enter' : 'Espaço'}
                  </span>
                </button>

                <button
                  type="button"
                  onMouseEnter={() => setSubmenu(null)}
                  onClick={() => {
                    setContextMenu(null);
                    setFocusedFileId(f.id);
                    setDetailsOpen(true);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2">
                    <Info className="w-3.5 h-3.5 text-slate-400" />
                    <span>Detalhes e metadados</span>
                  </span>
                  {isFolder && <span className="text-[10px] text-slate-400">Espaço</span>}
                </button>

                {!isFolder && !isWorkspace && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      setContextMenu(null);
                      setRevisionsFile(f);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <History className="w-3.5 h-3.5 text-blue-500" />
                    <span>Histórico de versões</span>
                  </button>
                )}

                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                {isZip && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      setContextMenu(null);
                      setExtractZipModal({ file: f, createSubfolder: true });
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                  >
                    <Archive className="w-3.5 h-3.5 text-amber-500" />
                    <span>Extrair .ZIP aqui</span>
                  </button>
                )}

                {convertOptions.length > 0 && onConvertDriveEntry && (
                  <div
                    className="relative"
                    onMouseEnter={() => setSubmenu('convert')}
                    onMouseLeave={() => setSubmenu(null)}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSubmenu(contextMenu.openSubmenu === 'convert' ? null : 'convert')
                      }
                      className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <span className="flex items-center gap-2">
                        <ArrowRightLeft className="w-3.5 h-3.5 text-slate-400" />
                        <span>Converter para...</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    {contextMenu.openSubmenu === 'convert' && (
                      <div
                        className={`absolute top-0 ${subPositionClass} w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1.5 z-50`}
                      >
                        {convertOptions.map((opt) => (
                          <button
                            key={opt.ext}
                            type="button"
                            onClick={() => {
                              setContextMenu(null);
                              void handleConvertDriveItem(f, opt.ext);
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

                {canOptimize && onOptimizeDriveEntry && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      setContextMenu(null);
                      void handleOptimizeDriveItem(f);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Minimize2 className="w-3.5 h-3.5 text-slate-400" />
                    <span>Comprimir / otimizar</span>
                  </button>
                )}

                {!isFolder && (
                  <div
                    className="relative"
                    onMouseEnter={() => setSubmenu('tools')}
                    onMouseLeave={() => setSubmenu(null)}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSubmenu(contextMenu.openSubmenu === 'tools' ? null : 'tools')
                      }
                      className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <span className="flex items-center gap-2">
                        <Wrench className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Ferramentas do Studio</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    {contextMenu.openSubmenu === 'tools' && (
                      <div
                        className={`absolute top-0 ${subPositionClass} w-60 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1.5 z-50`}
                      >
                        {kind === 'image' && onOpenDrivePhotoGallery && (
                          <button
                            type="button"
                            onClick={() => {
                              const imgs = visibleFiles
                                .filter((x) => !isDriveFolder(x) && classifyDriveMime(x.mimeType).kind === 'image')
                                .slice(0, 30);
                              const ordered = [f, ...imgs.filter((x) => x.id !== f.id)];
                              setContextMenu(null);
                              void materializeFilesWithProgress(
                                ordered,
                                'Carregando fotos para a Galeria'
                              ).then((loaded) => {
                                if (loaded.length > 0) {
                                  onOpenDrivePhotoGallery(
                                    loaded.map((r) => r.entry),
                                    loaded[0].entry.path
                                  );
                                }
                              });
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                          >
                            <Images className="w-3.5 h-3.5 text-violet-500" />
                            <span>Galeria de Fotos (EXIF)</span>
                          </button>
                        )}
                        {kind === 'image' && onOpenDriveBatchImages && (
                          <button
                            type="button"
                            onClick={() => {
                              const imgs = targetList.filter(
                                (x) => !isDriveFolder(x) && classifyDriveMime(x.mimeType).kind === 'image'
                              );
                              setContextMenu(null);
                              void materializeFilesWithProgress(
                                imgs.length > 0 ? imgs : [f],
                                'Preparando imagens'
                              ).then((loaded) => {
                                if (loaded.length > 0) {
                                  onOpenDriveBatchImages(loaded.map((r) => r.entry));
                                }
                              });
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                          >
                            <FileImage className="w-3.5 h-3.5 text-pink-500" />
                            <span>Converter / Redimensionar Imagem</span>
                          </button>
                        )}
                        {kind === 'pdf' && onOpenDriveBatchPdf && (
                          <button
                            type="button"
                            onClick={() => {
                              const pdfs = targetList.filter(
                                (x) => !isDriveFolder(x) && classifyDriveMime(x.mimeType).kind === 'pdf'
                              );
                              setContextMenu(null);
                              void materializeFilesWithProgress(
                                pdfs.length > 0 ? pdfs : [f],
                                'Preparando PDF'
                              ).then((loaded) => {
                                if (loaded.length > 0) {
                                  onOpenDriveBatchPdf(loaded.map((r) => r.entry));
                                }
                              });
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                          >
                            <FileStack className="w-3.5 h-3.5 text-rose-500" />
                            <span>Ferramentas PDF</span>
                          </button>
                        )}
                        {onOpenDriveDossier && (
                          <button
                            type="button"
                            onClick={() => {
                              const picks = targetList.filter((x) => !isDriveFolder(x)).slice(0, 15);
                              setContextMenu(null);
                              void materializeFilesWithProgress(
                                picks,
                                'Carregando para Dossiê PDF'
                              ).then((loaded) => {
                                if (loaded.length > 0) {
                                  onOpenDriveDossier(loaded.map((r) => r.entry));
                                }
                              });
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                          >
                            <FileText className="w-3.5 h-3.5 text-blue-500" />
                            <span>Montar Dossiê PDF</span>
                          </button>
                        )}
                        {onOpenDriveCompare &&
                          targetList.filter((x) => !isDriveFolder(x)).length === 2 && (
                            <button
                              type="button"
                              onClick={() => {
                                const pair = targetList.filter((x) => !isDriveFolder(x)).slice(0, 2);
                                setContextMenu(null);
                                void materializeFilesWithProgress(
                                  pair,
                                  'Carregando arquivos para comparar'
                                ).then((loaded) => {
                                  if (loaded.length === 2) {
                                    onOpenDriveCompare([loaded[0].entry, loaded[1].entry]);
                                  }
                                });
                              }}
                              className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                            >
                              <GitCompareArrows className="w-3.5 h-3.5 text-indigo-500" />
                              <span>Comparar 2 selecionados</span>
                            </button>
                          )}
                        {onOpenDrivePrivacySanitizer && (
                          <button
                            type="button"
                            onClick={() => {
                              const picks = targetList.filter((x) => !isDriveFolder(x)).slice(0, 20);
                              setContextMenu(null);
                              void materializeFilesWithProgress(
                                picks,
                                'Preparando para limpar metadados'
                              ).then((loaded) => {
                                if (loaded.length > 0) {
                                  onOpenDrivePrivacySanitizer(loaded.map((r) => r.entry));
                                }
                              });
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                          >
                            <ShieldOff className="w-3.5 h-3.5 text-emerald-500" />
                            <span>Limpar Metadados / Privacidade</span>
                          </button>
                        )}
                        {onOpenDriveIntegrity && (
                          <button
                            type="button"
                            onClick={() => {
                              const picks = targetList.filter((x) => !isDriveFolder(x)).slice(0, 25);
                              setContextMenu(null);
                              void materializeFilesWithProgress(
                                picks,
                                'Carregando para verificar SHA-256'
                              ).then((loaded) => {
                                if (loaded.length > 0) {
                                  onOpenDriveIntegrity(loaded.map((r) => r.entry));
                                }
                              });
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-teal-500" />
                            <span>Verificar SHA-256</span>
                          </button>
                        )}
                        {onOpenDriveVault && (
                          <button
                            type="button"
                            onClick={() => {
                              setContextMenu(null);
                              void materializeFilesWithProgress(
                                [f],
                                'Carregando para o Cofre AES-256'
                              ).then((res) => {
                                if (res[0]) onOpenDriveVault(res[0].entry);
                              });
                            }}
                            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                          >
                            {rawExt === 'ldenc' ? (
                              <>
                                <Unlock className="w-3.5 h-3.5 text-amber-500" />
                                <span>Descriptografar (.ldenc)</span>
                              </>
                            ) : (
                              <>
                                <Lock className="w-3.5 h-3.5 text-slate-500" />
                                <span>Criptografar (AES-256)</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {!isFolder && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      setContextMenu(null);
                      setConfirmAction({ kind: 'duplicate', file: f });
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <CopyPlus className="w-3.5 h-3.5 text-slate-400" />
                    <span>Fazer uma cópia</span>
                  </button>
                )}

                {targetList.some((x) => !isDriveFolder(x)) && (
                  <button
                    type="button"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => {
                      const copyable = targetList.filter((x) => !isDriveFolder(x));
                      setContextMenu(null);
                      setClipboard({ mode: 'copy', files: copyable });
                      onNotify({
                        type: 'info',
                        title:
                          copyable.length === 1
                            ? `"${copyable[0].name}" copiado`
                            : `${copyable.length} itens copiados`,
                        description:
                          'Navegue até a pasta destino e clique em "Colar aqui" ou Ctrl+V.',
                      });
                    }}
                    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="flex items-center gap-2">
                      <Copy className="w-3.5 h-3.5 text-slate-400" />
                      <span>Copiar{countSuffix}</span>
                    </span>
                    <span className="text-[10px] text-slate-400">Ctrl+C</span>
                  </button>
                )}

                <button
                  type="button"
                  onMouseEnter={() => setSubmenu(null)}
                  onClick={() => {
                    setContextMenu(null);
                    setClipboard({ mode: 'cut', files: targetList });
                    onNotify({
                      type: 'info',
                      title:
                        targetList.length === 1
                          ? `"${targetList[0].name}" recortado`
                          : `${targetList.length} itens recortados`,
                      description:
                        'Navegue até a pasta destino e clique em "Colar aqui" ou Ctrl+V.',
                    });
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2">
                    <Scissors className="w-3.5 h-3.5 text-slate-400" />
                    <span>Recortar{countSuffix}</span>
                  </span>
                  <span className="text-[10px] text-slate-400">Ctrl+X</span>
                </button>

                <button
                  type="button"
                  onMouseEnter={() => setSubmenu(null)}
                  onClick={() => {
                    setContextMenu(null);
                    openMoveModal(targetList);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <FolderInput className="w-3.5 h-3.5 text-slate-400" />
                  <span>Mover para pasta...{countSuffix}</span>
                </button>

                <button
                  type="button"
                  disabled={exportingZip}
                  onMouseEnter={() => setSubmenu(null)}
                  onClick={() => {
                    setContextMenu(null);
                    void handleBatchDownloadZip(targetList);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  <Archive className="w-3.5 h-3.5 text-amber-500" />
                  <span>
                    {targetList.length > 1
                      ? `Compactar seleção em .ZIP (${targetList.length})`
                      : isFolder
                        ? 'Baixar pasta (.ZIP)'
                        : 'Compactar em .ZIP'}
                  </span>
                </button>

                {!isFolder && (
                  <>
                    <button
                      type="button"
                      onMouseEnter={() => setSubmenu(null)}
                      onClick={() => {
                        setContextMenu(null);
                        handleRequestDownload(f, 'download');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-400" />
                      <span>Baixar cópia / Exportar</span>
                    </button>
                    {canSaveToLocalHd && onSaveBlobToLocalHd && (
                      <button
                        type="button"
                        onMouseEnter={() => setSubmenu(null)}
                        onClick={() => {
                          setContextMenu(null);
                          handleRequestDownload(f, 'local-hd');
                        }}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                      >
                        <HardDrive className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Salvar no HD conectado</span>
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  onMouseEnter={() => setSubmenu(null)}
                  onClick={() => {
                    setContextMenu(null);
                    setConfirmAction({
                      kind: 'star',
                      file: f,
                      nextStarred: !f.starred,
                    });
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Star
                    className={`w-3.5 h-3.5 ${
                      f.starred ? 'text-amber-500 fill-amber-500' : 'text-amber-500'
                    }`}
                  />
                  <span>
                    {f.starred ? 'Remover dos favoritos' : 'Marcar com estrela'}
                  </span>
                </button>

                {f.webViewLink && (
                  <a
                    href={f.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    onMouseEnter={() => setSubmenu(null)}
                    onClick={() => setContextMenu(null)}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                    <span>Abrir no Google Drive</span>
                  </a>
                )}

                {isDriveFolder(f) && (
                  <>
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                    <FolderColorMenuSection
                      currentColor={
                        folderColors[makeDriveFolderColorKey(f.id)] ?? null
                      }
                      onSelectColor={(colorId) => {
                        setFolderColor(makeDriveFolderColorKey(f.id), colorId);
                        setContextMenu(null);
                      }}
                    />
                  </>
                )}

                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                <button
                  type="button"
                  onMouseEnter={() => setSubmenu(null)}
                  onClick={() => {
                    setContextMenu(null);
                    setRenameTarget(f);
                    setRenameValue(f.name);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2">
                    <Pencil className="w-3.5 h-3.5 text-slate-400" />
                    <span>Renomear</span>
                  </span>
                  <span className="text-[10px] text-slate-400">F2</span>
                </button>

                <button
                  type="button"
                  onMouseEnter={() => setSubmenu(null)}
                  onClick={() => {
                    setContextMenu(null);
                    setConfirmAction({ kind: 'trash', files: targetList });
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <span className="flex items-center gap-2">
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Mover para a lixeira{countSuffix}</span>
                  </span>
                  <span className="text-[10px] opacity-75">Del</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    setConfirmAction({ kind: 'restore', files: targetList });
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restaurar da lixeira{countSuffix}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    setConfirmAction({ kind: 'delete-permanent', files: targetList });
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <span className="flex items-center gap-2">
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir definitivamente{countSuffix}</span>
                  </span>
                  <span className="text-[10px] opacity-75">Del</span>
                </button>
              </>
            )}
          </div>
        );
      })()}

      {/* Empty-Area Workspace Right-Click Context Menu */}
      {contextMenu?.kind === 'workspace' && (() => {
        const flipSubmenuLeft = contextMenu.x + 280 + 216 > window.innerWidth;
        const subPositionClass = flipSubmenuLeft ? 'right-full mr-1' : 'left-full ml-1';
        const setSub = (sub: 'google' | 'word' | 'excel' | 'text' | 'sort' | null) =>
          setContextMenu((curr) =>
            curr?.kind === 'workspace' ? { ...curr, openSubmenu: sub } : curr
          );

        return (
          <div
            ref={contextMenuRef}
            role="menu"
            style={{ top: contextMenu.y, left: contextMenu.x }}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="fixed z-[80] w-68 rounded-xl border ld-glass-popover ld-animate-pop py-1.5 text-xs select-none"
          >
            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setContextMenu(null);
                setNewFolderName('');
                setCreateFolderOpen(true);
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FolderPlus className="w-4 h-4 text-amber-500" />
              <span>Nova pasta</span>
            </button>

            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setContextMenu(null);
                uploadInputRef.current?.click();
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FileUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span>Enviar arquivos</span>
            </button>

            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setContextMenu(null);
                uploadFolderInputRef.current?.click();
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FolderUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span>Enviar pasta</span>
            </button>

            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

            <div
              className="relative"
              onMouseEnter={() => setSub('google')}
              onMouseLeave={() => setSub(null)}
            >
              <button
                type="button"
                onClick={() =>
                  setSub(contextMenu.openSubmenu === 'google' ? null : 'google')
                }
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span className="flex items-center gap-2.5">
                  <Sparkles className="w-4 h-4 text-emerald-500" />
                  <span>Google Docs / Planilha / Slides</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {contextMenu.openSubmenu === 'google' && (
                <div
                  className={`absolute top-0 ${subPositionClass} w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1 z-50`}
                >
                  {(
                    [
                      ['doc', 'Documento Google', 'Novo Documento'],
                      ['sheet', 'Planilha Google', 'Nova Planilha'],
                      ['slide', 'Apresentação Google', 'Nova Apresentação'],
                    ] as const
                  ).map(([kind, label, defName]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        setNewFileName(defName);
                        setCreateFileModalType(kind);
                      }}
                      className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setContextMenu(null);
                setNewFileName('Novo_Documento');
                setCreateFileModalType('docx');
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FileText className="w-4 h-4 text-[#2a5bd7] dark:text-[#86a8f2]" />
              <span>Documento Word (.docx)</span>
            </button>

            <div
              className="relative"
              onMouseEnter={() => setSub('excel')}
              onMouseLeave={() => setSub(null)}
            >
              <button
                type="button"
                onClick={() =>
                  setSub(contextMenu.openSubmenu === 'excel' ? null : 'excel')
                }
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span className="flex items-center gap-2.5">
                  <FileSpreadsheet className="w-4 h-4 text-[#1f8a4f] dark:text-[#6fd09a]" />
                  <span>Planilha Excel / CSV</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {contextMenu.openSubmenu === 'excel' && (
                <div
                  className={`absolute top-0 ${subPositionClass} w-48 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1 z-50`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setNewFileName('Nova_Planilha');
                      setCreateFileModalType('xlsx');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Planilha Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setNewFileName('dados');
                      setCreateFileModalType('csv');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Planilha CSV (.csv)
                  </button>
                </div>
              )}
            </div>

            <div
              className="relative"
              onMouseEnter={() => setSub('text')}
              onMouseLeave={() => setSub(null)}
            >
              <button
                type="button"
                onClick={() =>
                  setSub(contextMenu.openSubmenu === 'text' ? null : 'text')
                }
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span className="flex items-center gap-2.5">
                  <FilePlus2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>Nota e texto</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {contextMenu.openSubmenu === 'text' && (
                <div
                  className={`absolute top-0 ${subPositionClass} w-48 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1 z-50`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setNewFileName('anotacoes');
                      setCreateFileModalType('md');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Nota Markdown (.md)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setNewFileName('notas');
                      setCreateFileModalType('txt');
                    }}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                  >
                    Arquivo de texto (.txt)
                  </button>
                </div>
              )}
            </div>

            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

            {clipboard && inWritableDriveFolder && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  const clip = clipboard;
                  setContextMenu(null);
                  setConfirmAction({
                    kind: 'paste',
                    clipboard: clip,
                    targetFolder: currentFolder,
                  });
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
              >
                <span className="flex items-center gap-2.5">
                  <ClipboardPaste className="w-4 h-4" />
                  <span>
                    {clipboard.mode === 'cut' ? 'Mover aqui' : 'Colar aqui'} (
                    {clipboard.files.length})
                  </span>
                </span>
                <span className="text-[10px] text-slate-400">Ctrl+V</span>
              </button>
            )}

            <div
              className="relative"
              onMouseEnter={() => setSub('sort')}
              onMouseLeave={() => setSub(null)}
            >
              <button
                type="button"
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span className="flex items-center gap-2.5">
                  <ArrowUpAZ className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>Ordenar por</span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {contextMenu.openSubmenu === 'sort' && (
                <div
                  className={`absolute bottom-0 ${subPositionClass} w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 shadow-xl py-1 z-50`}
                >
                  {SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setContextMenu(null);
                        setSortOption(opt.value);
                      }}
                      className="w-full flex items-center justify-between px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
                    >
                      <span>{opt.label}</span>
                      {sortOption === opt.value && (
                        <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setContextMenu(null);
                setViewMode((m) => (m === 'list' ? 'grid' : 'list'));
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {viewMode === 'list' ? (
                <LayoutGrid className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              ) : (
                <List className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              )}
              <span>
                {viewMode === 'list' ? 'Visualizar em Grade' : 'Visualizar em Lista'}
              </span>
            </button>

            {directFileCount > 0 && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  setContextMenu(null);
                  setOrganizerOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
              >
                <FolderTree className="w-4 h-4 text-blue-500" />
                <span>Organizar arquivos por tipo...</span>
              </button>
            )}

            {visibleFiles.length > 0 && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  setContextMenu(null);
                  setBatchRenameOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Sparkles className="w-4 h-4 text-violet-500" />
                <span>Renomear em lote...</span>
              </button>
            )}

            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setContextMenu(null);
                handleOpenAudit('folder');
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <PieChart className="w-4 h-4 text-emerald-500" />
              <span>Analisar espaço e duplicados</span>
            </button>

            {visibleFiles.length > 0 && (
              <button
                type="button"
                onMouseEnter={() => setSub(null)}
                onClick={() => {
                  setContextMenu(null);
                  toggleSelectAll();
                }}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span className="flex items-center gap-2.5">
                  <Check className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>
                    {allVisibleSelected ? 'Desmarcar todos' : 'Selecionar todos'}
                  </span>
                </span>
                <span className="text-[10px] text-slate-400">Ctrl+A</span>
              </button>
            )}

            <button
              type="button"
              onMouseEnter={() => setSub(null)}
              onClick={() => {
                setContextMenu(null);
                void loadFiles();
                if (accessToken) void loadAbout(accessToken);
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span>Atualizar pasta</span>
            </button>
          </div>
        );
      })()}

      {/* Full Folder Organizer Modal (Reused seamlessly on Google Drive!) */}
      {organizerOpen && (
        <FolderOrganizerModal
          workspaceKey={`gdrive:${displayEmail || 'default'}`}
          currentFolderPath={currentFolderPathLabel}
          currentFolderLabel={`Google Drive / ${currentFolder.name}`}
          entries={localEntryAdapters}
          allWorkspaceEntries={localEntryAdapters}
          selectedEntries={selectedLocalEntryAdapters}
          onClose={() => setOrganizerOpen(false)}
          onOrganize={handleRunDriveOrganize}
        />
      )}

      {/* Full Batch Rename Modal (Reused seamlessly on Google Drive!) */}
      {batchRenameOpen && (
        <BatchRenameModal
          entries={
            selectedLocalEntryAdapters.length > 0
              ? selectedLocalEntryAdapters
              : localEntryAdapters
          }
          onConfirm={handleRunDriveBatchRename}
          onCancel={() => setBatchRenameOpen(false)}
        />
      )}

      {/* Duplicates & Storage Analyzer Modal */}
      {auditOpen && (
        <GoogleDriveAuditModal
          scopeLabel={
            auditScope === 'folder'
              ? `Pasta: ${currentFolder.name}`
              : 'Todo o Google Drive (até 1.200 arquivos)'
          }
          files={auditFiles}
          scanning={auditLoading}
          scannedCount={auditScannedCount}
          scanScope={auditScope}
          quota={about?.storageQuota}
          onChangeScanScope={(nextScope) => {
            setAuditScope(nextScope);
            void runDriveAuditScan(nextScope);
          }}
          onRescan={() => void runDriveAuditScan(auditScope)}
          onCancelScan={handleCancelAuditScan}
          onTrashFiles={(targets) =>
            setConfirmAction({ kind: 'trash', files: targets })
          }
          onEmptyTrash={() => setConfirmAction({ kind: 'empty-trash' })}
          onOpenFile={(targetFile) => {
            setAuditOpen(false);
            handleActivateDriveFile(targetFile);
          }}
          onDownloadFile={(targetFile) =>
            handleRequestDownload(targetFile, 'download')
          }
          onClose={() => {
            handleCancelAuditScan();
            setAuditOpen(false);
          }}
        />
      )}

      {/* Version / Revision History Modal */}
      {revisionsFile && accessToken && (
        <GoogleDriveRevisionsModal
          accessToken={accessToken}
          file={revisionsFile}
          onNotify={onNotify}
          onAuthExpired={(msg) => gdrive.handleAuthExpired(msg)}
          onRestored={() => {
            void loadFiles();
            if (accessToken) void loadAbout(accessToken);
          }}
          onClose={() => setRevisionsFile(null)}
        />
      )}

      {/* Create Folder Modal (Single or Batch) */}
      {createFolderOpen && (
        <CreateFoldersDialog
          title="Nova pasta no Google Drive"
          destinationLabel={writableFolderName}
          onCreateSingle={handleConfirmCreateFolder}
          onCreateBatch={handleConfirmCreateFoldersBatch}
          onCancel={() => setCreateFolderOpen(false)}
        />
      )}

      {/* Rename Modal (Explicit Confirmation) */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Renomear item no Google Drive"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Confirmar renomeação
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-all">
              Item atual:{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {renameTarget.name}
              </span>
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleConfirmRename();
              }}
              className="mt-4 space-y-4"
            >
              <input
                type="text"
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRenameTarget(null)}
                  disabled={mutationBusy}
                  className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    mutationBusy ||
                    !renameValue.trim() ||
                    renameValue.trim() === renameTarget.name
                  }
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium disabled:opacity-40"
                >
                  {mutationBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Confirmar renomeação</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Move Folder Picker Modal (Explicit Confirmation) */}
      {moveTargets.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Mover itens no Google Drive"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl flex flex-col max-h-[85vh]">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Mover{' '}
              {moveTargets.length === 1
                ? `"${moveTargets[0].name}"`
                : `${moveTargets.length} itens`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Escolha a pasta de destino e confirme a movimentação.
            </p>

            <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 px-2.5 py-2 rounded-lg border border-slate-200/80 dark:border-slate-700">
              {movePath.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const next = movePath.slice(0, -1);
                    setMovePath(next);
                    void loadMovePickerFolders(next[next.length - 1].id);
                  }}
                  className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                  title="Voltar uma pasta"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
              )}
              <span className="truncate font-medium">
                Destino: {movePath.map((p) => p.name).join(' / ')}
              </span>
            </div>

            <div className="mt-2.5 flex-1 min-h-[160px] max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {moveFoldersLoading ? (
                <div className="p-6 flex items-center justify-center text-xs text-slate-400 gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Carregando pastas...</span>
                </div>
              ) : moveFolders.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  Nenhuma subpasta aqui. Você pode mover direto para esta pasta.
                </div>
              ) : (
                moveFolders
                  .filter(
                    (folder) => !moveTargets.some((t) => t.id === folder.id)
                  )
                  .map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => {
                        setMovePath((prev) => [
                          ...prev,
                          { id: folder.id, name: folder.name },
                        ]);
                        void loadMovePickerFolders(folder.id);
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-left"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                        <span className="truncate">{folder.name}</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </button>
                  ))
              )}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setMoveTargets([])}
                disabled={mutationBusy}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                onClick={() => void handleConfirmMove()}
                disabled={mutationBusy}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium disabled:opacity-40"
              >
                {mutationBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  Mover para "{movePath[movePath.length - 1]?.name}"
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create New Document in Google Drive Modal (Explicit Confirmation) */}
      {createFileModalType && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Criar novo arquivo no Google Drive"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {createFileModalType === 'doc'
                ? 'Novo Documento Google'
                : createFileModalType === 'sheet'
                  ? 'Nova Planilha Google'
                  : createFileModalType === 'slide'
                    ? 'Nova Apresentação Google'
                    : `Novo arquivo (.${createFileModalType}) no Google Drive`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Será criado em{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {section === 'my-drive' || (section === 'shared-drives' && activeDriveId)
                  ? currentFolder.name
                  : 'Meu Drive'}
              </span>
              {createFileModalType === 'doc' ||
              createFileModalType === 'sheet' ||
              createFileModalType === 'slide'
                ? ' na sua conta Google.'
                : ' e aberto direto no editor do Studio.'}
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleConfirmCreateFile();
              }}
              className="mt-4 space-y-4"
            >
              <input
                type="text"
                autoFocus
                value={newFileName}
                onChange={(e) => setNewFileName(e.target.value)}
                placeholder={
                  createFileModalType === 'doc' ||
                  createFileModalType === 'sheet' ||
                  createFileModalType === 'slide'
                    ? 'Nome do documento...'
                    : `Nome do arquivo (.${createFileModalType})...`
                }
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateFileModalType(null)}
                  disabled={mutationBusy}
                  className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={mutationBusy || !newFileName.trim()}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium disabled:opacity-40"
                >
                  {mutationBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Criar no Google Drive</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Newly Created Google Workspace Document Link Modal */}
      {createdWorkspaceFile && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Documento Google criado"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Documento criado no Google Drive
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 break-words">
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {createdWorkspaceFile.name}
              </span>{' '}
              já está salvo na pasta atual.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreatedWorkspaceFile(null)}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Fechar
              </button>
              {createdWorkspaceFile.webViewLink && (
                <a
                  href={createdWorkspaceFile.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setCreatedWorkspaceFile(null)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir no Google</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Extract .ZIP Inside Google Drive Confirmation Modal */}
      {extractZipModal && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Extrair arquivo ZIP no Google Drive"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Archive className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Extrair arquivo .ZIP no Google Drive?
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-words">
                  Os arquivos dentro de{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    {extractZipModal.file.name}
                  </span>{' '}
                  serão extraídos diretamente para{' '}
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    {currentFolder.name}
                  </span>
                  .
                </p>
              </div>
            </div>

            <label className="mt-4 flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={extractZipModal.createSubfolder}
                onChange={(e) =>
                  setExtractZipModal((prev) =>
                    prev ? { ...prev, createSubfolder: e.target.checked } : prev
                  )
                }
                className="rounded border-slate-300 dark:border-slate-600"
              />
              <span>
                Criar pasta "{extractZipModal.file.name.replace(/\.zip$/i, '') || 'Extraído'}" para organizar os arquivos
              </span>
            </label>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setExtractZipModal(null)}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmExtractZip()}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Extrair no Drive</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Workspace Export Format Picker */}
      {exportModalFile && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Escolher formato de exportação"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Exportar arquivo do Google
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">
              {exportModalFile.file.name}
            </p>
            <div className="mt-3 space-y-1.5">
              {getWorkspaceExportOptions(exportModalFile.file.mimeType).map(
                (opt) => (
                  <button
                    key={opt.mimeType}
                    type="button"
                    onClick={() => {
                      const { file, destination } = exportModalFile;
                      setExportModalFile(null);
                      void executeDownloadOrSave(file, destination, opt);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500 hover:bg-blue-50/50 dark:hover:bg-blue-950/40 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                  >
                    <span>{opt.label}</span>
                    <Download className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                )
              )}
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setExportModalFile(null)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Confirmation Modal for All Mutating/Destructive Actions */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar ação no Google Drive"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmAction.kind === 'delete-permanent' ||
                  confirmAction.kind === 'empty-trash' ||
                  confirmAction.kind === 'trash'
                    ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                    : 'bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400'
                }`}
              >
                {confirmAction.kind === 'star' ? (
                  <Star className="w-4 h-4" />
                ) : confirmAction.kind === 'restore' ||
                  confirmAction.kind === 'undo-organize' ? (
                  <RotateCcw className="w-4 h-4" />
                ) : confirmAction.kind === 'duplicate' ||
                  confirmAction.kind === 'paste' ? (
                  <Copy className="w-4 h-4" />
                ) : confirmAction.kind === 'drop-move' ? (
                  <FolderInput className="w-4 h-4" />
                ) : (
                  <AlertTriangle className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {confirmAction.kind === 'trash' &&
                    'Mover para a lixeira do Google Drive?'}
                  {confirmAction.kind === 'restore' && 'Restaurar da lixeira?'}
                  {confirmAction.kind === 'delete-permanent' &&
                    'Excluir definitivamente do Google Drive?'}
                  {confirmAction.kind === 'empty-trash' &&
                    'Esvaziar toda a lixeira do Google Drive?'}
                  {confirmAction.kind === 'star' &&
                    (confirmAction.nextStarred
                      ? 'Marcar item com estrela?'
                      : 'Remover estrela do item?')}
                  {confirmAction.kind === 'duplicate' &&
                    'Duplicar arquivo no Google Drive?'}
                  {confirmAction.kind === 'paste' &&
                    (confirmAction.clipboard.mode === 'copy'
                      ? `Colar cópias em "${confirmAction.targetFolder.name}"?`
                      : `Mover itens recortados para "${confirmAction.targetFolder.name}"?`)}
                  {confirmAction.kind === 'drop-move' &&
                    `Mover para a pasta "${confirmAction.targetFolder.name}"?`}
                  {confirmAction.kind === 'undo-organize' &&
                    'Desfazer última organização no Google Drive?'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {confirmAction.kind === 'trash' &&
                    'Os itens serão enviados para a lixeira do seu Google Drive e poderão ser restaurados depois.'}
                  {confirmAction.kind === 'restore' &&
                    'Os itens voltarão para suas pastas originais no Google Drive.'}
                  {confirmAction.kind === 'delete-permanent' &&
                    'Esta ação remove permanentemente os itens da sua conta Google e não pode ser desfeita.'}
                  {confirmAction.kind === 'empty-trash' &&
                    'Todos os itens na lixeira do seu Google Drive serão apagados permanentemente. Esta ação não pode ser desfeita.'}
                  {confirmAction.kind === 'star' &&
                    `"${confirmAction.file.name}" será ${
                      confirmAction.nextStarred
                        ? 'adicionado aos seus itens com estrela.'
                        : 'removido dos seus itens com estrela.'
                    }`}
                  {confirmAction.kind === 'duplicate' &&
                    `Será criada uma cópia chamada "Cópia de ${confirmAction.file.name}" na mesma pasta do Google Drive.`}
                  {confirmAction.kind === 'paste' &&
                    (confirmAction.clipboard.mode === 'copy'
                      ? `${confirmAction.clipboard.files.length} item(ns) serão copiados para "${confirmAction.targetFolder.name}".`
                      : `${confirmAction.clipboard.files.length} item(ns) serão movidos para "${confirmAction.targetFolder.name}".`)}
                  {confirmAction.kind === 'drop-move' &&
                    `${confirmAction.files.length} item(ns) serão movidos para dentro de "${confirmAction.targetFolder.name}".`}
                  {confirmAction.kind === 'undo-organize' &&
                    `${confirmAction.record.moves.length} arquivo(s) voltarão para a pasta "${confirmAction.record.sourceFolderName}".`}
                </p>

                {('files' in confirmAction && confirmAction.files.length > 0) && (
                  <div className="mt-3 max-h-36 overflow-y-auto rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 p-2 space-y-1">
                    {confirmAction.files.map((item) => (
                      <div
                        key={item.id}
                        className="text-xs text-slate-700 dark:text-slate-200 truncate"
                      >
                        • {item.name}
                      </div>
                    ))}
                  </div>
                )}

                {confirmAction.kind === 'paste' && (
                  <div className="mt-3 max-h-36 overflow-y-auto rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 p-2 space-y-1">
                    {confirmAction.clipboard.files.map((item) => (
                      <div
                        key={item.id}
                        className="text-xs text-slate-700 dark:text-slate-200 truncate"
                      >
                        • {item.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={mutationBusy}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAction()}
                disabled={mutationBusy}
                className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-lg text-xs font-medium text-white disabled:opacity-40 ${
                  confirmAction.kind === 'delete-permanent' ||
                  confirmAction.kind === 'empty-trash' ||
                  confirmAction.kind === 'trash'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {mutationBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>
                  {confirmAction.kind === 'trash' && 'Mover para a lixeira'}
                  {confirmAction.kind === 'restore' && 'Confirmar restauração'}
                  {confirmAction.kind === 'delete-permanent' &&
                    'Excluir definitivamente'}
                  {confirmAction.kind === 'empty-trash' && 'Esvaziar lixeira'}
                  {confirmAction.kind === 'star' && 'Confirmar'}
                  {confirmAction.kind === 'duplicate' && 'Confirmar duplicação'}
                  {confirmAction.kind === 'paste' &&
                    (confirmAction.clipboard.mode === 'copy'
                      ? 'Confirmar cópia'
                      : 'Confirmar movimentação')}
                  {confirmAction.kind === 'drop-move' && 'Confirmar movimentação'}
                  {confirmAction.kind === 'undo-organize' &&
                    'Confirmar reversão'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-App Preview Modal */}
      {preview && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Pré-visualizar ${preview.file.name}`}
        >
          <div className="w-full max-w-4xl h-[82vh] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Eye className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {preview.file.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {classifyDriveMime(preview.file.mimeType).label}
                    {preview.file.size
                      ? ` · ${formatBytes(Number(preview.file.size))}`
                      : ''}
                    {preview.file.modifiedTime
                      ? ` · ${formatDriveDate(preview.file.modifiedTime)}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                {previewableFiles.length > 1 && previewIndex >= 0 && (
                  <div className="inline-flex items-center gap-1 mr-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-0.5">
                    <button
                      type="button"
                      disabled={previewIndex <= 0}
                      onClick={() => handleStepPreview(-1)}
                      className="h-7 w-7 rounded-md inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35"
                      title="Arquivo anterior (←)"
                      aria-label="Arquivo anterior"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                      {previewIndex + 1} / {previewableFiles.length}
                    </span>
                    <button
                      type="button"
                      disabled={previewIndex >= previewableFiles.length - 1}
                      onClick={() => handleStepPreview(1)}
                      className="h-7 w-7 rounded-md inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35"
                      title="Próximo arquivo (→)"
                      aria-label="Próximo arquivo"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
                {isZipArchiveFile(preview.file) && section !== 'trash' && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = preview.file;
                      closePreview();
                      setExtractZipModal({ file: target, createSubfolder: true });
                    }}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 whitespace-nowrap"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Extrair no Drive</span>
                  </button>
                )}
                {onOpenEntryInStudio && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = preview.file;
                      closePreview();
                      void handleOpenFileInStudio(target);
                    }}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg ld-btn-primary text-xs font-medium whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Abrir no Studio</span>
                  </button>
                )}
                {preview.blob && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlobAsFile(preview.blob!, preview.filename)
                    }
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Baixar</span>
                  </button>
                )}
                {preview.blob && canSaveToLocalHd && onSaveBlobToLocalHd && (
                  <button
                    type="button"
                    onClick={() => {
                      void onSaveBlobToLocalHd(
                        preview.blob!,
                        preview.filename
                      ).then(() => {
                        onNotify({
                          type: 'success',
                          title: 'Salvo no HD conectado',
                          description: preview.filename,
                        });
                      });
                    }}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 whitespace-nowrap"
                  >
                    <HardDrive className="w-3.5 h-3.5" />
                    <span>Salvar no HD</span>
                  </button>
                )}
                {preview.file.webViewLink && (
                  <a
                    href={preview.file.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Abrir no Drive</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={closePreview}
                  className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Fechar pré-visualização"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 bg-slate-50 dark:bg-slate-950 flex items-center justify-center overflow-auto p-4">
              {preview.loading ? (
                <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-blue-400" />
                  <span>Carregando pré-visualização...</span>
                </div>
              ) : preview.error ? (
                <div className="text-center max-w-md space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {preview.error}
                  </p>
                  {preview.file.webViewLink && (
                    <a
                      href={preview.file.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Abrir diretamente no Google Drive</span>
                    </a>
                  )}
                </div>
              ) : preview.textContent !== null ? (
                <pre className="w-full h-full overflow-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                  {preview.textContent}
                </pre>
              ) : preview.objectUrl && preview.mimeType.startsWith('image/') ? (
                <img
                  src={preview.objectUrl}
                  alt={preview.file.name}
                  className="max-w-full max-h-full object-contain rounded-lg shadow-sm"
                />
              ) : preview.objectUrl && preview.mimeType === 'application/pdf' ? (
                <iframe
                  src={preview.objectUrl}
                  title={preview.file.name}
                  className="w-full h-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                />
              ) : preview.objectUrl && preview.mimeType.startsWith('video/') ? (
                <video
                  src={preview.objectUrl}
                  controls
                  className="max-w-full max-h-full rounded-lg"
                />
              ) : preview.objectUrl && preview.mimeType.startsWith('audio/') ? (
                <audio src={preview.objectUrl} controls className="w-full max-w-md" />
              ) : (
                <div className="text-center space-y-3">
                  <DriveKindIcon
                    kind={classifyDriveMime(preview.file.mimeType).kind}
                    className="w-12 h-12 mx-auto"
                  />
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Pré-visualização embutida não disponível para este formato.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleRequestDownload(preview.file, 'download')}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Baixar arquivo</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <ExplorerZoomHud
        visible={zoomHudVisible}
        zoomLevel={zoomLevel}
        onChangeZoom={(lvl) => setZoomLevel(lvl, true)}
      />
    </div>
  );
}
