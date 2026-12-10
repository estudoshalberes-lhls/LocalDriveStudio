import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Archive,
  ArrowUp,
  Check,
  CheckSquare,
  ChevronRight,
  Clock,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  File,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderInput,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  List,
  Loader2,
  LogOut,
  Pencil,
  Presentation,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Star,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  classifyDriveMime,
  createDriveFolder,
  downloadDriveFileBlob,
  DriveApiError,
  DriveAuthError,
  emptyDriveTrash,
  fetchDriveAbout,
  formatDriveQuotaPercent,
  getWorkspaceExportOptions,
  isDriveFolder,
  isGoogleWorkspaceDoc,
  listDriveFiles,
  listDriveFolders,
  moveDriveFile,
  permanentlyDeleteDriveFile,
  renameDriveFile,
  toggleDriveStar,
  trashDriveFile,
  uploadDriveFile,
  type DriveAbout,
  type DriveFile,
  type DriveFileCategory,
  type DriveKind,
  type DriveSection,
  type DriveSortOption,
  type WorkspaceExportOption,
} from '../services/googleDriveApi';
import {
  clearGoogleDriveToken,
  googleDriveSignIn,
  googleDriveSignOut,
  initGoogleDriveAuth,
  type GoogleDriveAuthFailureReason,
} from '../services/googleDriveAuth';
import { downloadBlobAsFile } from '../services/fileSystem';
import type { ToastItem } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

interface GoogleDriveViewProps {
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
  canSaveToLocalHd?: boolean;
  localRootName?: string | null;
  onSaveBlobToLocalHd?: (blob: Blob, fileName: string) => Promise<void>;
}

interface BreadcrumbItem {
  id: string;
  name: string;
}

type ConfirmActionState =
  | { kind: 'trash'; files: DriveFile[] }
  | { kind: 'restore'; files: DriveFile[] }
  | { kind: 'delete-permanent'; files: DriveFile[] }
  | { kind: 'empty-trash' }
  | { kind: 'star'; file: DriveFile; nextStarred: boolean }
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

