import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Check,
  ChevronRight,
  Cloud,
  Copy,
  CornerLeftUp,
  ExternalLink,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Lock,
  LockOpen,
  Minus,
  MousePointerClick,
  Pencil,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  checkHandlePermission,
  createFolderInDirectory,
  getCachedDirectoryEntries,
  invalidateDirectoryCache,
  listDirectoryEntries,
  requestHandlePermission,
  resolveDirectoryByPath,
  setCachedDirectoryEntries,
} from '../services/fileSystem';
import {
  doesEventTouchDirectory,
  isMatchingWorkspace,
  isPathAffectedByDeletes,
  publishFsSyncEvent,
  remapPathForMoves,
  remapPathForRenames,
  subscribeFsSync,
} from '../services/fsSyncBus';
import {
  classifyDriveMime,
  copyDriveFile,
  createDriveFolder,
  DriveApiError,
  DriveAuthError,
  getDriveFileMetadata,
  getEffectiveDriveMime,
  isDriveFolder,
  isDriveShortcut,
  listDriveFiles,
  listSharedDrives,
  moveDriveFile,
  renameDriveFile,
  trashDriveFile,
  type DriveFile,
  type DriveSearchMode,
  type DriveSection,
  type DriveSortOption,
  type SharedDriveInfo,
} from '../services/googleDriveApi';
import {
  collectUploadItemsFromExternalDrop,
  collectUploadItemsFromLocalEntries,
} from '../services/googleDriveBridge';
import { useGoogleDriveSession } from '../services/googleDriveSession';
import { recoverExternalTempFile } from '../services/serverApi';
import type {
  ExtendedFileSystemDirectoryHandle,
  FallbackTree,
  LocalEntry,
  PermissionMode,
  ToastItem,
  WorkspaceRecord,
} from '../types/files';
import {
  captureExternalDropPayload,
  type CapturedExternalDrop,
} from '../utils/externalDrop';
import {
  classifyFile,
  formatBytes,
  getExtension,
  guessMimeType,
} from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

export type SplitPaneSource = 'local' | 'google-drive';

interface BreadcrumbItem {
  id: string;
  name: string;
}

interface DriveNavSnap {
  section: DriveSection;
  breadcrumbs: BreadcrumbItem[];
  driveId?: string | null;
}

const DRIVE_SECTIONS: Array<{ id: DriveSection; label: string }> = [
  { id: 'my-drive', label: 'Meu Drive' },
  { id: 'shared-drives', label: 'Drives de Equipe' },
  { id: 'shared', label: 'Compartilhados' },
  { id: 'starred', label: 'Com estrela' },
  { id: 'recent', label: 'Recentes' },
];

type LocalSortOption = 'folder_name' | 'name_asc' | 'modified_desc' | 'size_desc';

interface SplitPaneExplorerProps {
  source: SplitPaneSource;
  onChangeSource: (next: SplitPaneSource) => void;
  mainPanelSource: SplitPaneSource;
  mainDriveFolder?: { id: string; name: string };
  onSwapSides?: () => void;
  workspaceId?: string | null;
  mainWorkspaceId?: string | null;
  workspaces?: WorkspaceRecord[];
  rootName: string | null;
  rootHandle: ExtendedFileSystemDirectoryHandle | null;
  fallbackTree: FallbackTree | null;
  permissionMode: PermissionMode;
  panePath: string;
  mainPath: string;
  refreshSignal: number;
  onChangePanePath: (nextPath: string) => void;
  onChangePaneWorkspace?: (workspaceId: string) => void;
  onConnectNewPaneWorkspace?: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onTransferEntries: (
    entries: LocalEntry[],
    targetDirPath: string,
    operation: 'copy' | 'move',
    sourceHandleOverride?: ExtendedFileSystemDirectoryHandle | null
  ) => Promise<void>;
  onOpenMoveCopyModal?: (
    entries: LocalEntry[],
    sourceHandle: ExtendedFileSystemDirectoryHandle | null,
    sourceWorkspaceId: string | null,
    sourceRootName: string | null
  ) => void;
  onOpenDriveFileInStudio?: (file: DriveFile) => Promise<void>;
  onCopyDriveFilesToLocalFolder?: (
    files: DriveFile[],
    targetRootHandle: ExtendedFileSystemDirectoryHandle | null,
    targetDirPath: string,
    targetWorkspaceId: string | null,
    targetRootName: string | null
  ) => Promise<void>;
  onRequestMoveDriveFilesToLocalFolder?: (
    files: DriveFile[],
    targetRootHandle: ExtendedFileSystemDirectoryHandle | null,
    targetDirPath: string,
    targetWorkspaceId: string | null,
    targetRootName: string | null
  ) => void;
  onImportExternalDropToPane?: (
    captured: CapturedExternalDrop,
    targetDirPath: string,
    targetRootHandle: ExtendedFileSystemDirectoryHandle | null,
    targetWorkspaceId: string | null
  ) => Promise<void>;
  onDropLocalPathsFromMainToDrive?: (
    paths: string[],
    sourceWorkspaceId: string | null,
    targetDriveFolderId: string,
    targetDriveFolderName: string
  ) => Promise<void>;
  lockedFolderPaths?: Set<string>;
  unlockedFolderPaths?: Set<string>;
  onRequestUnlockFolder?: (folderPath: string, onUnlocked: () => void) => void;
  onNotify?: (toast: Omit<ToastItem, 'id'>) => void;
  onClose: () => void;
}

type DrivePaneConfirmState =
  | { kind: 'create-folder'; parentId: string; parentName: string }
  | { kind: 'rename'; file: DriveFile }
  | { kind: 'trash'; files: DriveFile[] }
  | { kind: 'move-into-folder'; files: DriveFile[]; targetFolder: DriveFile }
  | {
      kind: 'transfer-to-main-drive';
      files: DriveFile[];
      operation: 'copy' | 'move';
      targetFolder: { id: string; name: string };
    }
  | null;

function formatShortDate(msOrIso?: number | string): string {
  if (!msOrIso) return '—';
  const d = typeof msOrIso === 'number' ? new Date(msOrIso) : new Date(msOrIso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

export function SplitPaneExplorer({
  source,
  onChangeSource,
  mainPanelSource,
  mainDriveFolder = { id: 'root', name: 'Meu Drive' },
  onSwapSides,
  workspaceId = null,
  mainWorkspaceId = null,
  workspaces = [],
  rootName,
  rootHandle,
  fallbackTree,
  permissionMode,
  panePath,
  mainPath,
  refreshSignal,
  onChangePanePath,
  onChangePaneWorkspace,
  onConnectNewPaneWorkspace,
  onOpenEntry,
  onTransferEntries,
  onOpenMoveCopyModal,
  onOpenDriveFileInStudio,
  onCopyDriveFilesToLocalFolder,
  onRequestMoveDriveFilesToLocalFolder,
  onImportExternalDropToPane,
  onDropLocalPathsFromMainToDrive,
  lockedFolderPaths,
  unlockedFolderPaths,
  onRequestUnlockFolder,
  onNotify,
  onClose,
}: SplitPaneExplorerProps) {
  const gdrive = useGoogleDriveSession();

  // ---------------- Shared Pane Preferences & Interaction ----------------
  const [paneOpenMode, setPaneOpenMode] = useState<'single' | 'double'>(() => {
    try {
      return localStorage.getItem('ld-split-open-mode') === 'single'
        ? 'single'
        : 'double';
    } catch {
      return 'double';
    }
  });
  const togglePaneOpenMode = () => {
    setPaneOpenMode((prev) => {
      const next = prev === 'single' ? 'double' : 'single';
      try {
        localStorage.setItem('ld-split-open-mode', next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  // ---------------- Local HD State & Independent History ----------------
  const [entries, setEntries] = useState<LocalEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [focusedLocalPath, setFocusedLocalPath] = useState<string | null>(null);
  const lastSelectedLocalIndexRef = useRef<number | null>(null);
  const [localSearch, setLocalSearch] = useState('');
  const [localSort, setLocalSort] = useState<LocalSortOption>('folder_name');
  const [localHistory, setLocalHistory] = useState<string[]>([panePath]);
  const [localHistoryIdx, setLocalHistoryIdx] = useState(0);
  const skipLocalHistoryPushRef = useRef(false);

  const [newLocalFolderOpen, setNewLocalFolderOpen] = useState(false);
  const [newLocalFolderName, setNewLocalFolderName] = useState('');

  const [dropActive, setDropActive] = useState(false);
  const [dropTargetRowId, setDropTargetRowId] = useState<string | null>(null);
  const dragDepthRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [syncTick, setSyncTick] = useState(0);
  const [panePermState, setPanePermState] = useState<
    'granted' | 'prompt' | 'denied'
  >('granted');

  // Keep localHistory synced with external panePath changes
  useEffect(() => {
    if (skipLocalHistoryPushRef.current) {
      skipLocalHistoryPushRef.current = false;
      return;
    }
    setLocalHistory((prev) => {
      const current = prev[localHistoryIdx];
      if (current === panePath) return prev;
      const sliced = prev.slice(0, localHistoryIdx + 1);
      const next = [...sliced, panePath].slice(-40);
      setLocalHistoryIdx(next.length - 1);
      return next;
    });
  }, [panePath]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset history when workspace changes
  useEffect(() => {
    skipLocalHistoryPushRef.current = true;
    setLocalHistory([panePath]);
    setLocalHistoryIdx(0);
    setLocalSearch('');
    setSelectedPaths(new Set());
  }, [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const isDifferentWorkspace = Boolean(
    workspaceId && mainWorkspaceId && workspaceId !== mainWorkspaceId
  );
  const canMutateLocal =
    Boolean(rootHandle) &&
    panePermState === 'granted' &&
    (permissionMode === 'granted' || isDifferentWorkspace);

  // Instant reflection of rename/delete/mutation events via BroadcastChannel + Event Bus
  useEffect(() => {
    return subscribeFsSync((event) => {
      if (event.type === 'workspace-connected') return;
      if (
        !isMatchingWorkspace(event, {
          workspaceId,
          workspaceName: rootName,
        })
      ) {
        return;
      }

      if (event.type === 'renamed') {
        const nextPanePath = remapPathForRenames(panePath, event.items);
        if (nextPanePath !== panePath) {
          onChangePanePath(nextPanePath);
        }
        if (doesEventTouchDirectory(event, panePath)) {
          setEntries((prev) =>
            prev
              .map((entry) => {
                const match = event.items.find((i) => i.oldPath === entry.path);
                if (!match) return entry;
                const ext =
                  entry.kind === 'directory' ? '' : getExtension(match.newName);
                const { category, editorKind } = classifyFile(
                  match.newName,
                  entry.kind
                );
                return {
                  ...entry,
                  name: match.newName,
                  path: match.newPath,
                  extension: ext,
                  category,
                  editorKind,
                  mimeType:
                    entry.kind === 'directory'
                      ? ''
                      : guessMimeType(match.newName) || entry.mimeType,
                };
              })
              .sort((a, b) => {
                if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
                return a.name.localeCompare(b.name, 'pt-BR', { numeric: true });
              })
          );
          setSelectedPaths((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set<string>();
            for (const p of prev) {
              next.add(remapPathForRenames(p, event.items));
            }
            return next;
          });
          setSyncTick((n) => n + 1);
        }
        return;
      }

      if (event.type === 'deleted') {
        const affected = isPathAffectedByDeletes(panePath, event.items);
        if (affected.affected) {
          onChangePanePath(affected.fallbackParentPath);
          return;
        }
        if (doesEventTouchDirectory(event, panePath)) {
          setEntries((prev) =>
            prev.filter(
              (entry) =>
                !isPathAffectedByDeletes(entry.path, event.items).affected
            )
          );
          setSelectedPaths((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set<string>();
            for (const p of prev) {
              if (!isPathAffectedByDeletes(p, event.items).affected) {
                next.add(p);
              }
            }
            return next;
          });
          setSyncTick((n) => n + 1);
        }
        return;
      }

      if (event.type === 'mutated') {
        if (event.movedItems && event.movedItems.length > 0) {
          const remapped = remapPathForMoves(panePath, event.movedItems);
          if (remapped !== panePath) {
            onChangePanePath(remapped);
            return;
          }
        }
        if (doesEventTouchDirectory(event, panePath)) {
          setSyncTick((n) => n + 1);
        }
      }
    });
  }, [onChangePanePath, panePath, rootName, workspaceId]);

  const lastPaneRefreshKeyRef = useRef(`${refreshSignal}:${syncTick}`);

  useEffect(() => {
    if (source !== 'local') return;
    let cancelled = false;
    const ac = new AbortController();
    setSelectedPaths(new Set());
    lastSelectedLocalIndexRef.current = null;

    if (fallbackTree && !rootHandle) {
      setPanePermState('granted');
      setEntries(fallbackTree.directories.get(panePath) ?? []);
      setLoading(false);
      return;
    }
    if (!rootHandle) {
      setEntries([]);
      setLoading(false);
      return;
    }

    const refreshKey = `${refreshSignal}:${syncTick}`;
    const forceFresh = refreshKey !== lastPaneRefreshKeyRef.current;
    lastPaneRefreshKeyRef.current = refreshKey;

    if (forceFresh) {
      invalidateDirectoryCache(rootHandle, panePath);
    }

    const cached = forceFresh
      ? null
      : getCachedDirectoryEntries(rootHandle, panePath);
    if (cached) {
      setPanePermState('granted');
      setEntries(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }

    void (async () => {
      try {
        const perm = await checkHandlePermission(rootHandle, 'readwrite');
        if (cancelled || ac.signal.aborted) return;
        if (perm !== 'granted') {
          setPanePermState(perm === 'denied' ? 'denied' : 'prompt');
          setEntries([]);
          setLoading(false);
          return;
        }
        setPanePermState('granted');
        const dir = await resolveDirectoryByPath(rootHandle, panePath);
        if (cancelled || ac.signal.aborted) return;
        const list = await listDirectoryEntries(dir, panePath, {
          signal: ac.signal,
          onPreliminaryEntries: cached
            ? undefined
            : (prelim) => {
                if (cancelled || ac.signal.aborted) return;
                setEntries(prelim);
                setLoading(false);
              },
        });
        if (!cancelled && !ac.signal.aborted) {
          setCachedDirectoryEntries(rootHandle, panePath, list);
          setEntries(list);
        }
      } catch {
        if (!cancelled && !ac.signal.aborted && !cached) setEntries([]);
      } finally {
        if (!cancelled && !ac.signal.aborted) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [
    fallbackTree,
    panePath,
    permissionMode,
    refreshSignal,
    rootHandle,
    source,
    syncTick,
  ]);

  const handleAuthorizePane = async () => {
    if (!rootHandle) return;
    const perm = await requestHandlePermission(rootHandle, 'readwrite');
    if (perm === 'granted') {
      setPanePermState('granted');
      setSyncTick((n) => n + 1);
    } else {
      setPanePermState(perm === 'denied' ? 'denied' : 'prompt');
    }
  };

  const displayedLocalEntries = useMemo(() => {
    const q = localSearch.trim().toLowerCase();
    const filtered = q
      ? entries.filter((e) => e.name.toLowerCase().includes(q))
      : entries;

    return [...filtered].sort((a, b) => {
      if (localSort === 'folder_name') {
        if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name, 'pt-BR', { numeric: true });
      }
      if (localSort === 'name_asc') {
        return a.name.localeCompare(b.name, 'pt-BR', { numeric: true });
      }
      if (localSort === 'modified_desc') {
        if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
        return (b.lastModified || 0) - (a.lastModified || 0);
      }
      if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
      return (b.size || 0) - (a.size || 0);
    });
  }, [entries, localSearch, localSort]);

  const breadcrumbs = useMemo(
    () => (panePath ? panePath.split('/').filter(Boolean) : []),
    [panePath]
  );

  const selectedEntries = useMemo(
    () => displayedLocalEntries.filter((e) => selectedPaths.has(e.path)),
    [displayedLocalEntries, selectedPaths]
  );

  const fileOnlyLocalEntries = useMemo(
    () => displayedLocalEntries.filter((e) => e.kind === 'file'),
    [displayedLocalEntries]
  );

  const canLocalBack = localHistoryIdx > 0;
  const canLocalForward = localHistoryIdx < localHistory.length - 1;
  const canLocalUp = Boolean(panePath);

  const navigateLocalFolder = useCallback(
    (targetPath: string) => {
      setFocusedLocalPath(null);
      onChangePanePath(targetPath);
    },
    [onChangePanePath]
  );

  const handleLocalBack = () => {
    if (!canLocalBack) return;
    const nextIdx = localHistoryIdx - 1;
    const target = localHistory[nextIdx] ?? '';
    skipLocalHistoryPushRef.current = true;
    setLocalHistoryIdx(nextIdx);
    onChangePanePath(target);
  };

  const handleLocalForward = () => {
    if (!canLocalForward) return;
    const nextIdx = localHistoryIdx + 1;
    const target = localHistory[nextIdx] ?? '';
    skipLocalHistoryPushRef.current = true;
    setLocalHistoryIdx(nextIdx);
    onChangePanePath(target);
  };

  const handleLocalUp = () => {
    if (!panePath) return;
    const parts = panePath.split('/').filter(Boolean);
    parts.pop();
    navigateLocalFolder(parts.join('/'));
  };

  const handleCreateLocalFolder = async () => {
    const trimmed = newLocalFolderName.trim();
    if (!trimmed || !rootHandle || !canMutateLocal) return;
    setBusy(true);
    try {
      const targetDir = await resolveDirectoryByPath(rootHandle, panePath);
      await createFolderInDirectory(targetDir, panePath, trimmed);
      setNewLocalFolderOpen(false);
      setNewLocalFolderName('');
      publishFsSyncEvent({
        type: 'mutated',
        action: 'created',
        workspaceId: workspaceId ?? null,
        workspaceName: rootName ?? null,
        affectedParentPaths: [panePath],
      });
      setSyncTick((n) => n + 1);
      onNotify?.({
        type: 'success',
        title: `Pasta "${trimmed}" criada`,
      });
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Não foi possível criar a pasta',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  // ---------------- Google Drive State & Independent History ----------------
  const [driveSection, setDriveSection] = useState<DriveSection>('my-drive');
  const [driveActiveDriveId, setDriveActiveDriveId] = useState<string | null>(null);
  const [driveSharedDrives, setDriveSharedDrives] = useState<SharedDriveInfo[]>([]);
  const [driveBreadcrumbs, setDriveBreadcrumbs] = useState<BreadcrumbItem[]>([
    { id: 'root', name: 'Meu Drive' },
  ]);
  const [driveHistory, setDriveHistory] = useState<DriveNavSnap[]>([
    {
      section: 'my-drive',
      breadcrumbs: [{ id: 'root', name: 'Meu Drive' }],
      driveId: null,
    },
  ]);
  const [driveHistoryIdx, setDriveHistoryIdx] = useState(0);
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [driveNextPageToken, setDriveNextPageToken] = useState<string | undefined>();
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveLoadingMore, setDriveLoadingMore] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveSearchInput, setDriveSearchInput] = useState('');
  const [driveDebouncedSearch, setDriveDebouncedSearch] = useState('');
  const [driveSearchMode, setDriveSearchMode] = useState<DriveSearchMode>('name');
  const [driveSort, setDriveSort] = useState<DriveSortOption>('folder_name');
  const [selectedDriveIds, setSelectedDriveIds] = useState<Set<string>>(new Set());
  const [focusedDriveId, setFocusedDriveId] = useState<string | null>(null);
  const lastSelectedDriveIndexRef = useRef<number | null>(null);
  const [driveConfirm, setDriveConfirm] = useState<DrivePaneConfirmState>(null);
  const [driveConfirmText, setDriveConfirmText] = useState('');
  const [driveConfirmBusy, setDriveConfirmBusy] = useState(false);
  const [busyDriveFileId, setBusyDriveFileId] = useState<string | null>(null);
  const driveAbortRef = useRef<AbortController | null>(null);
  const driveRequestSeqRef = useRef(0);
  const driveHistoryRef = useRef(driveHistory);
  driveHistoryRef.current = driveHistory;
  const driveHistoryIdxRef = useRef(driveHistoryIdx);
  driveHistoryIdxRef.current = driveHistoryIdx;
  const gdriveAuthExpiredRef = useRef(gdrive.handleAuthExpired);
  gdriveAuthExpiredRef.current = gdrive.handleAuthExpired;

  const currentDriveFolder =
    driveBreadcrumbs[driveBreadcrumbs.length - 1] ?? {
      id: 'root',
      name: 'Meu Drive',
    };

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDriveDebouncedSearch(driveSearchInput.trim());
    }, 260);
    return () => window.clearTimeout(t);
  }, [driveSearchInput]);

  const navigateDrive = useCallback(
    (
      nextSection: DriveSection,
      nextCrumbs: BreadcrumbItem[],
      nextDriveId: string | null = null
    ) => {
      setDriveSection(nextSection);
      setDriveBreadcrumbs(nextCrumbs);
      setDriveActiveDriveId(nextDriveId);
      setSelectedDriveIds(new Set());
      setFocusedDriveId(null);
      lastSelectedDriveIndexRef.current = null;
      const sliced = driveHistoryRef.current.slice(0, driveHistoryIdxRef.current + 1);
      const next = [
        ...sliced,
        { section: nextSection, breadcrumbs: nextCrumbs, driveId: nextDriveId },
      ].slice(-40);
      driveHistoryRef.current = next;
      driveHistoryIdxRef.current = next.length - 1;
      setDriveHistory(next);
      setDriveHistoryIdx(next.length - 1);
    },
    []
  );

  const canDriveBack = driveHistoryIdx > 0;
  const canDriveForward = driveHistoryIdx < driveHistory.length - 1;
  const canDriveUp =
    (driveSection === 'my-drive' || driveSection === 'shared-drives') &&
    driveBreadcrumbs.length > 1;

  const handleDriveBack = () => {
    if (!canDriveBack) return;
    const idx = driveHistoryIdx - 1;
    const snap = driveHistory[idx];
    if (!snap) return;
    driveHistoryIdxRef.current = idx;
    setDriveHistoryIdx(idx);
    setDriveSection(snap.section);
    setDriveBreadcrumbs(snap.breadcrumbs);
    setDriveActiveDriveId(snap.driveId ?? null);
    setSelectedDriveIds(new Set());
    setFocusedDriveId(null);
  };

  const handleDriveForward = () => {
    if (!canDriveForward) return;
    const idx = driveHistoryIdx + 1;
    const snap = driveHistory[idx];
    if (!snap) return;
    driveHistoryIdxRef.current = idx;
    setDriveHistoryIdx(idx);
    setDriveSection(snap.section);
    setDriveBreadcrumbs(snap.breadcrumbs);
    setDriveActiveDriveId(snap.driveId ?? null);
    setSelectedDriveIds(new Set());
    setFocusedDriveId(null);
  };

  const handleDriveUp = () => {
    if (!canDriveUp) return;
    const nextCrumbs = driveBreadcrumbs.slice(0, -1);
    const nextDriveId =
      driveSection === 'shared-drives' && nextCrumbs.length <= 1
        ? null
        : driveActiveDriveId;
    navigateDrive(driveSection, nextCrumbs, nextDriveId);
  };

  const loadDrivePaneFiles = useCallback(
    async (opts?: { append?: boolean; pageToken?: string }) => {
      if (!gdrive.accessToken) return;
      const isAppend = Boolean(opts?.append && opts?.pageToken);
      const seq = ++driveRequestSeqRef.current;
      if (!isAppend) {
        driveAbortRef.current?.abort();
      }
      const controller = new AbortController();
      driveAbortRef.current = controller;

      if (
        driveSection === 'shared-drives' &&
        !driveActiveDriveId &&
        !driveDebouncedSearch
      ) {
        setDriveLoading(true);
        setDriveLoadingMore(false);
        setDriveError(null);
        setDriveFiles([]);
        setDriveNextPageToken(undefined);
        setSelectedDriveIds(new Set());
        try {
          const drives = await listSharedDrives(gdrive.accessToken, {
            signal: controller.signal,
          });
          if (controller.signal.aborted || seq !== driveRequestSeqRef.current) return;
          setDriveSharedDrives(drives);
        } catch (err) {
          if (
            controller.signal.aborted ||
            seq !== driveRequestSeqRef.current ||
            (err instanceof DOMException && err.name === 'AbortError') ||
            (err instanceof Error && err.name === 'AbortError')
          ) {
            return;
          }
          if (err instanceof DriveAuthError) {
            gdriveAuthExpiredRef.current(err.message);
          } else {
            setDriveError(
              err instanceof DriveApiError || err instanceof Error
                ? err.message
                : 'Erro ao listar Drives de Equipe.'
            );
          }
        } finally {
          if (seq === driveRequestSeqRef.current) {
            setDriveLoading(false);
          }
        }
        return;
      }

      if (isAppend) setDriveLoadingMore(true);
      else {
        setDriveLoading(true);
        setDriveLoadingMore(false);
        setDriveError(null);
        setDriveFiles([]);
        setDriveNextPageToken(undefined);
        setSelectedDriveIds(new Set());
      }
      try {
        const res = await listDriveFiles(gdrive.accessToken, {
          section: driveSection,
          folderId: currentDriveFolder.id,
          driveId: driveActiveDriveId || undefined,
          search: driveDebouncedSearch,
          searchMode: driveSearchMode,
          sort: driveSort,
          pageSize: 60,
          pageToken: isAppend ? opts?.pageToken : undefined,
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== driveRequestSeqRef.current) return;
        setDriveFiles((prev) => (isAppend ? [...prev, ...res.files] : res.files));
        setDriveNextPageToken(res.nextPageToken);
      } catch (err) {
        if (
          controller.signal.aborted ||
          seq !== driveRequestSeqRef.current ||
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          return;
        }
        if (err instanceof DriveAuthError) {
          gdriveAuthExpiredRef.current(err.message);
        } else {
          setDriveError(
            err instanceof DriveApiError || err instanceof Error
              ? err.message
              : 'Erro ao listar Google Drive.'
          );
        }
      } finally {
        if (seq === driveRequestSeqRef.current) {
          setDriveLoading(false);
          setDriveLoadingMore(false);
        }
      }
    },
    [
      currentDriveFolder.id,
      driveActiveDriveId,
      driveDebouncedSearch,
      driveSearchMode,
      driveSection,
      driveSort,
      gdrive.accessToken,
    ]
  );

  useEffect(() => {
    return () => {
      driveRequestSeqRef.current += 1;
      driveAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (source !== 'google-drive') return;
    if (!gdrive.accessToken) {
      driveRequestSeqRef.current += 1;
      driveAbortRef.current?.abort();
      setDriveFiles([]);
      setDriveNextPageToken(undefined);
      setSelectedDriveIds(new Set());
      return;
    }
    void loadDrivePaneFiles();
  }, [
    gdrive.accessToken,
    gdrive.driveRefreshTick,
    loadDrivePaneFiles,
    refreshSignal,
    source,
  ]);

  const selectedDriveFiles = useMemo(
    () => driveFiles.filter((f) => selectedDriveIds.has(f.id)),
    [driveFiles, selectedDriveIds]
  );

  const fileOnlyDriveFiles = useMemo(
    () => driveFiles.filter((f) => !isDriveFolder(f)),
    [driveFiles]
  );

  // ---------------- Selection Helpers ----------------
  const toggleLocalSelection = (
    path: string,
    idx: number,
    shiftKey = false
  ) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (
        shiftKey &&
        lastSelectedLocalIndexRef.current !== null &&
        lastSelectedLocalIndexRef.current < displayedLocalEntries.length
      ) {
        const start = Math.min(lastSelectedLocalIndexRef.current, idx);
        const end = Math.max(lastSelectedLocalIndexRef.current, idx);
        for (let i = start; i <= end; i += 1) {
          const item = displayedLocalEntries[i];
          if (item) next.add(item.path);
        }
      } else {
        if (next.has(path)) next.delete(path);
        else next.add(path);
        lastSelectedLocalIndexRef.current = idx;
      }
      return next;
    });
  };

  const toggleDriveSelection = (
    id: string,
    idx: number,
    shiftKey = false
  ) => {
    setSelectedDriveIds((prev) => {
      const next = new Set(prev);
      if (
        shiftKey &&
        lastSelectedDriveIndexRef.current !== null &&
        lastSelectedDriveIndexRef.current < driveFiles.length
      ) {
        const start = Math.min(lastSelectedDriveIndexRef.current, idx);
        const end = Math.max(lastSelectedDriveIndexRef.current, idx);
        for (let i = start; i <= end; i += 1) {
          const item = driveFiles[i];
          if (item) next.add(item.id);
        }
      } else {
        if (next.has(id)) next.delete(id);
        else next.add(id);
        lastSelectedDriveIndexRef.current = idx;
      }
      return next;
    });
  };

  // ---------------- Row Navigation & Opening ----------------
  const enterLocalFolder = (item: LocalEntry) => {
    const isProtectedFolder =
      !isDifferentWorkspace && Boolean(lockedFolderPaths?.has(item.path));
    const isLocked =
      isProtectedFolder && !unlockedFolderPaths?.has(item.path);
    if (isLocked && onRequestUnlockFolder) {
      onRequestUnlockFolder(item.path, () => navigateLocalFolder(item.path));
      return;
    }
    navigateLocalFolder(item.path);
  };

  const handleLocalRowClick = (
    e: ReactMouseEvent,
    item: LocalEntry,
    idx: number
  ) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      toggleLocalSelection(item.path, idx, e.shiftKey);
      return;
    }
    if (item.kind === 'directory') {
      enterLocalFolder(item);
      return;
    }
    setFocusedLocalPath(item.path);
    if (paneOpenMode === 'single') {
      onOpenEntry(item);
    }
  };

  const enterDriveFolder = (file: DriveFile) => {
    const targetId = file.shortcutDetails?.targetId || file.id;
    if (driveSection === 'shared-drives' && driveActiveDriveId) {
      if (driveBreadcrumbs.some((b) => b.id === targetId)) return;
      navigateDrive(
        'shared-drives',
        [...driveBreadcrumbs, { id: targetId, name: file.name }],
        driveActiveDriveId
      );
      return;
    }
    if (driveSection !== 'my-drive') {
      navigateDrive(
        'my-drive',
        [
          { id: 'root', name: 'Meu Drive' },
          { id: targetId, name: file.name },
        ],
        file.driveId ?? null
      );
      return;
    }
    if (driveBreadcrumbs.some((b) => b.id === targetId)) return;
    navigateDrive(
      'my-drive',
      [...driveBreadcrumbs, { id: targetId, name: file.name }],
      driveActiveDriveId
    );
  };

  const handleOpenDriveFile = async (file: DriveFile) => {
    if (isDriveFolder(file)) {
      enterDriveFolder(file);
      return;
    }
    if (!onOpenDriveFileInStudio) return;
    setBusyDriveFileId(file.id);
    try {
      let target = file;
      if (
        isDriveShortcut(file) &&
        file.shortcutDetails?.targetId &&
        gdrive.accessToken
      ) {
        try {
          target = await getDriveFileMetadata(
            gdrive.accessToken,
            file.shortcutDetails.targetId
          );
        } catch {
          target = file;
        }
      }
      if (isDriveFolder(target)) {
        enterDriveFolder(target);
        return;
      }
      await onOpenDriveFileInStudio(target);
    } finally {
      setBusyDriveFileId((cur) => (cur === file.id ? null : cur));
    }
  };

  const handleDriveRowClick = (
    e: ReactMouseEvent,
    file: DriveFile,
    idx: number
  ) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      toggleDriveSelection(file.id, idx, e.shiftKey);
      return;
    }
    if (isDriveFolder(file)) {
      enterDriveFolder(file);
      return;
    }
    setFocusedDriveId(file.id);
    if (paneOpenMode === 'single') {
      void handleOpenDriveFile(file);
    }
  };

  // ---------------- Cross-Pane Action Handlers ----------------
  const handleSendLocalSelectionToMain = async (op: 'copy' | 'move') => {
    if (selectedEntries.length === 0) return;

    if (mainPanelSource === 'google-drive') {
      setBusy(true);
      try {
        const items = await collectUploadItemsFromLocalEntries(
          selectedEntries,
          rootHandle,
          fallbackTree
        );
        if (items.length === 0) {
          onNotify?.({
            type: 'warning',
            title: 'Nenhum arquivo encontrado para enviar',
          });
          return;
        }
        gdrive.requestDriveUpload(items, {
          defaultFolderId: mainDriveFolder.id,
          defaultFolderName: mainDriveFolder.name,
        });
        setSelectedPaths(new Set());
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!canMutateLocal) return;
    setBusy(true);
    try {
      await onTransferEntries(selectedEntries, mainPath, op, rootHandle);
      setSelectedPaths(new Set());
      setSyncTick((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const handleSendSingleLocalToMain = async (item: LocalEntry) => {
    if (mainPanelSource === 'google-drive') {
      setBusy(true);
      try {
        const items = await collectUploadItemsFromLocalEntries(
          [item],
          rootHandle,
          fallbackTree
        );
        if (items.length > 0) {
          gdrive.requestDriveUpload(items, {
            defaultFolderId: mainDriveFolder.id,
            defaultFolderName: mainDriveFolder.name,
          });
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!canMutateLocal) return;
    setBusy(true);
    try {
      await onTransferEntries([item], mainPath, 'copy', rootHandle);
      setSyncTick((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDrivePaneAction = async () => {
    if (!driveConfirm || !gdrive.accessToken) return;
    setDriveConfirmBusy(true);
    try {
      const token = gdrive.accessToken;
      if (driveConfirm.kind === 'create-folder') {
        const name = driveConfirmText.trim();
        if (!name) return;
        await createDriveFolder(token, name, driveConfirm.parentId);
        onNotify?.({
          type: 'success',
          title: `Pasta "${name}" criada no Google Drive`,
        });
      } else if (driveConfirm.kind === 'rename') {
        const name = driveConfirmText.trim();
        if (!name || name === driveConfirm.file.name) {
          setDriveConfirm(null);
          return;
        }
        await renameDriveFile(token, driveConfirm.file.id, name);
        onNotify?.({
          type: 'success',
          title: `Renomeado para "${name}"`,
        });
      } else if (driveConfirm.kind === 'trash') {
        for (const f of driveConfirm.files) {
          await trashDriveFile(token, f.id, true);
        }
        onNotify?.({
          type: 'success',
          title:
            driveConfirm.files.length === 1
              ? `"${driveConfirm.files[0].name}" enviado para a lixeira`
              : `${driveConfirm.files.length} itens enviados para a lixeira`,
        });
        setSelectedDriveIds(new Set());
      } else if (driveConfirm.kind === 'move-into-folder') {
        for (const f of driveConfirm.files) {
          if (f.id === driveConfirm.targetFolder.id) continue;
          await moveDriveFile(
            token,
            f.id,
            f.parents ?? [],
            driveConfirm.targetFolder.id
          );
        }
        onNotify?.({
          type: 'success',
          title: `Movido para "${driveConfirm.targetFolder.name}"`,
        });
        setSelectedDriveIds(new Set());
      } else if (driveConfirm.kind === 'transfer-to-main-drive') {
        for (const f of driveConfirm.files) {
          if (driveConfirm.operation === 'copy') {
            await copyDriveFile(token, f.id, {
              name: f.name,
              parentId: driveConfirm.targetFolder.id,
            });
          } else {
            await moveDriveFile(
              token,
              f.id,
              f.parents ?? [],
              driveConfirm.targetFolder.id
            );
          }
        }
        onNotify?.({
          type: 'success',
          title:
            driveConfirm.operation === 'copy'
              ? `Copiado para "${driveConfirm.targetFolder.name}"`
              : `Movido para "${driveConfirm.targetFolder.name}"`,
        });
        setSelectedDriveIds(new Set());
      }

      setDriveConfirm(null);
      setDriveConfirmText('');
      gdrive.triggerDriveRefresh();
      await loadDrivePaneFiles();
    } catch (err) {
      if (err instanceof DriveAuthError) {
        gdrive.handleAuthExpired(err.message);
      } else {
        onNotify?.({
          type: 'error',
          title: 'Erro ao atualizar Google Drive',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    } finally {
      setDriveConfirmBusy(false);
    }
  };

  // ---------------- Drag & Drop on Pane Container & Subfolders ----------------
  const isAcceptableDrag = (e: DragEvent): boolean => {
    const types = Array.from(e.dataTransfer.types ?? []);
    if (types.includes('Files')) return true;
    if (types.includes('application/x-localdrive-paths')) return true;
    if (
      types.includes('application/x-localdrive-gdrive-pane-files') ||
      types.includes('application/x-localdrive-gdrive-ids')
    ) {
      return true;
    }
    return false;
  };

  const handlePaneDragEnter = (e: DragEvent<HTMLElement>) => {
    if (!isAcceptableDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDropActive(true);
  };

  const handlePaneDragOver = (e: DragEvent<HTMLElement>) => {
    if (!isAcceptableDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.ctrlKey || e.altKey ? 'copy' : 'move';
    if (!dropActive) setDropActive(true);
  };

  const handlePaneDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      dragDepthRef.current = 0;
      setDropActive(false);
      setDropTargetRowId(null);
    }
  };

  const executeDropOnTarget = async (
    e: DragEvent,
    targetLocalDirPath: string,
    targetDriveFolder: BreadcrumbItem
  ) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setDropActive(false);
    setDropTargetRowId(null);

    const types = Array.from(e.dataTransfer.types ?? []);

    // 1) Local HD entries dragged here (from main panel or same pane)
    const rawLocalPaths = e.dataTransfer.getData('application/x-localdrive-paths');
    if (rawLocalPaths) {
      let paths: string[] = [];
      try {
        paths = JSON.parse(rawLocalPaths) as string[];
      } catch {
        paths = [];
      }
      if (paths.length === 0) return;

      const sourceWsId =
        e.dataTransfer.getData('application/x-localdrive-source-workspace') ||
        mainWorkspaceId;

      if (source === 'google-drive') {
        if (onDropLocalPathsFromMainToDrive) {
          await onDropLocalPathsFromMainToDrive(
            paths,
            sourceWsId,
            targetDriveFolder.id,
            targetDriveFolder.name
          );
        }
        return;
      }

      if (!canMutateLocal) return;
      window.dispatchEvent(
        new CustomEvent('localdrive:pane-drop', {
          detail: {
            paths,
            targetDirPath: targetLocalDirPath,
            targetWorkspaceId: workspaceId,
            operation: e.ctrlKey || e.altKey ? 'copy' : 'move',
          },
        })
      );
      return;
    }

    // 2) Google Drive files dragged here (from GoogleDriveView or right pane)
    const rawDriveFiles = e.dataTransfer.getData(
      'application/x-localdrive-gdrive-pane-files'
    );
    if (rawDriveFiles) {
      let droppedDriveFiles: DriveFile[] = [];
      try {
        droppedDriveFiles = JSON.parse(rawDriveFiles) as DriveFile[];
      } catch {
        droppedDriveFiles = [];
      }
      if (droppedDriveFiles.length === 0) return;

      if (source === 'local') {
        if (e.ctrlKey || e.altKey) {
          await onCopyDriveFilesToLocalFolder?.(
            droppedDriveFiles,
            rootHandle,
            targetLocalDirPath,
            workspaceId,
            rootName
          );
        } else if (onRequestMoveDriveFilesToLocalFolder) {
          onRequestMoveDriveFilesToLocalFolder(
            droppedDriveFiles,
            rootHandle,
            targetLocalDirPath,
            workspaceId,
            rootName
          );
        } else {
          await onCopyDriveFilesToLocalFolder?.(
            droppedDriveFiles,
            rootHandle,
            targetLocalDirPath,
            workspaceId,
            rootName
          );
        }
        return;
      }

      // Drive -> Drive folder drop inside Drive pane
      const targetFolderObj: DriveFile = {
        id: targetDriveFolder.id,
        name: targetDriveFolder.name,
        mimeType: 'application/vnd.google-apps.folder',
      };
      setDriveConfirm({
        kind: 'move-into-folder',
        files: droppedDriveFiles,
        targetFolder: targetFolderObj,
      });
      return;
    }

    // 3) External OS files & folders dropped directly into this pane
    if (types.includes('Files')) {
      const captured = captureExternalDropPayload(e.dataTransfer);
      if (source === 'google-drive') {
        const { items, emptyArchiveDrops } =
          await collectUploadItemsFromExternalDrop(captured, {
            recoverTempFile: recoverExternalTempFile,
          });
        if (emptyArchiveDrops.length > 0) {
          const preview = emptyArchiveDrops.slice(0, 3).join(', ');
          const extra =
            emptyArchiveDrops.length > 3
              ? ` (+${emptyArchiveDrops.length - 3})`
              : '';
          onNotify?.({
            type: 'warning',
            title:
              emptyArchiveDrops.length === 1
                ? 'Arquivo sem conteúdo bloqueado (WinRAR / compactador)'
                : `${emptyArchiveDrops.length} arquivos sem conteúdo bloqueados`,
            description: `O navegador recebeu "${preview}${extra}" com 0 bytes. Extraia o arquivo para uma pasta antes de arrastar ou use o botão Enviar.`,
          });
        }
        if (items.length === 0) {
          if (emptyArchiveDrops.length === 0) {
            onNotify?.({
              type: 'warning',
              title: 'Nenhum arquivo encontrado ao soltar',
            });
          }
          return;
        }
        gdrive.requestDriveUpload(items, {
          defaultFolderId: targetDriveFolder.id,
          defaultFolderName: targetDriveFolder.name,
        });
        return;
      }

      if (source === 'local' && onImportExternalDropToPane) {
        await onImportExternalDropToPane(
          captured,
          targetLocalDirPath,
          rootHandle,
          workspaceId
        );
        setSyncTick((n) => n + 1);
      }
    }
  };

  // ---------------- Derived UI Variables ----------------
  const sameLocalFolderAsMain =
    mainPanelSource === 'local' &&
    source === 'local' &&
    !isDifferentWorkspace &&
    panePath === mainPath;

  const isLocalSplit = source === 'local';
  const isDriveSplit = source === 'google-drive';

  const currentTotalCount = isLocalSplit
    ? displayedLocalEntries.length
    : driveFiles.length;
  const currentSelectedCount = isLocalSplit
    ? selectedEntries.length
    : selectedDriveFiles.length;
  const allCurrentSelected =
    currentTotalCount > 0 && currentSelectedCount === currentTotalCount;
  const someCurrentSelected =
    currentSelectedCount > 0 && !allCurrentSelected;

  const toggleSelectAllCurrent = () => {
    if (isLocalSplit) {
      if (allCurrentSelected) {
        setSelectedPaths(new Set());
      } else {
        setSelectedPaths(new Set(displayedLocalEntries.map((e) => e.path)));
      }
    } else {
      if (allCurrentSelected) {
        setSelectedDriveIds(new Set());
      } else {
        setSelectedDriveIds(new Set(driveFiles.map((f) => f.id)));
      }
    }
  };

  const selectFilesOnlyCurrent = () => {
    if (isLocalSplit) {
      setSelectedPaths(new Set(fileOnlyLocalEntries.map((e) => e.path)));
    } else {
      setSelectedDriveIds(new Set(fileOnlyDriveFiles.map((f) => f.id)));
    }
  };

  return (
    <section
      aria-label="Painel secundário (Modo dividido)"
      onDragEnter={handlePaneDragEnter}
      onDragOver={handlePaneDragOver}
      onDragLeave={handlePaneDragLeave}
      onDrop={(e) =>
        void executeDropOnTarget(e, panePath, currentDriveFolder)
      }
      className={`relative w-full lg:w-1/2 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/75 flex flex-col min-w-0 min-h-0 shrink-0 transition-colors ${
        dropActive && !dropTargetRowId
          ? 'ring-2 ring-inset ring-blue-500 bg-blue-50/40 dark:bg-blue-950/30'
          : ''
      }`}
    >
      {/* Top Source Switcher & Group Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-100/90 dark:bg-slate-900/95 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          {/* Segmented Source Selector: HD Local vs Google Drive */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0"
            role="group"
            aria-label="Origem do painel direito"
          >
            <button
              type="button"
              onClick={() => onChangeSource('local')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                isLocalSplit
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Navegar livremente em uma pasta do HD Local neste painel"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>HD Local</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeSource('google-drive')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                isDriveSplit
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Navegar livremente no Google Drive neste painel"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Google Drive</span>
              {gdrive.isConnected && (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isDriveSplit ? 'bg-emerald-300' : 'bg-emerald-500'
                  }`}
                />
              )}
            </button>
          </div>

          {/* Context Picker for Active Source */}
          {isLocalSplit ? (
            <div className="flex items-center gap-1.5 min-w-0">
              {workspaces.length > 0 && (
                <select
                  value={workspaceId || ''}
                  onChange={(e) => {
                    if (e.target.value && onChangePaneWorkspace) {
                      onChangePaneWorkspace(e.target.value);
                    }
                  }}
                  aria-label="Pasta conectada do painel direito"
                  className="h-7 min-w-0 max-w-[175px] px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                >
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name}
                      {ws.id === mainWorkspaceId ? ' (atual)' : ''}
                    </option>
                  ))}
                </select>
              )}
              {onConnectNewPaneWorkspace && (
                <button
                  type="button"
                  onClick={onConnectNewPaneWorkspace}
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 border border-slate-200 dark:border-slate-700 transition-colors whitespace-nowrap shrink-0"
                  title="Conectar outra pasta local neste painel"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Conectar pasta</span>
                </button>
              )}
            </div>
          ) : (
            gdrive.isConnected && (
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {DRIVE_SECTIONS.map((sec) => {
                  const active = driveSection === sec.id;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => {
                        setDriveSearchInput('');
                        setDriveDebouncedSearch('');
                        navigateDrive(
                          sec.id,
                          sec.id === 'shared-drives'
                            ? [{ id: 'shared-drives', name: 'Drives de Equipe' }]
                            : sec.id === 'my-drive'
                              ? [{ id: 'root', name: 'Meu Drive' }]
                              : [{ id: sec.id, name: sec.label }],
                          null
                        );
                      }}
                      className={`h-7 px-2 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 border border-slate-200 dark:border-slate-700 shadow-2xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      {sec.label}
                    </button>
                  );
                })}
              </div>
            )
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onSwapSides && (
            <button
              type="button"
              onClick={onSwapSides}
              className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors whitespace-nowrap"
              title="Inverter lados (Esquerda ↔ Direita)"
            >
              <ArrowRightLeft className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Trocar lados</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 shrink-0"
            title="Fechar tela dividida"
            aria-label="Fechar tela dividida"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Navigation History + Breadcrumbs Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          <button
            type="button"
            disabled={isLocalSplit ? !canLocalBack : !canDriveBack}
            onClick={isLocalSplit ? handleLocalBack : handleDriveBack}
            className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35 flex items-center justify-center shrink-0"
            title="Voltar"
            aria-label="Voltar no painel direito"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={isLocalSplit ? !canLocalForward : !canDriveForward}
            onClick={isLocalSplit ? handleLocalForward : handleDriveForward}
            className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35 flex items-center justify-center shrink-0"
            title="Avançar"
            aria-label="Avançar no painel direito"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={isLocalSplit ? !canLocalUp : !canDriveUp}
            onClick={isLocalSplit ? handleLocalUp : handleDriveUp}
            className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35 flex items-center justify-center shrink-0"
            title="Subir um nível"
            aria-label="Subir um nível"
          >
            <CornerLeftUp className="w-3.5 h-3.5" />
          </button>

          {isLocalSplit ? (
            <nav className="flex items-center gap-0.5 text-xs min-w-0 overflow-x-auto no-scrollbar ml-1">
              <button
                type="button"
                onClick={() => navigateLocalFolder('')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md shrink-0 ${
                  panePath === ''
                    ? 'font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <FolderOpen className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                <span className="max-w-[120px] truncate">{rootName || 'Raiz'}</span>
              </button>
              {breadcrumbs.map((seg, idx) => {
                const full = breadcrumbs.slice(0, idx + 1).join('/');
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <div key={full} className="flex items-center gap-0.5 shrink-0">
                    <ChevronRight className="w-3 h-3 text-slate-400" />
                    <button
                      type="button"
                      onClick={() => navigateLocalFolder(full)}
                      className={`px-1.5 py-1 rounded-md max-w-[110px] truncate ${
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
            </nav>
          ) : (
            <nav className="flex items-center gap-0.5 text-xs min-w-0 overflow-x-auto no-scrollbar ml-1">
              {driveSection === 'my-drive' || driveSection === 'shared-drives' ? (
                driveBreadcrumbs.map((crumb, idx) => {
                  const isLast = idx === driveBreadcrumbs.length - 1;
                  return (
                    <div
                      key={`${crumb.id}-${idx}`}
                      className="flex items-center gap-0.5 shrink-0"
                    >
                      {idx > 0 && (
                        <ChevronRight className="w-3 h-3 text-slate-400" />
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          navigateDrive(
                            driveSection,
                            driveBreadcrumbs.slice(0, idx + 1),
                            driveSection === 'shared-drives' && idx === 0
                              ? null
                              : driveActiveDriveId
                          )
                        }
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md max-w-[130px] truncate ${
                          isLast
                            ? 'font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {idx === 0 && (
                          <Cloud className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                        )}
                        <span className="truncate">{crumb.name}</span>
                      </button>
                    </div>
                  );
                })
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md font-semibold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800">
                  <Cloud className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                  <span>
                    {DRIVE_SECTIONS.find((s) => s.id === driveSection)?.label ??
                      'Google Drive'}
                  </span>
                </span>
              )}
            </nav>
          )}
        </div>

        {/* Refresh + New Folder */}
        <div className="flex items-center gap-1 shrink-0">
          {((isLocalSplit && canMutateLocal) ||
            (isDriveSplit &&
              gdrive.isConnected &&
              (driveSection === 'my-drive' ||
                (driveSection === 'shared-drives' && Boolean(driveActiveDriveId))))) && (
            <button
              type="button"
              onClick={() => {
                if (isLocalSplit) {
                  setNewLocalFolderName('');
                  setNewLocalFolderOpen((v) => !v);
                } else {
                  setDriveConfirmText('');
                  setDriveConfirm({
                    kind: 'create-folder',
                    parentId: currentDriveFolder.id,
                    parentName: currentDriveFolder.name,
                  });
                }
              }}
              className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1"
              title="Criar nova pasta neste painel"
            >
              <FolderPlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden xl:inline">Nova pasta</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isLocalSplit) setSyncTick((n) => n + 1);
              else void loadDrivePaneFiles();
            }}
            className="h-7 w-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center"
            title="Atualizar este painel"
            aria-label="Atualizar este painel"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                (isLocalSplit ? loading : driveLoading) ? 'animate-spin' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {/* Independent Search, Sort & Click-Behavior Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 shrink-0">
        <div className="relative flex-1 min-w-[140px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={isLocalSplit ? localSearch : driveSearchInput}
            onChange={(e) => {
              if (isLocalSplit) setLocalSearch(e.target.value);
              else setDriveSearchInput(e.target.value);
            }}
            placeholder={
              isLocalSplit
                ? 'Filtrar pasta atual...'
                : driveSearchMode === 'fullText'
                  ? 'Buscar no conteúdo...'
                  : 'Pesquisar por nome...'
            }
            className="w-full h-7 pl-8 pr-7 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          {(isLocalSplit ? localSearch : driveSearchInput) && (
            <button
              type="button"
              onClick={() => {
                if (isLocalSplit) setLocalSearch('');
                else setDriveSearchInput('');
              }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Limpar busca"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {!isLocalSplit && (
          <div className="inline-flex h-7 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setDriveSearchMode('name')}
              className={`px-1.5 rounded text-[10px] font-medium transition-colors ${
                driveSearchMode === 'name'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Nome
            </button>
            <button
              type="button"
              onClick={() => setDriveSearchMode('fullText')}
              className={`px-1.5 rounded text-[10px] font-medium transition-colors ${
                driveSearchMode === 'fullText'
                  ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Conteúdo
            </button>
          </div>
        )}

        <select
          value={isLocalSplit ? localSort : driveSort}
          onChange={(e) => {
            if (isLocalSplit) setLocalSort(e.target.value as LocalSortOption);
            else setDriveSort(e.target.value as DriveSortOption);
          }}
          aria-label="Ordenação do painel direito"
          className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
        >
          <option value="folder_name">Pastas primeiro</option>
          <option value="name_asc">Nome (A–Z)</option>
          <option value="modified_desc">Mais recentes</option>
          <option value="size_desc">Maior tamanho</option>
        </select>

        <button
          type="button"
          onClick={togglePaneOpenMode}
          className={`h-7 px-2 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
            paneOpenMode === 'single'
              ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
          }`}
          title="Pastas sempre abrem em 1 clique. Escolha se arquivos abrem com 1 ou 2 cliques."
        >
          <MousePointerClick className="w-3 h-3" />
          <span>{paneOpenMode === 'single' ? '1 clique' : '2 cliques'}</span>
        </button>
      </div>

      {/* Inline New Local Folder Creator */}
      {isLocalSplit && newLocalFolderOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreateLocalFolder();
          }}
          className="flex items-center gap-2 px-3 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 shrink-0"
        >
          <FolderPlus className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={newLocalFolderName}
            onChange={(e) => setNewLocalFolderName(e.target.value)}
            placeholder="Nome da nova pasta..."
            className="flex-1 min-w-0 h-7 px-2.5 rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <button
            type="submit"
            disabled={!newLocalFolderName.trim() || busy}
            className="h-7 px-2.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-xs font-medium text-white"
          >
            Criar
          </button>
          <button
            type="button"
            onClick={() => setNewLocalFolderOpen(false)}
            className="h-7 px-2 rounded-md text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
          >
            Cancelar
          </button>
        </form>
      )}

      {/* Selection Transfer Bar (adapts automatically to Left <-> Right direction) */}
      {currentSelectedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-blue-50/90 dark:bg-blue-950/50 border-b border-blue-200/80 dark:border-blue-900/70 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-blue-900 dark:text-blue-200 tabular-nums">
              {currentSelectedCount}{' '}
              {currentSelectedCount === 1 ? 'selecionado' : 'selecionados'}
            </span>
            <button
              type="button"
              onClick={() => {
                if (isLocalSplit) setSelectedPaths(new Set());
                else setSelectedDriveIds(new Set());
              }}
              className="text-[11px] text-blue-700 dark:text-blue-300 hover:underline"
            >
              Limpar
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isLocalSplit && mainPanelSource === 'local' && canMutateLocal && (
              <>
                {onOpenMoveCopyModal && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onOpenMoveCopyModal(
                        selectedEntries,
                        rootHandle,
                        workspaceId,
                        rootName
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-medium"
                  >
                    <FolderInput className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    <span>Mover / copiar</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSendLocalSelectionToMain('copy')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-100/60 dark:hover:bg-blue-900/50 font-medium"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copiar p/ esquerda</span>
                </button>
                <button
                  type="button"
                  disabled={busy || sameLocalFolderAsMain}
                  onClick={() => void handleSendLocalSelectionToMain('move')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-medium"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>Mover p/ esquerda</span>
                </button>
              </>
            )}

            {isLocalSplit && mainPanelSource === 'google-drive' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendLocalSelectionToMain('copy')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-medium"
                title={`Enviar selecionados para "${mainDriveFolder.name}" no Google Drive`}
              >
                <Upload className="w-3 h-3" />
                <span>Enviar p/ Google Drive</span>
              </button>
            )}

            {isDriveSplit && mainPanelSource === 'local' && (
              <>
                <button
                  type="button"
                  disabled={!onCopyDriveFilesToLocalFolder}
                  onClick={() =>
                    void onCopyDriveFilesToLocalFolder?.(
                      selectedDriveFiles,
                      null,
                      mainPath,
                      mainWorkspaceId,
                      null
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-100/60 dark:hover:bg-blue-900/50 font-medium"
                  title="Baixar cópia para a pasta aberta no HD Local"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copiar p/ HD Local</span>
                </button>
                {onRequestMoveDriveFilesToLocalFolder && (
                  <button
                    type="button"
                    onClick={() =>
                      onRequestMoveDriveFilesToLocalFolder(
                        selectedDriveFiles,
                        null,
                        mainPath,
                        mainWorkspaceId,
                        null
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium"
                    title="Copiar para o HD Local e enviar os originais para a lixeira do Drive (com confirmação)"
                  >
                    <ArrowLeft className="w-3 h-3" />
                    <span>Mover p/ HD Local</span>
                  </button>
                )}
              </>
            )}

            {isDriveSplit && mainPanelSource === 'google-drive' && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setDriveConfirm({
                      kind: 'transfer-to-main-drive',
                      files: selectedDriveFiles,
                      operation: 'copy',
                      targetFolder: mainDriveFolder,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-100/60 dark:hover:bg-blue-900/50 font-medium"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copiar p/ esquerda</span>
                </button>
                <button
                  type="button"
                  disabled={currentDriveFolder.id === mainDriveFolder.id}
                  onClick={() =>
                    setDriveConfirm({
                      kind: 'transfer-to-main-drive',
                      files: selectedDriveFiles,
                      operation: 'move',
                      targetFolder: mainDriveFolder,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-medium"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>Mover p/ esquerda</span>
                </button>
              </>
            )}

            {isDriveSplit && (
              <button
                type="button"
                onClick={() =>
                  setDriveConfirm({ kind: 'trash', files: selectedDriveFiles })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-slate-800 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-medium"
              >
                <Trash2 className="w-3 h-3" />
                <span>Lixeira</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Select-All Master Bar */}
      {((isLocalSplit && rootHandle && panePermState === 'granted' && !loading) ||
        (isDriveSplit && gdrive.isConnected && !driveLoading)) &&
        currentTotalCount > 0 && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-100/70 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800 text-[11px] shrink-0 select-none">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={toggleSelectAllCurrent}
                className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 font-medium"
              >
                <span
                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                    allCurrentSelected || someCurrentSelected
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {allCurrentSelected ? (
                    <Check className="w-3 h-3" />
                  ) : someCurrentSelected ? (
                    <Minus className="w-3 h-3" />
                  ) : null}
                </span>
                <span className="tabular-nums">
                  {allCurrentSelected ? 'Desmarcar todos' : 'Selecionar todos'} (
                  {currentTotalCount})
                </span>
              </button>

              {((isLocalSplit &&
                fileOnlyLocalEntries.length > 0 &&
                fileOnlyLocalEntries.length < displayedLocalEntries.length) ||
                (isDriveSplit &&
                  fileOnlyDriveFiles.length > 0 &&
                  fileOnlyDriveFiles.length < driveFiles.length)) && (
                <button
                  type="button"
                  onClick={selectFilesOnlyCurrent}
                  className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                >
                  Só arquivos (
                  {isLocalSplit
                    ? fileOnlyLocalEntries.length
                    : fileOnlyDriveFiles.length}
                  )
                </button>
              )}
            </div>

            <span className="text-[11px] text-slate-400 dark:text-slate-500 hidden sm:inline">
              Clique na pasta para abrir · Arraste entre lados
            </span>
          </div>
        )}

      {/* Drop Hint Bar */}
      {dropActive && (
        <div className="px-3 py-1.5 bg-blue-600 text-white text-[11px] font-medium flex items-center gap-1.5 shrink-0">
          <ArrowRightLeft className="w-3.5 h-3.5" />
          <span>
            {isDriveSplit
              ? `Solte aqui para enviar para "${currentDriveFolder.name}" no Google Drive`
              : `Solte aqui para transferir para "${
                  panePath ? `${rootName}/${panePath}` : rootName || 'HD Local'
                }"`}
          </span>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
        {isDriveSplit ? (
          !gdrive.isConnected ? (
            <div className="py-14 px-6 flex flex-col items-center justify-center text-center max-w-sm mx-auto gap-3">
              <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <Cloud className="w-6 h-6" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Google Drive no painel direito
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Conecte sua conta Google de forma opcional para navegar no Drive
                  lado a lado com o seu HD local e arrastar arquivos entre os dois.
                </p>
              </div>
              {gdrive.unauthorizedDomainInfo && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-900 rounded-lg px-3 py-2">
                  Domínio <span className="font-mono">{gdrive.unauthorizedDomainInfo.hostname}</span> precisa estar autorizado no Firebase Authentication.
                </p>
              )}
              <button
                type="button"
                onClick={() =>
                  void (gdrive.authFailureReason === 'token-expired' && gdrive.user
                    ? gdrive.reconnectSmoothly()
                    : gdrive.signIn())
                }
                disabled={gdrive.authBusy}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-medium text-white transition-colors"
              >
                {gdrive.authBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Cloud className="w-3.5 h-3.5" />
                )}
                <span>
                  {gdrive.authFailureReason === 'token-expired' && gdrive.user
                    ? 'Reconectar Google Drive'
                    : 'Conectar Google Drive'}
                </span>
              </button>
            </div>
          ) : driveLoading ? (
            <div className="py-16 flex flex-col items-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
              <span>Carregando Google Drive...</span>
            </div>
          ) : driveError ? (
            <div className="py-14 px-5 flex flex-col items-center text-center gap-2">
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                {driveError}
              </p>
              <button
                type="button"
                onClick={() => void loadDrivePaneFiles()}
                className="h-8 px-3 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Tentar novamente
              </button>
            </div>
          ) : driveSection === 'shared-drives' &&
            !driveActiveDriveId &&
            !driveDebouncedSearch ? (
            driveSharedDrives.length === 0 ? (
              <div className="py-16 flex flex-col items-center text-center px-4">
                <HardDrive className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-2" />
                <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Nenhum Drive de Equipe encontrado
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {driveSharedDrives.map((drive) => (
                  <button
                    key={drive.id}
                    type="button"
                    onClick={() =>
                      navigateDrive(
                        'shared-drives',
                        [
                          { id: 'shared-drives', name: 'Drives de Equipe' },
                          { id: drive.id, name: drive.name },
                        ],
                        drive.id
                      )
                    }
                    className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <HardDrive className="w-4 h-4 text-blue-500 shrink-0" />
                      <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                        {drive.name}
                      </span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            )
          ) : driveFiles.length === 0 ? (
            <div className="py-16 flex flex-col items-center text-center px-4">
              <Cloud className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-2" />
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Pasta vazia no Google Drive
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                Arraste arquivos do painel esquerdo ou do computador para enviar para cá.
              </p>
            </div>
          ) : (
            <>
              {driveFiles.map((file, idx) => {
                const folder = isDriveFolder(file);
                const { kind, label } = classifyDriveMime(getEffectiveDriveMime(file));
                const isSelected = selectedDriveIds.has(file.id);
                const isFocused = focusedDriveId === file.id;
                const isDropRow = dropTargetRowId === file.id;
                const isRowBusy = busyDriveFileId === file.id;
                const sizeBytes = file.size ? Number(file.size) : 0;

                return (
                  <div
                    key={file.id}
                    draggable
                    onDragStart={(e) => {
                      const itemsToDrag = isSelected
                        ? selectedDriveFiles
                        : [file];
                      e.dataTransfer.effectAllowed = 'copyMove';
                      e.dataTransfer.setData(
                        'application/x-localdrive-gdrive-pane-files',
                        JSON.stringify(itemsToDrag)
                      );
                      e.dataTransfer.setData(
                        'application/x-localdrive-gdrive-ids',
                        JSON.stringify(itemsToDrag.map((f) => f.id))
                      );
                    }}
                    onDragOver={(e) => {
                      if (!folder) return;
                      if (isAcceptableDrag(e)) {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetRowId(file.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTargetRowId === file.id) setDropTargetRowId(null);
                    }}
                    onDrop={(e) => {
                      if (!folder) return;
                      void executeDropOnTarget(e, panePath, {
                        id: file.id,
                        name: file.name,
                      });
                    }}
                    onClick={(e) => handleDriveRowClick(e, file, idx)}
                    onDoubleClick={() => {
                      if (!folder) void handleOpenDriveFile(file);
                    }}
                    className={`group flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition-colors ${
                      isDropRow
                        ? 'bg-blue-100/90 dark:bg-blue-900/50 ring-2 ring-inset ring-blue-500'
                        : isSelected
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                          : isFocused
                            ? 'bg-slate-100/80 dark:bg-slate-800/70'
                            : 'hover:bg-white dark:hover:bg-slate-900 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleDriveSelection(file.id, idx, e.shiftKey);
                        }}
                        className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                        }`}
                        aria-label={`Selecionar ${file.name}`}
                      >
                        {isSelected && <Check className="w-3 h-3" />}
                      </button>

                      {folder ? (
                        <Folder className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                      ) : (
                        <FileTypeIcon
                          category={
                            kind === 'document'
                              ? 'document'
                              : kind === 'spreadsheet'
                                ? 'spreadsheet'
                                : kind === 'pdf'
                                  ? 'pdf'
                                  : kind === 'code'
                                    ? 'text'
                                    : kind === 'image' ||
                                        kind === 'video' ||
                                        kind === 'audio'
                                      ? 'media'
                                      : 'other'
                          }
                          extension={file.fileExtension || ''}
                          className="w-4 h-4 shrink-0"
                        />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate font-medium">
                            {file.name}
                          </span>
                          {file.starred && (
                            <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">
                          {folder
                            ? 'Pasta'
                            : `${label}${sizeBytes ? ` · ${formatBytes(sizeBytes)}` : ''}`}
                          {file.modifiedTime
                            ? ` · ${formatShortDate(file.modifiedTime)}`
                            : ''}
                        </span>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {!folder && onOpenDriveFileInStudio && (
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={() => void handleOpenDriveFile(file)}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition-opacity inline-flex items-center gap-1"
                          title="Abrir no Studio"
                        >
                          {isRowBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <ExternalLink className="w-3 h-3" />
                          )}
                          <span className="hidden sm:inline">Abrir</span>
                        </button>
                      )}
                      {mainPanelSource === 'local' &&
                        onCopyDriveFilesToLocalFolder && (
                          <button
                            type="button"
                            onClick={() =>
                              void onCopyDriveFilesToLocalFolder(
                                [file],
                                null,
                                mainPath,
                                mainWorkspaceId,
                                null
                              )
                            }
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-blue-100 dark:hover:bg-blue-950/60 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 transition-opacity"
                            title="Copiar para a pasta aberta no HD Local"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => {
                          setDriveConfirmText(file.name);
                          setDriveConfirm({ kind: 'rename', file });
                        }}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-opacity"
                        title="Renomear"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDriveConfirm({ kind: 'trash', files: [file] })
                        }
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/50 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-opacity"
                        title="Mover para lixeira"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                      {folder && (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-500" />
                      )}
                    </div>
                  </div>
                );
              })}

              {driveNextPageToken && (
                <div className="p-3 flex justify-center">
                  <button
                    type="button"
                    disabled={driveLoadingMore}
                    onClick={() =>
                      void loadDrivePaneFiles({
                        append: true,
                        pageToken: driveNextPageToken,
                      })
                    }
                    className="h-7 px-3 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    {driveLoadingMore ? 'Carregando...' : 'Carregar mais'}
                  </button>
                </div>
              )}
            </>
          )
        ) : !rootHandle && !fallbackTree ? (
          <div className="py-14 px-6 flex flex-col items-center justify-center text-center max-w-sm mx-auto gap-3">
            <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
              <HardDrive className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Nenhuma pasta do HD Local conectada
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Conecte uma pasta do seu computador para navegar lado a lado e
                trocar arquivos com o painel esquerdo.
              </p>
            </div>
            {onConnectNewPaneWorkspace && (
              <button
                type="button"
                onClick={onConnectNewPaneWorkspace}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Conectar pasta do HD</span>
              </button>
            )}
          </div>
        ) : panePermState !== 'granted' ? (
          <div className="py-16 flex flex-col items-center text-center px-5 gap-3">
            <HardDrive className="w-8 h-8 text-amber-500" />
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Autorizar acesso a &ldquo;{rootName}&rdquo;
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Confirme a permissão do navegador para visualizar e transferir
                arquivos com esta pasta.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleAuthorizePane()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Autorizar pasta</span>
            </button>
          </div>
        ) : loading ? (
          <div className="py-16 flex flex-col items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
            <span>Carregando pasta...</span>
          </div>
        ) : displayedLocalEntries.length === 0 ? (
          <div className="py-16 flex flex-col items-center text-center px-4">
            <FolderOpen className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-2" />
            <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
              {localSearch.trim() ? 'Nenhum item encontrado' : 'Pasta vazia'}
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
              Arraste arquivos do painel esquerdo para transferir para cá.
            </p>
          </div>
        ) : (
          displayedLocalEntries.map((item, idx) => {
            const isSelected = selectedPaths.has(item.path);
            const isFocused = focusedLocalPath === item.path;
            const isDropRow = dropTargetRowId === item.path;
            const isProtectedFolder =
              item.kind === 'directory' &&
              !isDifferentWorkspace &&
              Boolean(lockedFolderPaths?.has(item.path));
            const isLockedFolder =
              isProtectedFolder && !unlockedFolderPaths?.has(item.path);

            return (
              <div
                key={item.path}
                draggable={(canMutateLocal || Boolean(fallbackTree)) && !isLockedFolder}
                onDragStart={(e) => {
                  const paths = isSelected
                    ? Array.from(selectedPaths)
                    : [item.path];
                  e.dataTransfer.setData(
                    'application/x-localdrive-paths',
                    JSON.stringify(paths)
                  );
                  if (workspaceId) {
                    e.dataTransfer.setData(
                      'application/x-localdrive-source-workspace',
                      workspaceId
                    );
                  }
                  e.dataTransfer.effectAllowed = 'copyMove';
                }}
                onDragOver={(e) => {
                  if (item.kind !== 'directory' || !canMutateLocal) return;
                  if (isAcceptableDrag(e)) {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropTargetRowId(item.path);
                  }
                }}
                onDragLeave={() => {
                  if (dropTargetRowId === item.path) setDropTargetRowId(null);
                }}
                onDrop={(e) => {
                  if (item.kind !== 'directory') return;
                  void executeDropOnTarget(e, item.path, currentDriveFolder);
                }}
                onClick={(e) => handleLocalRowClick(e, item, idx)}
                onDoubleClick={() => {
                  if (item.kind === 'file') onOpenEntry(item);
                }}
                className={`group flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition-colors ${
                  isDropRow
                    ? 'bg-blue-100/90 dark:bg-blue-900/50 ring-2 ring-inset ring-blue-500'
                    : isSelected
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-100'
                      : isFocused
                        ? 'bg-slate-100/80 dark:bg-slate-800/70'
                        : 'hover:bg-white dark:hover:bg-slate-900 text-slate-800 dark:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLocalSelection(item.path, idx, e.shiftKey);
                    }}
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                    }`}
                    aria-label={`Selecionar ${item.name}`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                  </button>
                  <FileTypeIcon
                    category={item.category}
                    extension={item.extension}
                    className="w-4 h-4 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate font-medium">{item.name}</span>
                      {isLockedFolder ? (
                        <span
                          className="inline-flex items-center px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 shrink-0"
                          title="Pasta protegida por senha"
                        >
                          <Lock className="w-2.5 h-2.5" />
                        </span>
                      ) : isProtectedFolder ? (
                        <span
                          className="inline-flex items-center px-1 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 shrink-0"
                          title="Pasta protegida (desbloqueada nesta sessão)"
                        >
                          <LockOpen className="w-2.5 h-2.5" />
                        </span>
                      ) : null}
                    </div>
                    <span className="text-[10px] text-slate-400 dark:text-slate-500">
                      {item.kind === 'directory'
                        ? 'Pasta'
                        : formatBytes(item.size)}
                      {item.lastModified
                        ? ` · ${formatShortDate(item.lastModified)}`
                        : ''}
                    </span>
                  </div>
                </div>

                <div
                  className="flex items-center gap-1 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  {item.kind === 'file' && (
                    <button
                      type="button"
                      onClick={() => onOpenEntry(item)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition-opacity inline-flex items-center gap-1"
                      title="Abrir arquivo"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span className="hidden sm:inline">Abrir</span>
                    </button>
                  )}
                  {(canMutateLocal || mainPanelSource === 'google-drive') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSendSingleLocalToMain(item)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded hover:bg-blue-100 dark:hover:bg-blue-950/60 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 transition-opacity"
                      title={
                        mainPanelSource === 'google-drive'
                          ? `Enviar "${item.name}" para "${mainDriveFolder.name}" no Google Drive`
                          : 'Copiar para a pasta do painel esquerdo'
                      }
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {item.kind === 'directory' && (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-500" />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Explicit Confirmation Modal for Google Drive Mutations inside Split Pane */}
      {driveConfirm && (
        <div
          className="fixed inset-0 z-[110] bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !driveConfirmBusy && setDriveConfirm(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Cloud className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {driveConfirm.kind === 'create-folder'
                    ? 'Nova pasta no Google Drive'
                    : driveConfirm.kind === 'rename'
                      ? 'Renomear no Google Drive'
                      : driveConfirm.kind === 'trash'
                        ? 'Mover para a lixeira do Google Drive'
                        : driveConfirm.kind === 'move-into-folder'
                          ? 'Mover no Google Drive'
                          : driveConfirm.operation === 'copy'
                            ? 'Copiar no Google Drive'
                            : 'Mover no Google Drive'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {driveConfirm.kind === 'create-folder'
                    ? `Destino: ${driveConfirm.parentName}`
                    : driveConfirm.kind === 'rename'
                      ? `Original: ${driveConfirm.file.name}`
                      : driveConfirm.kind === 'trash'
                        ? `${driveConfirm.files.length} ${
                            driveConfirm.files.length === 1 ? 'item' : 'itens'
                          } selecionados`
                        : `Destino: ${driveConfirm.targetFolder.name}`}
                </p>
              </div>
            </div>

            {(driveConfirm.kind === 'create-folder' ||
              driveConfirm.kind === 'rename') && (
              <input
                type="text"
                autoFocus
                value={driveConfirmText}
                onChange={(e) => setDriveConfirmText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && driveConfirmText.trim()) {
                    e.preventDefault();
                    void handleConfirmDrivePaneAction();
                  }
                }}
                placeholder={
                  driveConfirm.kind === 'create-folder'
                    ? 'Nome da pasta...'
                    : 'Novo nome...'
                }
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            )}

            {driveConfirm.kind === 'trash' && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Tem certeza que deseja enviar{' '}
                <strong>
                  {driveConfirm.files.length === 1
                    ? `"${driveConfirm.files[0].name}"`
                    : `${driveConfirm.files.length} itens`}
                </strong>{' '}
                para a lixeira do Google Drive?
              </p>
            )}

            {(driveConfirm.kind === 'move-into-folder' ||
              driveConfirm.kind === 'transfer-to-main-drive') && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Confirmar{' '}
                {driveConfirm.kind === 'transfer-to-main-drive' &&
                driveConfirm.operation === 'copy'
                  ? 'cópia'
                  : 'movimentação'}{' '}
                de{' '}
                <strong>
                  {driveConfirm.files.length === 1
                    ? `"${driveConfirm.files[0].name}"`
                    : `${driveConfirm.files.length} itens`}
                </strong>{' '}
                para a pasta <strong>{driveConfirm.targetFolder.name}</strong> no
                Google Drive?
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={driveConfirmBusy}
                onClick={() => setDriveConfirm(null)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  driveConfirmBusy ||
                  ((driveConfirm.kind === 'create-folder' ||
                    driveConfirm.kind === 'rename') &&
                    !driveConfirmText.trim())
                }
                onClick={() => void handleConfirmDrivePaneAction()}
                className={`h-8 px-3.5 rounded-lg text-xs font-medium text-white inline-flex items-center gap-1.5 disabled:opacity-40 ${
                  driveConfirm.kind === 'trash'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {driveConfirmBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirmar</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