const SECTION_ITEMS: Array<{
  id: DriveSection;
  label: string;
  icon: typeof Cloud;
}> = [
  { id: 'my-drive', label: 'Meu Drive', icon: Cloud },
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
}: {
  kind: DriveKind;
  className?: string;
}) {
  switch (kind) {
    case 'folder':
      return <Folder className={`${className} text-amber-500 dark:text-amber-400`} />;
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
}: GoogleDriveViewProps) {
  // Auth state (accessToken kept strictly in React state + in-memory service cache)
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authFailureReason, setAuthFailureReason] =
    useState<GoogleDriveAuthFailureReason | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Account & Drive data state
  const [about, setAbout] = useState<DriveAbout | null>(null);
  const [section, setSection] = useState<DriveSection>('my-drive');
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [category, setCategory] = useState<DriveFileCategory>('all');
  const [sortOption, setSortOption] = useState<DriveSortOption>('folder_name');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');

  const [files, setFiles] = useState<DriveFile[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Set<string>>(() => new Set());

  // Modals & explicit confirmation dialogs
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<DriveFile | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState>(null);
  const [mutationBusy, setMutationBusy] = useState(false);

  // Upload confirmation & progress
  const [pendingUploadFiles, setPendingUploadFiles] = useState<File[]>([]);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{
    currentIndex: number;
    total: number;
    fileName: string;
    percent: number;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  // Move folder picker modal
  const [moveTargets, setMoveTargets] = useState<DriveFile[]>([]);
  const [movePath, setMovePath] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [moveFolders, setMoveFolders] = useState<DriveFile[]>([]);
  const [moveFoldersLoading, setMoveFoldersLoading] = useState(false);

  // Export format picker modal for Google Docs / Sheets / Slides
  const [exportModalFile, setExportModalFile] = useState<{
    file: DriveFile;
    destination: 'download' | 'local-hd';
  } | null>(null);

  // In-app preview modal
  const [preview, setPreview] = useState<PreviewState | null>(null);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1] ?? {
    id: 'root',
    name: 'Meu Drive',
  };

  useEffect(() => {
    const unsub = initGoogleDriveAuth(
      (session) => {
        setUser(session.user);
        setAccessToken(session.accessToken);
        setAuthFailureReason(null);
        setAuthError(null);
        setAuthReady(true);
      },
      (reason, cachedUser) => {
        setUser(cachedUser);
        setAccessToken(null);
        setAuthFailureReason(reason);
        setAuthReady(true);
      }
    );
    return unsub;
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    return () => {
      if (preview?.objectUrl) {
        URL.revokeObjectURL(preview.objectUrl);
      }
    };
  }, [preview?.objectUrl]);

  const handleDriveError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      if (err instanceof DriveAuthError) {
        clearGoogleDriveToken();
        setAccessToken(null);
        setAuthFailureReason('token-expired');
        setAuthError(err.message);
        onNotify({
          type: 'warning',
          title: 'Sessão do Google Drive expirada',
          description: 'Clique em "Reconectar com o Google" para continuar.',
        });
        return;
      }
      const message =
        err instanceof DriveApiError || err instanceof Error
          ? err.message
          : fallbackMessage;
      onNotify({
        type: 'error',
        title: fallbackMessage,
        description: message,
      });
    },
    [onNotify]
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
      if (isAppend) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setListError(null);
      }

      try {
        const result = await listDriveFiles(accessToken, {
          section,
          folderId: currentFolder.id,
          search: debouncedSearch,
          category,
          sort: sortOption,
          pageSize: 60,
          pageToken: isAppend ? opts?.pageToken : undefined,
        });

        setFiles((prev) => (isAppend ? [...prev, ...result.files] : result.files));
        setNextPageToken(result.nextPageToken);
        if (!isAppend) {
          setSelectedIds(new Set());
        }
      } catch (err) {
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
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      accessToken,
      category,
      currentFolder.id,
      debouncedSearch,
      handleDriveError,
      section,
      sortOption,
    ]
  );

  useEffect(() => {
    if (!accessToken) {
      setAbout(null);
      setFiles([]);
      setNextPageToken(undefined);
      setSelectedIds(new Set());
      return;
    }
    void loadAbout(accessToken);
  }, [accessToken, loadAbout]);

  useEffect(() => {
    if (!accessToken) return;
    void loadFiles();
  }, [accessToken, loadFiles]);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const session = await googleDriveSignIn();
      setUser(session.user);
      setAccessToken(session.accessToken);
      setAuthFailureReason(null);
      onNotify({
        type: 'success',
        title: 'Google Drive conectado',
        description: session.user.email || session.user.displayName || undefined,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível entrar com sua conta Google.';
      setAuthError(msg);
      onNotify({
        type: 'error',
        title: 'Falha ao conectar Google Drive',
        description: msg,
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await googleDriveSignOut();
      setUser(null);
      setAccessToken(null);
      setAbout(null);
      setFiles([]);
      setSelectedIds(new Set());
      setAuthFailureReason('signed-out');
      setBreadcrumbs([{ id: 'root', name: 'Meu Drive' }]);
      setSection('my-drive');
      onNotify({
        type: 'info',
        title: 'Conta do Google Drive desconectada',
      });
    } catch (err) {
      handleDriveError(err, 'Erro ao desconectar conta');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSwitchSection = (next: DriveSection) => {
    setSection(next);
    setSelectedIds(new Set());
    if (next === 'my-drive') {
      setBreadcrumbs([{ id: 'root', name: 'Meu Drive' }]);
    }
  };

  const handleOpenFolder = (folder: DriveFile) => {
    if (section === 'trash') return;
    if (section !== 'my-drive') {
      setSection('my-drive');
      setBreadcrumbs([
        { id: 'root', name: 'Meu Drive' },
        { id: folder.id, name: folder.name },
      ]);
      setSearchInput('');
      return;
    }
    setSearchInput('');
    setBreadcrumbs((prev) => {
      const existingIdx = prev.findIndex((item) => item.id === folder.id);
      if (existingIdx >= 0) return prev.slice(0, existingIdx + 1);
      return [...prev, { id: folder.id, name: folder.name }];
    });
  };

  const handleBreadcrumbClick = (index: number) => {
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
    setSearchInput('');
  };

  const toggleSelectFile = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedFiles = useMemo(
    () => files.filter((f) => selectedIds.has(f.id)),
    [files, selectedIds]
  );

  const allVisibleSelected =
    files.length > 0 && files.every((file) => selectedIds.has(file.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(files.map((f) => f.id)));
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

  const handleOpenPreview = async (file: DriveFile) => {
    if (!accessToken || isDriveFolder(file)) return;

    if (preview?.objectUrl) {
      URL.revokeObjectURL(preview.objectUrl);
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

      const isTextLike =
        kind === 'code' ||
        mimeType.startsWith('text/') ||
        mimeType === 'application/json';

      if (isTextLike && blob.size <= 1_500_000) {
        const text = await blob.text();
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
  };

  const closePreview = () => {
    if (preview?.objectUrl) {
      URL.revokeObjectURL(preview.objectUrl);
    }
    setPreview(null);
  };

  // Explicit confirmation handlers for mutations
  const handleConfirmCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!accessToken || !trimmed) return;
    setMutationBusy(true);
    try {
      const parentId = section === 'my-drive' ? currentFolder.id : 'root';
      await createDriveFolder(accessToken, trimmed, parentId);
      setCreateFolderOpen(false);
      setNewFolderName('');
      onNotify({
        type: 'success',
        title: 'Pasta criada no Google Drive',
        description: `"${trimmed}" adicionada em ${section === 'my-drive' ? currentFolder.name : 'Meu Drive'}.`,
      });
      await loadFiles();
      await loadAbout(accessToken);
    } catch (err) {
      handleDriveError(err, 'Não foi possível criar a pasta');
    } finally {
      setMutationBusy(false);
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
    async (parentId: string) => {
      if (!accessToken) return;
      setMoveFoldersLoading(true);
      try {
        const list = await listDriveFolders(accessToken, parentId);
        setMoveFolders(list);
      } catch (err) {
        handleDriveError(err, 'Não foi possível listar pastas de destino');
      } finally {
        setMoveFoldersLoading(false);
      }
    },
    [accessToken, handleDriveError]
  );

  const openMoveModal = (targets: DriveFile[]) => {
    if (targets.length === 0) return;
    setMoveTargets(targets);
    setMovePath([{ id: 'root', name: 'Meu Drive' }]);
    void loadMovePickerFolders('root');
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

  const handleConfirmUpload = async () => {
    if (!accessToken || pendingUploadFiles.length === 0) return;
    const filesToSend = [...pendingUploadFiles];
    const targetFolderId = section === 'my-drive' ? currentFolder.id : 'root';
    const targetFolderName =
      section === 'my-drive' ? currentFolder.name : 'Meu Drive';

    setUploadBusy(true);
    let uploadedCount = 0;
    try {
      for (let i = 0; i < filesToSend.length; i += 1) {
        const file = filesToSend[i];
        setUploadStatus({
          currentIndex: i + 1,
          total: filesToSend.length,
          fileName: file.name,
          percent: 0,
        });
        await uploadDriveFile(accessToken, file, targetFolderId, (pct) => {
          setUploadStatus({
            currentIndex: i + 1,
            total: filesToSend.length,
            fileName: file.name,
            percent: pct,
          });
        });
        uploadedCount += 1;
      }

      setPendingUploadFiles([]);
      setUploadStatus(null);
      onNotify({
        type: 'success',
        title:
          uploadedCount === 1
            ? 'Arquivo enviado ao Google Drive'
            : `${uploadedCount} arquivos enviados ao Google Drive`,
        description: `Salvo em ${targetFolderName}.`,
      });
      await loadFiles();
      await loadAbout(accessToken);
    } catch (err) {
      handleDriveError(err, 'Erro ao enviar arquivo para o Google Drive');
    } finally {
      setUploadBusy(false);
      setUploadStatus(null);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!accessToken || section === 'trash') return;
    e.preventDefault();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragActive(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (!accessToken || section === 'trash') return;
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (dropped.length > 0) {
      setPendingUploadFiles(dropped);
    }
  };

  const quotaPercent = about
    ? formatDriveQuotaPercent(about.storageQuota.usage, about.storageQuota.limit)
    : null;

  const displayName =
    about?.user.displayName || user?.displayName || 'Conta Google';
  const displayEmail = about?.user.emailAddress || user?.email || '';
  const photoUrl = about?.user.photoLink || user?.photoURL || undefined;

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
      <div className="flex-1 overflow-y-auto ld-glass-main flex items-center justify-center p-6">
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
                  : 'Controle seus arquivos na nuvem direto pelo programa'}
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-5">
            {isReconnect
              ? 'Por segurança, o token de acesso do Google Drive fica guardado apenas em memória enquanto o programa está aberto. Clique abaixo para autorizar novamente.'
              : 'Associe sua conta do Google para navegar pelas pastas do Meu Drive, pesquisar arquivos, enviar e baixar documentos, salvar direto no HD conectado e gerenciar sua lixeira com confirmação em cada alteração.'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-6 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800">
              <Upload className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
              <span>Enviar, baixar e exportar Docs, Planilhas e Slides</span>
            </div>
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800">
              <FolderInput className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>Criar pastas, renomear, mover e organizar arquivos</span>
            </div>
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800">
              <HardDrive className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" />
              <span>Salvar arquivos da nuvem direto no seu HD conectado</span>
            </div>
            <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>Confirmação obrigatória antes de alterar ou excluir</span>
            </div>
          </div>

          {authError && (
            <div className="mb-5 px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 text-xs text-red-700 dark:text-red-300">
              {authError}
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
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative flex-1 min-h-0 flex flex-col ld-glass-main overflow-hidden"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Hidden file input for uploading */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          if (picked.length > 0) {
            setPendingUploadFiles(picked);
          }
          e.target.value = '';
        }}
      />

      {/* Drag-and-drop overlay */}
      {dragActive && (
        <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/90 dark:bg-blue-950/85 backdrop-blur-[2px] flex flex-col items-center justify-center text-center p-6">
          <Upload className="w-10 h-10 text-blue-600 dark:text-blue-400 mb-3" />
          <p className="text-base font-semibold text-blue-900 dark:text-blue-100">
            Solte para enviar ao Google Drive
          </p>
          <p className="text-xs text-blue-700 dark:text-blue-300 mt-1">
            Destino: {section === 'my-drive' ? currentFolder.name : 'Meu Drive'}
          </p>
        </div>
      )}

      {/* Account & Quota Header Bar */}
      <div className="px-4 sm:px-6 py-3 border-b ld-glass-strip flex flex-wrap items-center justify-between gap-3 shrink-0">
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
              <div className="flex items-center gap-2.5 mt-1">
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

        <div className="flex items-center gap-2 flex-wrap">
          {section !== 'trash' && (
            <>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                disabled={uploadBusy}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg ld-btn-primary text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Enviar arquivo</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewFolderName('');
                  setCreateFolderOpen(true);
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Nova pasta</span>
              </button>
            </>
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
            <span className="hidden sm:inline">Desconectar</span>
          </button>
        </div>
      </div>

      {/* Sections + Search + Filters + View Mode Toolbar */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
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

        <div className="flex items-center gap-2 flex-wrap flex-1 sm:flex-initial justify-end min-w-0">
          <div className="relative flex-1 sm:w-56 sm:flex-initial min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Pesquisar no Drive..."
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

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as DriveFileCategory)}
            aria-label="Filtrar por tipo"
            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={sortOption}
            onChange={(e) => setSortOption(e.target.value as DriveSortOption)}
            aria-label="Ordenar arquivos"
            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`h-7 w-7 rounded-md inline-flex items-center justify-center transition-colors ${
                viewMode === 'list'
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
              title="Visualização em lista"
              aria-label="Visualização em lista"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`h-7 w-7 rounded-md inline-flex items-center justify-center transition-colors ${
                viewMode === 'grid'
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
              title="Visualização em grade"
              aria-label="Visualização em grade"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Breadcrumbs / Trash Banner / Batch Selection Bar */}
      <div className="px-4 sm:px-6 py-2 border-b border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 shrink-0 min-h-[40px]">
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
                    <span>Mover para a lixeira</span>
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
            <nav
              aria-label="Caminho no Google Drive"
              className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar text-xs"
            >
              {section === 'my-drive' && !debouncedSearch ? (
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
                    ? `Resultados para "${debouncedSearch}"`
                    : SECTION_ITEMS.find((s) => s.id === section)?.label}
                </span>
              )}
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                {files.length} {files.length === 1 ? 'item' : 'itens'}
              </span>
              {section === 'trash' && files.length > 0 && (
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

      {/* Active Upload Progress Strip */}
      {uploadStatus && (
        <div className="px-4 sm:px-6 py-2 bg-blue-50 dark:bg-blue-950/40 border-b border-blue-200/80 dark:border-blue-900/70 flex items-center gap-3 shrink-0 text-xs">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 text-blue-800 dark:text-blue-200">
              <span className="truncate font-medium">
                Enviando ({uploadStatus.currentIndex}/{uploadStatus.total}):{' '}
                {uploadStatus.fileName}
              </span>
              <span className="tabular-nums font-semibold shrink-0">
                {uploadStatus.percent}%
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-blue-200/80 dark:bg-blue-900 overflow-hidden">
              <div
                className="h-full bg-blue-600 dark:bg-blue-400 transition-all"
                style={{ width: `${uploadStatus.percent}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-3">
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

        {loading && files.length === 0 ? (
          <div className="space-y-2 py-2">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="h-11 rounded-lg bg-slate-100/80 dark:bg-slate-800/50 animate-pulse"
              />
            ))}
          </div>
        ) : files.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-6 py-12">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-center mb-3">
              <Cloud className="w-6 h-6 text-slate-400" />
            </div>
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              {debouncedSearch
                ? 'Nenhum arquivo encontrado para esta busca'
                : section === 'trash'
                  ? 'A lixeira do Google Drive está vazia'
                  : 'Nenhum item nesta pasta'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
              {section !== 'trash'
                ? 'Arraste arquivos do computador para cá ou use os botões "Enviar arquivo" e "Nova pasta".'
                : 'Itens excluídos no Google Drive aparecem aqui antes da remoção permanente.'}
            </p>
          </div>
        ) : viewMode === 'list' ? (
          <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="grid grid-cols-[32px_minmax(0,1fr)_120px_140px_96px_156px] items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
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

            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {files.map((file) => {
                const { kind, label } = classifyDriveMime(file.mimeType);
                const folder = isDriveFolder(file);
                const selected = selectedIds.has(file.id);
                const isBusy = busyFileId === file.id;
                const sizeBytes = file.size ? Number(file.size) : 0;

                return (
                  <div
                    key={file.id}
                    className={`group grid grid-cols-[32px_minmax(0,1fr)_auto] sm:grid-cols-[32px_minmax(0,1fr)_140px_156px] md:grid-cols-[32px_minmax(0,1fr)_120px_140px_156px] lg:grid-cols-[32px_minmax(0,1fr)_120px_140px_96px_156px] items-center gap-2 px-3 py-2 text-xs transition-colors ${
                      selected
                        ? 'bg-blue-50/70 dark:bg-blue-950/40'
                        : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSelectFile(file.id)}
                      className="flex items-center justify-center text-slate-400 hover:text-blue-600 dark:hover:text-blue-400"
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
                      onClick={() => {
                        if (folder) {
                          handleOpenFolder(file);
                        } else {
                          void handleOpenPreview(file);
                        }
                      }}
                      className="flex items-center gap-2.5 min-w-0 text-left"
                    >
                      <DriveKindIcon kind={kind} className="w-4 h-4 shrink-0" />
                      <span className="truncate font-medium text-slate-800 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-300">
                        {file.name}
                      </span>
                      {file.starred && (
                        <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
                      )}
                    </button>

                    <span className="hidden md:block text-slate-500 dark:text-slate-400 truncate">
                      {label}
                    </span>

                    <span className="hidden sm:block text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {formatDriveDate(file.modifiedTime)}
                    </span>

                    <span className="hidden lg:block text-right text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {folder || !sizeBytes ? '—' : formatBytes(sizeBytes)}
                    </span>

                    <div className="flex items-center justify-end gap-1">
                      {section !== 'trash' ? (
                        <>
                          {!folder && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleRequestDownload(file, 'download')
                                }
                                className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                                title="Baixar arquivo"
                                aria-label={`Baixar ${file.name}`}
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Download className="w-3.5 h-3.5" />
                                )}
                              </button>
                              {canSaveToLocalHd && onSaveBlobToLocalHd && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleRequestDownload(file, 'local-hd')
                                  }
                                  className="p-1.5 rounded-md text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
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
                            className="p-1.5 rounded-md text-slate-500 hover:text-amber-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={
                              file.starred
                                ? 'Remover estrela'
                                : 'Marcar com estrela'
                            }
                            aria-label={`Estrela para ${file.name}`}
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                file.starred
                                  ? 'text-amber-500 fill-amber-400'
                                  : ''
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenameTarget(file);
                              setRenameValue(file.name);
                            }}
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Renomear"
                            aria-label={`Renomear ${file.name}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openMoveModal([file])}
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Mover para outra pasta"
                            aria-label={`Mover ${file.name}`}
                          >
                            <FolderInput className="w-3.5 h-3.5" />
                          </button>
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Abrir no Google Drive (navegador)"
                              aria-label={`Abrir ${file.name} no Google Drive`}
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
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
              })}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {files.map((file) => {
              const { kind, label } = classifyDriveMime(file.mimeType);
              const folder = isDriveFolder(file);
              const selected = selectedIds.has(file.id);
              const showThumb =
                Boolean(file.thumbnailLink) &&
                !folder &&
                !failedThumbIds.has(file.id);
              const sizeBytes = file.size ? Number(file.size) : 0;

              return (
                <div
                  key={file.id}
                  className={`group relative rounded-xl border transition-colors flex flex-col overflow-hidden bg-white dark:bg-slate-900 ${
                    selected
                      ? 'border-blue-500 ring-1 ring-blue-500/30'
                      : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleSelectFile(file.id)}
                    className="absolute top-2 left-2 z-10 p-1 rounded-md bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700 text-slate-500 hover:text-blue-600"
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
                    onClick={() => {
                      if (folder) handleOpenFolder(file);
                      else void handleOpenPreview(file);
                    }}
                    className="h-28 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-center overflow-hidden border-b border-slate-100 dark:border-slate-800/80"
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
                      <DriveKindIcon kind={kind} className="w-9 h-9" />
                    )}
                  </button>

                  <div className="p-2.5 flex-1 flex flex-col gap-1.5">
                    <div className="flex items-start justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (folder) handleOpenFolder(file);
                          else void handleOpenPreview(file);
                        }}
                        className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate text-left hover:text-blue-600 dark:hover:text-blue-400"
                        title={file.name}
                      >
                        {file.name}
                      </button>
                      {file.starred && (
                        <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />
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
                            {!folder && (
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
                            )}
                            {!folder && canSaveToLocalHd && onSaveBlobToLocalHd && (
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
                              setConfirmAction({
                                kind: 'restore',
                                files: [file],
                              })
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
            })}
          </div>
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

      {/* Create Folder Modal (Explicit Confirmation) */}
      {createFolderOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Criar nova pasta no Google Drive"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Nova pasta no Google Drive
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Será criada dentro de{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {section === 'my-drive' ? currentFolder.name : 'Meu Drive'}
              </span>
              .
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleConfirmCreateFolder();
              }}
              className="mt-4 space-y-4"
            >
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Nome da pasta..."
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateFolderOpen(false)}
                  disabled={mutationBusy}
                  className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={mutationBusy || !newFolderName.trim()}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium disabled:opacity-40"
                >
                  {mutationBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Confirmar criação</span>
                </button>
              </div>
            </form>
          </div>
        </div>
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
                type="button"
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

      {/* Upload Confirmation Modal */}
      {pendingUploadFiles.length > 0 && !uploadBusy && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar envio ao Google Drive"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 shadow-2xl">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Confirmar envio ao Google Drive
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Destino:{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">
                {section === 'my-drive' ? currentFolder.name : 'Meu Drive'}
              </span>{' '}
              · {pendingUploadFiles.length}{' '}
              {pendingUploadFiles.length === 1 ? 'arquivo' : 'arquivos'} (
              {formatBytes(
                pendingUploadFiles.reduce((acc, f) => acc + f.size, 0)
              )}
              )
            </p>
            <div className="mt-3 max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {pendingUploadFiles.map((file, idx) => (
                <div
                  key={`${file.name}-${idx}`}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="truncate text-slate-700 dark:text-slate-200">
                    {file.name}
                  </span>
                  <span className="text-slate-400 tabular-nums shrink-0">
                    {formatBytes(file.size)}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingUploadFiles([])}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmUpload()}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg ld-btn-primary text-xs font-medium"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Confirmar envio</span>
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

      {/* Mandatory Confirmation Modal for Trash / Restore / Delete / Empty Trash / Star */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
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
                ) : confirmAction.kind === 'restore' ? (
                  <RotateCcw className="w-4 h-4" />
                ) : (
                  <AlertTriangle className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {confirmAction.kind === 'trash' && 'Mover para a lixeira do Google Drive?'}
                  {confirmAction.kind === 'restore' && 'Restaurar da lixeira?'}
                  {confirmAction.kind === 'delete-permanent' &&
                    'Excluir definitivamente do Google Drive?'}
                  {confirmAction.kind === 'empty-trash' &&
                    'Esvaziar toda a lixeira do Google Drive?'}
                  {confirmAction.kind === 'star' &&
                    (confirmAction.nextStarred
                      ? 'Marcar item com estrela?'
                      : 'Remover estrela do item?')}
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
                </p>

                {'files' in confirmAction && confirmAction.files.length > 0 && (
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

              <div className="flex items-center gap-1.5 shrink-0">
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
    </div>
  );
}
