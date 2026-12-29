import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  ArrowRightLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Columns2,
  Database,
  Download,
  FileCode2,
  FileText,
  FolderOpen,
  GitCompareArrows,
  History,
  Loader2,
  Minimize2,
  PenTool,
  RefreshCw,
  RotateCcw,
  Save,
  StickyNote,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  FileSystemWriteError,
  getLiveFileLastModified,
  readEntryAsArrayBuffer,
  readEntryFile,
  writeEntryToDisk,
} from '../../services/fileSystem';
import { startOpenFileExternalWatcher } from '../../services/osFileWatcher';
import {
  deleteFileSnapshot,
  loadFileSnapshots,
  saveFileSnapshot,
} from '../../services/storage';
import { tryLocalConvert } from '../../services/localConverter';
import {
  fetchServerCapabilities,
  getAvailableConversionsForExt,
  runServerConvertJob,
} from '../../services/serverApi';
import type {
  FileSnapshot,
  LocalEntry,
  MediaResumeRecord,
  PermissionMode,
  ServerCapabilities,
  StudyNote,
} from '../../types/files';
import {
  formatBytes,
  formatDate,
  isImageExtension,
  isAudioExtension,
  isVideoExtension,
} from '../../utils/fileHelpers';
import { viewerGroup } from '../../utils/editorTabs';
import { isLrcExtension } from '../../utils/lrc';
import { isSubtitleExtension } from '../../utils/subtitles';
import { computeSideBySideDiff } from '../../utils/textDiff';
import { FileTypeIcon } from '../FileTypeIcon';
import {
  KeepNotesSidePanel,
  type IncomingPdfQuote,
} from '../KeepNotesSidePanel';
import type {
  PersistentMusicControls,
  PersistentMusicState,
} from '../PersistentMediaPlayer';
import type { EditorHandle } from './types';
import {
  SecondaryEditorPane,
  type SecondaryEditorPaneHandle,
} from './SecondaryEditorPane';
import { humanizeFileReadError } from '../../utils/readErrors';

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

interface EditorModalProps {
  entry: LocalEntry;
  openTabs?: LocalEntry[];
  onCloseTabEntry?: (path: string) => void;
  onCloseOtherTabs?: (keepPath: string) => void;
  onCloseTabsToRight?: (tabPath: string) => void;
  onCloseAllTabs?: () => void;
  siblings?: LocalEntry[];
  initialShowHistory?: boolean;
  onNavigateEntry?: (entry: LocalEntry, opts?: { autoPlay?: boolean }) => void;
  /** Previous/next arrows: the file takes the current one's place in its tab. */
  onStepEntry?: (entry: LocalEntry) => void;
  workspaceKey: string;
  permissionMode: PermissionMode;
  onClose: () => void;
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
  onNativeExtractArchive?: (entry: LocalEntry) => Promise<void>;
  onNotify: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
    action?: { label: string; onClick: () => void };
  }) => void;
  autoPlayNextVideo?: boolean;
  onToggleAutoPlayNextVideo?: () => void;
  mediaAutoPlayOnLoad?: boolean;
  mediaInitialSeekTime?: number | null;
  onEnterVideoPip?: (payload: {
    entry: LocalEntry;
    currentTime: number;
    isPlaying: boolean;
    volume: number;
    muted: boolean;
    playbackRate: number;
    loopMedia: boolean;
    overrideStreamUrl?: string;
    overrideStreamSessionId?: string;
  }) => void;
  musicState?: PersistentMusicState;
  musicControls?: PersistentMusicControls;
  onMinimizeMusicEditor?: () => void;
  mediaResumeMap?: Record<string, MediaResumeRecord>;
  onSaveMediaResume?: (
    input: MediaResumeRecord | { path: string; remove: true }
  ) => void;
  onRequestMoveEntry?: (entry: LocalEntry) => void;
  onRequestDeleteEntry?: (entry: LocalEntry) => void;
  rootName?: string | null;
  studyNotes?: StudyNote[];
  savingStudyNoteIds?: Set<string>;
  onCreateStudyNote?: (note: StudyNote) => Promise<void>;
  onUpdateStudyNote?: (note: StudyNote, previousFileName?: string) => Promise<void>;
  onDeleteStudyNotePermanently?: (note: StudyNote) => Promise<void>;
  onConnectFolder?: () => void;
  browseFolderPaths?: string[];
  allAudioEntries?: LocalEntry[];
  allVideoEntries?: LocalEntry[];
  onBrowseAudioDirectory?: (dirPath: string) => Promise<LocalEntry[]>;
  onOpenMusicLibrary?: () => void;
  onOpenNowPlaying?: () => void;
  onMinimizeToExplorer?: () => void;
  secondaryEntry?: LocalEntry | null;
  initialOpenSplitPicker?: boolean;
  onChangeSecondaryEntry?: (entry: LocalEntry | null) => void;
  onSwapSplitEntries?: () => void;
  allWorkspaceFiles?: LocalEntry[];
  isGoogleDriveEntry?: boolean;
  onSaveToGoogleDrive?: (
    entry: LocalEntry,
    payload: Blob | Uint8Array | string
  ) => Promise<boolean>;
  onSendCopyToGoogleDrive?: (
    entry: LocalEntry,
    payload: Blob | Uint8Array | string
  ) => void;
}

const EDITABLE_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp']);

export function EditorModal({
  entry,
  openTabs,
  onCloseTabEntry,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onCloseAllTabs,
  siblings,
  initialShowHistory = false,
  onNavigateEntry,
  onStepEntry,
  workspaceKey,
  permissionMode,
  onClose,
  onSaved,
  onSaveCompanionFile,
  onExtractZipFiles,
  onNativeExtractArchive,
  onNotify,
  autoPlayNextVideo = false,
  onToggleAutoPlayNextVideo,
  mediaAutoPlayOnLoad = false,
  mediaInitialSeekTime = null,
  onEnterVideoPip,
  musicState,
  musicControls,
  onMinimizeMusicEditor,
  mediaResumeMap,
  onSaveMediaResume,
  onRequestMoveEntry,
  onRequestDeleteEntry,
  rootName = null,
  studyNotes = [],
  savingStudyNoteIds,
  onCreateStudyNote,
  onUpdateStudyNote,
  onDeleteStudyNotePermanently,
  onConnectFolder,
  browseFolderPaths = [],
  allAudioEntries = [],
  allVideoEntries = [],
  onBrowseAudioDirectory,
  onOpenMusicLibrary,
  onOpenNowPlaying,
  onMinimizeToExplorer,
  secondaryEntry = null,
  initialOpenSplitPicker = false,
  onChangeSecondaryEntry,
  onSwapSplitEntries,
  allWorkspaceFiles = [],
  isGoogleDriveEntry = false,
  onSaveToGoogleDrive,
  onSendCopyToGoogleDrive,
}: EditorModalProps) {
  const editorRef = useRef<EditorHandle>(null);
  const secondaryPaneRef = useRef<SecondaryEditorPaneHandle>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const lastKnownDiskModifiedRef = useRef<number>(entry.lastModified);
  const lastKnownDiskSizeRef = useRef<number>(entry.size);
  const isSavingRef = useRef<boolean>(false);
  const pendingNavEntryRef = useRef<LocalEntry | null>(null);
  const convertMenuRef = useRef<HTMLDivElement>(null);

  const [editorMountKey, setEditorMountKey] = useState(0);
  const [isDirty, setIsDirty] = useState(false);
  const [activePdfTool, setActivePdfTool] = useState<string>('select');

  useEffect(() => {
    setActivePdfTool('select');
  }, [entry.path]);
  const [isSaving, setIsSaving] = useState(false);
  isSavingRef.current = isSaving;
  const [externalOsAlert, setExternalOsAlert] = useState<
    | null
    | { type: 'modified'; lastModified: number; size: number }
    | { type: 'deleted' }
  >(null);
  const [saveProgress, setSaveProgress] = useState<{
    bytesWritten: number;
    totalBytes: number;
  } | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [writeErrorBanner, setWriteErrorBanner] = useState<string | null>(null);
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState(false);

  // Server converter state (streaming multipart + SSE progress)
  const [serverCaps, setServerCaps] = useState<ServerCapabilities | null>(null);
  const [showConvertMenu, setShowConvertMenu] = useState(false);
  const [convertingFormat, setConvertingFormat] = useState<string | null>(null);
  const [convertProgress, setConvertProgress] = useState(0);

  // External conflict protection + optional auto-save
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(false);
  const [externalConflict, setExternalConflict] = useState<{
    diskLastModified: number;
    pendingPayload: Blob | Uint8Array | string;
  } | null>(null);

  // Local version snapshots & inline comparison
  const [snapshots, setSnapshots] = useState<FileSnapshot[]>([]);
  const [showHistory, setShowHistory] = useState(initialShowHistory);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [comparingSnap, setComparingSnap] = useState<{
    snap: FileSnapshot;
    oldText: string | null;
    currentText: string | null;
    currentSize: number;
  } | null>(null);
  const [diffOnlyChanges, setDiffOnlyChanges] = useState(false);
  const [contentCtxMenu, setContentCtxMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [tabCtxMenu, setTabCtxMenu] = useState<{
    tab: LocalEntry;
    x: number;
    y: number;
  } | null>(null);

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

  // Side-by-side Google Keep study notes panel for PDFs
  const hasKeepIntegration = Boolean(
    onCreateStudyNote && onUpdateStudyNote && onDeleteStudyNotePermanently
  );
  const [showKeepNotes, setShowKeepNotes] = useState(false);
  const [keepPanelWidthPct, setKeepPanelWidthPct] = useState(40);
  const [isResizingKeep, setIsResizingKeep] = useState(false);
  const [incomingPdfQuote, setIncomingPdfQuote] =
    useState<IncomingPdfQuote | null>(null);
  const emptySavingIdsRef = useRef<Set<string>>(new Set());

  const linkedKeepNotesCount = useMemo(() => {
    if (entry.editorKind !== 'pdf') return 0;
    return studyNotes.filter(
      (n) => !n.trashed && !n.archived && n.linkedPaths.includes(entry.path)
    ).length;
  }, [entry.editorKind, entry.path, studyNotes]);

  useEffect(() => {
    if (!isResizingKeep) return;
    const onMove = (e: MouseEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rightPct = ((rect.right - e.clientX) / rect.width) * 100;
      setKeepPanelWidthPct(Math.max(26, Math.min(62, rightPct)));
    };
    const onUp = () => setIsResizingKeep(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isResizingKeep]);

  // Side-by-side dual-document editing state (e.g. Word + PDF simultaneously)
  const [splitPickerOpen, setSplitPickerOpen] = useState(
    Boolean(initialOpenSplitPicker && !secondaryEntry)
  );
  const [splitLeftWidthPct, setSplitLeftWidthPct] = useState(50);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const [activePane, setActivePane] = useState<'left' | 'right'>('left');
  const [secondaryIsDirty, setSecondaryIsDirty] = useState(false);

  const isSplitActive = Boolean(secondaryEntry) || splitPickerOpen;

  useEffect(() => {
    if (initialOpenSplitPicker && !secondaryEntry) {
      setSplitPickerOpen(true);
      setShowKeepNotes(false);
      setShowHistory(false);
      setActivePane('right');
    }
  }, [initialOpenSplitPicker, secondaryEntry]);

  useEffect(() => {
    if (secondaryEntry) {
      setShowKeepNotes(false);
      setShowHistory(false);
      setSplitPickerOpen(false);
    } else if (!splitPickerOpen) {
      setActivePane('left');
      setSecondaryIsDirty(false);
    }
  }, [secondaryEntry, splitPickerOpen]);

  useEffect(() => {
    if (!isResizingSplit) return;
    const onMove = (e: MouseEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const leftPct = ((e.clientX - rect.left) / rect.width) * 100;
      setSplitLeftWidthPct(Math.max(25, Math.min(75, leftPct)));
    };
    const onUp = () => setIsResizingSplit(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isResizingSplit]);

  const handleToggleSplitMode = useCallback(() => {
    if (isSplitActive) {
      if (secondaryEntry && secondaryIsDirty) {
        setActivePane('right');
        onNotify({
          type: 'warning',
          title: 'Alterações não salvas no painel direito',
          description:
            'Salve ou feche o painel direito pelo botão X dele para escolher se deseja salvar ou descartar.',
        });
        return;
      }
      setSplitPickerOpen(false);
      onChangeSecondaryEntry?.(null);
      setActivePane('left');
      return;
    }
    setShowKeepNotes(false);
    setShowHistory(false);
    setSplitPickerOpen(true);
    setActivePane('right');
  }, [isSplitActive, onChangeSecondaryEntry, onNotify, secondaryEntry, secondaryIsDirty]);

  const handleOpenInRightPane = useCallback(
    (target: LocalEntry) => {
      if (secondaryEntry && secondaryIsDirty && target.path !== secondaryEntry.path) {
        setActivePane('right');
        onNotify({
          type: 'warning',
          title: 'Alterações não salvas no painel direito',
          description: `Salve ou descarte as edições em "${secondaryEntry.name}" antes de trocar o documento da direita.`,
        });
        return;
      }
      setShowKeepNotes(false);
      setShowHistory(false);
      setSplitPickerOpen(false);
      onChangeSecondaryEntry?.(target);
      setActivePane('right');
    },
    [onChangeSecondaryEntry, onNotify, secondaryEntry, secondaryIsDirty]
  );

  const handleSendPdfSelectionToKeep = useCallback(
    (payload: { text: string; pageNumber: number }) => {
      setShowHistory(false);
      setSplitPickerOpen(false);
      if (!secondaryIsDirty) {
        onChangeSecondaryEntry?.(null);
      }
      setShowKeepNotes(true);
      setIncomingPdfQuote({
        id: Date.now(),
        text: payload.text,
        pageNumber: payload.pageNumber,
      });
    },
    [onChangeSecondaryEntry, secondaryIsDirty]
  );

  // Reset per-file transient UI states when switching entries via carousel
  useEffect(() => {
    setIsDirty(false);
    setEditorError(null);
    setWriteErrorBanner(null);
    setExternalConflict(null);
    setExternalOsAlert(null);
    setShowUnsavedConfirm(false);
    setShowConvertMenu(false);
    setComparingSnap(null);
    setContentCtxMenu(null);
    pendingNavEntryRef.current = null;
  }, [entry.path]);

  useEffect(() => {
    if (!contentCtxMenu) return;
    const dismiss = () => setContentCtxMenu(null);
    window.addEventListener('mousedown', dismiss);
    return () => window.removeEventListener('mousedown', dismiss);
  }, [contentCtxMenu]);

  // Query backend converter capabilities once
  useEffect(() => {
    let cancelled = false;
    void fetchServerCapabilities().then((data) => {
      if (!cancelled && data) setServerCaps(data);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Close convert dropdown on outside click
  useEffect(() => {
    if (!showConvertMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        convertMenuRef.current &&
        !convertMenuRef.current.contains(e.target as Node)
      ) {
        setShowConvertMenu(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [showConvertMenu]);

  // The arrows stay within the same kind of file; the players still get every
  // sibling (subtitles, lyrics, cue sheets).
  const steps = useMemo(() => viewerGroup(entry, siblings ?? []), [entry, siblings]);
  const currentSiblingIndex = useMemo(
    () => steps.findIndex((s) => s.path === entry.path),
    [steps, entry.path]
  );
  const hasCarousel = Boolean(
    steps.length > 1 && currentSiblingIndex >= 0 && onNavigateEntry
  );
  const isPicture = isImageExtension(entry.extension);

  const availableConversions = useMemo(
    () => getAvailableConversionsForExt(entry.extension, serverCaps),
    [entry.extension, serverCaps]
  );

  const isRasterImageEditable =
    entry.editorKind === 'media' &&
    EDITABLE_IMAGE_EXTS.has(entry.extension.toLowerCase());

  const isEditable =
    entry.editorKind === 'docx' ||
    entry.editorKind === 'spreadsheet' ||
    entry.editorKind === 'pdf' ||
    entry.editorKind === 'text' ||
    isRasterImageEditable;

  const canWriteDirect =
    isEditable &&
    ((permissionMode !== 'fallback' &&
      Boolean(entry.handle && entry.handle.kind === 'file')) ||
      Boolean(entry.externalFileWriter));

  // Capture live disk timestamp + size when opening or reloading, and watch for external OS edits
  useEffect(() => {
    let cancelled = false;
    lastKnownDiskModifiedRef.current = entry.lastModified;
    lastKnownDiskSizeRef.current = entry.size;
    setExternalOsAlert(null);

    void getLiveFileLastModified(entry).then((ts) => {
      if (!cancelled && ts !== null) {
        lastKnownDiskModifiedRef.current = ts;
      }
    });

    if (
      permissionMode === 'fallback' ||
      !entry.handle ||
      entry.handle.kind !== 'file'
    ) {
      return () => {
        cancelled = true;
      };
    }

    const fileHandle = entry.handle as FileSystemFileHandle;
    void fileHandle
      .getFile()
      .then((f) => {
        if (!cancelled) {
          lastKnownDiskModifiedRef.current = f.lastModified;
          lastKnownDiskSizeRef.current = f.size;
        }
      })
      .catch(() => {});

    const watcher = startOpenFileExternalWatcher({
      fileHandle,
      getLastKnownModified: () => lastKnownDiskModifiedRef.current,
      getLastKnownSize: () => lastKnownDiskSizeRef.current,
      isSaving: () => isSavingRef.current,
      onExternalModify: ({ lastModified, size }) => {
        if (!cancelled) {
          setExternalOsAlert({ type: 'modified', lastModified, size });
        }
      },
      onExternalDelete: () => {
        if (!cancelled) {
          setExternalOsAlert({ type: 'deleted' });
        }
      },
    });

    return () => {
      cancelled = true;
      watcher.stop();
    };
  }, [entry, editorMountKey, permissionMode]);

  const refreshSnapshots = useCallback(async () => {
    const list = await loadFileSnapshots(workspaceKey, entry.path);
    setSnapshots(list);
  }, [entry.path, workspaceKey]);

  useEffect(() => {
    void refreshSnapshots();
  }, [refreshSnapshots]);

  const handleDownloadCopy = useCallback(async () => {
    try {
      if (isEditable && editorRef.current) {
        const payload = await editorRef.current.getPayload();
        downloadBlobAsFile(payload, entry.name, entry.mimeType);
      } else {
        const file = await readEntryFile(entry);
        downloadBlobAsFile(file, entry.name, file.type);
      }
      onNotify({
        type: 'info',
        title: 'Cópia baixada com sucesso',
        description: `Arquivo "${entry.name}" exportado para sua pasta de downloads.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao exportar cópia',
        description: err instanceof Error ? err.message : 'Erro inesperado.',
      });
    }
  }, [entry, isEditable, onNotify]);

  const handleSendCurrentCopyToDrive = useCallback(async () => {
    if (!onSendCopyToGoogleDrive) return;
    try {
      const payload =
        isEditable && editorRef.current
          ? await editorRef.current.getPayload()
          : await readEntryFile(entry);
      onSendCopyToGoogleDrive(entry, payload);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao preparar arquivo para o Google Drive',
        description: err instanceof Error ? err.message : 'Erro inesperado.',
      });
    }
  }, [entry, isEditable, onNotify, onSendCopyToGoogleDrive]);

  const commitWriteToDisk = useCallback(
    async (payload: Blob | Uint8Array | string, silentToast = false) => {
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
        // Do not block saving if snapshot fails
      }

      try {
        const updatedMeta = await writeEntryToDisk(entry, payload, {
          onProgress: (bytesWritten, totalBytes) => {
            setSaveProgress({ bytesWritten, totalBytes });
          },
        });
        lastKnownDiskModifiedRef.current = updatedMeta.lastModified;
        lastKnownDiskSizeRef.current = updatedMeta.size;
        setExternalConflict(null);
        setExternalOsAlert(null);
        setIsDirty(false);
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 2000);
        onSaved(entry, updatedMeta);
        void refreshSnapshots();
        if (!silentToast) {
          const isLanRemote = entry.path.startsWith('lan://');
          onNotify({
            type: 'success',
            title: isLanRemote
              ? 'Salvo no HD da rede'
              : 'Salvo diretamente no HD local',
            description: isLanRemote
              ? `${entry.name} atualizado no outro computador (${formatBytes(updatedMeta.size)}).`
              : `${entry.name} atualizado (${formatBytes(updatedMeta.size)}) · Versão anterior salva no histórico.`,
          });
        }
      } catch (err) {
        const message =
          err instanceof FileSystemWriteError || err instanceof Error
            ? err.message
            : 'Erro de permissão ou bloqueio ao gravar no disco.';
        setWriteErrorBanner(message);
        onNotify({
          type: 'error',
          title: 'Não foi possível gravar no HD local',
          description: message,
          action: {
            label: 'Baixar cópia de segurança',
            onClick: () =>
              downloadBlobAsFile(payload, entry.name, entry.mimeType),
          },
        });
      } finally {
        setIsSaving(false);
        setSaveProgress(null);
      }
    },
    [entry, onNotify, onSaved, refreshSnapshots, workspaceKey]
  );

  const handleSaveToDisk = useCallback(
    async (opts?: { forceOverwrite?: boolean; silentToast?: boolean }) => {
      if (!isEditable || !editorRef.current || isSaving) return;
      setIsSaving(true);
      setWriteErrorBanner(null);

      let payload: Blob | Uint8Array | string;
      try {
        payload = await editorRef.current.getPayload();
      } catch (err) {
        setIsSaving(false);
        onNotify({
          type: 'error',
          title: 'Erro ao preparar o arquivo para gravação',
          description:
            err instanceof Error ? err.message : 'Falha de serialização.',
        });
        return;
      }

      if (isGoogleDriveEntry && onSaveToGoogleDrive) {
        try {
          const saved = await onSaveToGoogleDrive(entry, payload);
          if (saved) {
            setIsDirty(false);
            setJustSaved(true);
            setTimeout(() => setJustSaved(false), 2000);
          }
        } catch (err) {
          onNotify({
            type: 'error',
            title: 'Erro ao salvar no Google Drive',
            description:
              err instanceof Error ? err.message : 'Falha ao gravar na nuvem.',
          });
        } finally {
          setIsSaving(false);
        }
        return;
      }

      if (!canWriteDirect) {
        downloadBlobAsFile(payload, entry.name, entry.mimeType);
        setIsSaving(false);
        setIsDirty(false);
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 2000);
        onNotify({
          type: 'info',
          title: 'Cópia atualizada baixada',
          description:
            'No modo cópia, salvar baixa um arquivo novo com as alterações.',
        });
        return;
      }

      // Check for external modifications on disk before overwriting
      if (!opts?.forceOverwrite) {
        const liveDiskMod = await getLiveFileLastModified(entry);
        if (
          liveDiskMod !== null &&
          lastKnownDiskModifiedRef.current > 0 &&
          liveDiskMod > lastKnownDiskModifiedRef.current + 500
        ) {
          setIsSaving(false);
          setExternalConflict({
            diskLastModified: liveDiskMod,
            pendingPayload: payload,
          });
          return;
        }
      }

      await commitWriteToDisk(payload, Boolean(opts?.silentToast));
    },
    [
      canWriteDirect,
      commitWriteToDisk,
      entry,
      isEditable,
      isGoogleDriveEntry,
      isSaving,
      onNotify,
      onSaveToGoogleDrive,
    ]
  );

  // Optional debounced auto-save (4 seconds after last change — disabled for Google Drive so writes always require confirmation)
  useEffect(() => {
    if (
      isGoogleDriveEntry ||
      !autoSaveEnabled ||
      !canWriteDirect ||
      !isDirty ||
      isSaving ||
      externalConflict ||
      editorError
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void handleSaveToDisk({ silentToast: true });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [
    autoSaveEnabled,
    canWriteDirect,
    editorError,
    externalConflict,
    handleSaveToDisk,
    isDirty,
    isGoogleDriveEntry,
    isSaving,
  ]);

  const handleRestoreSnapshot = async (snap: FileSnapshot) => {
    if (!canWriteDirect) {
      downloadBlobAsFile(snap.data, snap.fileName, snap.mimeType);
      return;
    }
    setRestoringId(snap.id);
    try {
      const currentBytes = await readEntryAsArrayBuffer(entry);
      await saveFileSnapshot(
        workspaceKey,
        entry.path,
        entry.name,
        entry.mimeType,
        currentBytes
      );

      const updatedMeta = await writeEntryToDisk(
        entry,
        new Uint8Array(snap.data)
      );
      lastKnownDiskModifiedRef.current = updatedMeta.lastModified;
      onSaved(entry, updatedMeta);
      setIsDirty(false);
      setEditorMountKey((k) => k + 1);
      await refreshSnapshots();
      onNotify({
        type: 'success',
        title: 'Versão anterior restaurada no HD',
        description: `Conteúdo de ${formatDate(snap.savedAt)} gravado em "${entry.name}".`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao restaurar versão',
        description: err instanceof Error ? err.message : 'Erro de gravação.',
      });
    } finally {
      setRestoringId(null);
    }
  };

  const handleDeleteSnapshot = async (snapId: string) => {
    await deleteFileSnapshot(snapId);
    await refreshSnapshots();
  };

  const handleCompareSnapshot = async (snap: FileSnapshot) => {
    const ext = entry.extension.toLowerCase();
    const isTextLike =
      entry.editorKind === 'text' ||
      ext === 'csv' ||
      ext === 'md' ||
      ext === 'txt' ||
      ext === 'json' ||
      ext === 'html';
    const isDocxLike = ext === 'docx';
    setDiffOnlyChanges(false);
    try {
      const currentAb = await readEntryAsArrayBuffer(entry);
      if (isTextLike) {
        const decoder = new TextDecoder('utf-8');
        setComparingSnap({
          snap,
          oldText: decoder.decode(snap.data),
          currentText: decoder.decode(currentAb),
          currentSize: currentAb.byteLength,
        });
      } else if (isDocxLike) {
        const mammoth = await import('mammoth');
        const [oldRes, curRes] = await Promise.all([
          mammoth.extractRawText({ arrayBuffer: snap.data }),
          mammoth.extractRawText({ arrayBuffer: currentAb }),
        ]);
        setComparingSnap({
          snap,
          oldText: oldRes.value || '',
          currentText: curRes.value || '',
          currentSize: currentAb.byteLength,
        });
      } else {
        setComparingSnap({
          snap,
          oldText: null,
          currentText: null,
          currentSize: currentAb.byteLength,
        });
      }
    } catch {
      onNotify({
        type: 'error',
        title: 'Não foi possível ler a versão atual para comparação',
      });
    }
  };

  const handleServerConvert = useCallback(
    async (targetFormat: string) => {
      setShowConvertMenu(false);
      setConvertingFormat(targetFormat);
      setConvertProgress(8);
      try {
        let sourceBlob: Blob;
        if (isEditable && isDirty && editorRef.current) {
          const payload = await editorRef.current.getPayload();
          if (typeof payload === 'string') {
            sourceBlob = new Blob([payload], { type: entry.mimeType });
          } else if (payload instanceof Blob) {
            sourceBlob = payload;
          } else {
            sourceBlob = new Blob([payload.slice()], { type: entry.mimeType });
          }
        } else {
          sourceBlob = await readEntryFile(entry);
        }

        const localResult = await tryLocalConvert({
          file: sourceBlob,
          fileName: entry.name,
          targetFormat,
          onProgress: (p) => setConvertProgress(p),
        });

        const result =
          localResult ??
          (await runServerConvertJob({
            file: sourceBlob,
            fileName: entry.name,
            targetFormat,
            onProgress: (p) => setConvertProgress(p),
          }));

        if (onSaveCompanionFile) {
          await onSaveCompanionFile(result.fileName, result.blob, result.mimeType);
          onNotify({
            type: 'success',
            title: localResult ? 'Conversão offline concluída' : 'Conversão concluída',
            description: `Arquivo "${result.fileName}" salvo na pasta atual.`,
          });
        } else {
          downloadBlobAsFile(result.blob, result.fileName, result.mimeType);
          onNotify({
            type: 'info',
            title: localResult ? 'Conversão offline concluída' : 'Conversão concluída',
            description: `Arquivo "${result.fileName}" baixado no navegador.`,
          });
        }
      } catch (err) {
        onNotify({
          type: 'error',
          title: 'Falha ao converter arquivo',
          description: err instanceof Error ? err.message : 'Erro na conversão.',
        });
      } finally {
        setConvertingFormat(null);
        setConvertProgress(0);
      }
    },
    [entry, isDirty, isEditable, onNotify, onSaveCompanionFile]
  );

  const requestClose = useCallback(() => {
    pendingNavEntryRef.current = null;
    if (isDirty || secondaryIsDirty) {
      setShowUnsavedConfirm(true);
      return;
    }
    onClose();
  }, [isDirty, onClose, secondaryIsDirty]);

  const requestNavigateSibling = useCallback(
    (direction: -1 | 1) => {
      if (currentSiblingIndex < 0 || !onNavigateEntry) return;
      const nextIdx =
        (currentSiblingIndex + direction + steps.length) % steps.length;
      const target = steps[nextIdx];
      if (!target || target.path === entry.path) return;
      if (isDirty) {
        pendingNavEntryRef.current = target;
        setShowUnsavedConfirm(true);
        return;
      }
      (onStepEntry ?? onNavigateEntry)(target);
    },
    [currentSiblingIndex, entry.path, isDirty, onNavigateEntry, onStepEntry, steps]
  );

  const requestSwitchTab = useCallback(
    (target: LocalEntry) => {
      if (!onNavigateEntry || target.path === entry.path) return;
      if (isDirty) {
        pendingNavEntryRef.current = target;
        setShowUnsavedConfirm(true);
        return;
      }
      onNavigateEntry(target);
    },
    [entry.path, isDirty, onNavigateEntry]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isSplitActive && secondaryEntry && activePane === 'right') {
          void secondaryPaneRef.current?.save();
        } else if (isEditable) {
          void handleSaveToDisk();
        }
      } else if (e.altKey && e.key === 'ArrowLeft' && hasCarousel && !isSplitActive) {
        e.preventDefault();
        requestNavigateSibling(-1);
      } else if (e.altKey && e.key === 'ArrowRight' && hasCarousel && !isSplitActive) {
        e.preventDefault();
        requestNavigateSibling(1);
      } else if (
        // Plain arrows on a picture, like a photo viewer (not while typing or
        // adjusting a control).
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        isPicture && hasCarousel && !isSplitActive && !showUnsavedConfirm &&
        !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.defaultPrevented &&
        !(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="slider"]')
      ) {
        e.preventDefault();
        requestNavigateSibling(e.key === 'ArrowLeft' ? -1 : 1);
      } else if (e.key === 'Escape') {
        if (externalConflict) {
          setExternalConflict(null);
        } else if (showUnsavedConfirm) {
          pendingNavEntryRef.current = null;
          setShowUnsavedConfirm(false);
        } else if (showConvertMenu) {
          setShowConvertMenu(false);
        } else if (showHistory) {
          setShowHistory(false);
        } else {
          requestClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activePane,
    externalConflict,
    handleSaveToDisk,
    hasCarousel,
    isEditable,
    isPicture,
    isSplitActive,
    requestClose,
    requestNavigateSibling,
    secondaryEntry,
    showConvertMenu,
    showHistory,
    showUnsavedConfirm,
  ]);

  const renderIcon = () => {
    switch (entry.editorKind) {
      // Same type icons and colours as the explorer (audio, video and image differ).
      case 'docx':
      case 'spreadsheet':
      case 'pdf':
      case 'media':
        return <FileTypeIcon category={entry.category} extension={entry.extension} className="w-5 h-5" />;
      case 'zip':
        return (
          <Archive className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
        );
      case 'epub':
        return (
          <BookOpen className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
        );
      case 'font':
        return (
          <Type className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
        );
      case 'rich-read':
        return (
          <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
        );
      case 'sqlite':
        return (
          <Database className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
        );
      default:
        return (
          <FileCode2 className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
        );
    }
  };

  const isAudioEntry =
    entry.editorKind === 'media' && isAudioExtension(entry.extension);
  const activeHeaderEntry =
    isAudioEntry && musicState?.activeTrack ? musicState.activeTrack : entry;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-slate-950"
      role="dialog"
      aria-modal="true"
      aria-label={`Editor de ${activeHeaderEntry.name}`}
    >
      {/* Always-accessible Open File Tabs Bar (visible even with 1 open file) */}
      {openTabs && openTabs.length >= 1 && (
        <div className="flex items-center justify-between gap-2 px-3 pt-1.5 pb-1 ld-glass-strip border-b shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                if (onMinimizeToExplorer) {
                  onMinimizeToExplorer();
                } else {
                  requestClose();
                }
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg ld-btn-primary text-xs font-semibold shrink-0 mr-1"
              title="Voltar para o explorador de pastas mantendo todas as guias abertas no topo"
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span>Explorar pastas</span>
              <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-[11px] tabular-nums">
                {openTabs.length}
              </span>
            </button>

            {openTabs.map((tab) => {
              const isActive = tab.path === entry.path;
              const isRightPaneTab = secondaryEntry?.path === tab.path;
              const isTabAudio =
                tab.editorKind === 'media' && isAudioExtension(tab.extension);
              const displayTabName =
                isTabAudio && musicState?.activeTrack
                  ? musicState.activeTrack.name
                  : tab.name;
              return (
                <div
                  key={tab.path}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setTabCtxMenu({ tab, x: e.clientX, y: e.clientY });
                  }}
                  className={`group inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-lg border text-xs font-medium transition-all shrink-0 max-w-[260px] ${
                    isActive
                      ? 'ld-tab-active font-semibold'
                      : isRightPaneTab
                        ? 'bg-white/85 dark:bg-slate-800/80 border-slate-400/60 dark:border-slate-500/60 text-slate-800 dark:text-slate-100 shadow-xs'
                        : 'bg-white/50 dark:bg-white/[0.04] border-slate-200/75 dark:border-white/[0.07] text-slate-700 dark:text-slate-300 hover:bg-white/85 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => requestSwitchTab(tab)}
                    className="flex items-center gap-1.5 truncate text-left flex-1 min-w-0"
                    title={`${displayTabName} (${tab.path})`}
                  >
                    <FileTypeIcon
                      category={tab.category}
                      extension={tab.extension}
                      className="w-3.5 h-3.5 shrink-0"
                    />
                    <span className="truncate">{displayTabName}</span>
                    {isRightPaneTab && !isActive && (
                      <Columns2
                        className="w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0"
                        aria-label="Aberto no painel direito"
                      />
                    )}
                    {((isActive && isDirty) || (isRightPaneTab && secondaryIsDirty)) && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                        title="Alterações não salvas"
                      />
                    )}
                  </button>
                  {onChangeSecondaryEntry && !isRightPaneTab && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenInRightPane(tab);
                      }}
                      className="p-0.5 rounded opacity-60 group-hover:opacity-100 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-slate-400 hover:text-blue-600 dark:hover:text-blue-300 transition-colors shrink-0"
                      title="Abrir este arquivo lado a lado no painel direito"
                      aria-label={`Abrir ${tab.name} lado a lado`}
                    >
                      <Columns2 className="w-3 h-3" />
                    </button>
                  )}
                  {onCloseTabEntry && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if ((isActive && isDirty) || (isRightPaneTab && secondaryIsDirty)) {
                          requestClose();
                          return;
                        }
                        if (isRightPaneTab) {
                          onChangeSecondaryEntry?.(null);
                        }
                        onCloseTabEntry(tab.path);
                      }}
                      className="p-0.5 rounded hover:bg-slate-300/70 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors shrink-0"
                      title="Fechar esta guia"
                      aria-label={`Fechar guia ${tab.name}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onMinimizeToExplorer && (
              <button
                type="button"
                onClick={onMinimizeToExplorer}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 transition-colors"
                title="Minimizar janela do arquivo e manter a barra de guias aberta no explorador"
              >
                <Minimize2 className="w-3 h-3" />
                <span>Minimizar guia</span>
              </button>
            )}
            {onCloseAllTabs && openTabs.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  if (isDirty) {
                    requestClose();
                    return;
                  }
                  onCloseAllTabs();
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                title="Fechar todas as guias abertas"
              >
                <X className="w-3 h-3" />
                <span className="hidden md:inline">Fechar todas</span>
              </button>
            )}
          </div>
        </div>
      )}

      {tabCtxMenu && openTabs && (() => {
        const targetTab = tabCtxMenu.tab;
        const targetIdx = openTabs.findIndex((t) => t.path === targetTab.path);
        const activeIdx = openTabs.findIndex((t) => t.path === entry.path);
        const hasRight = targetIdx >= 0 && targetIdx < openTabs.length - 1;
        return (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              left: Math.min(tabCtxMenu.x, Math.max(12, window.innerWidth - 224)),
              top: Math.min(tabCtxMenu.y, Math.max(12, window.innerHeight - 190)),
            }}
            className="fixed z-[70] w-52 rounded-xl border ld-glass-popover ld-animate-pop py-1 text-xs"
            role="menu"
          >
            <div className="px-3 py-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500 truncate border-b border-slate-100 dark:border-slate-800 mb-0.5">
              {targetTab.name}
            </div>
            {onChangeSecondaryEntry && (
              <button
                type="button"
                onClick={() => {
                  setTabCtxMenu(null);
                  handleOpenInRightPane(targetTab);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 font-medium"
              >
                <Columns2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Abrir lado a lado (direita)</span>
              </button>
            )}
            {onCloseTabEntry && (
              <button
                type="button"
                onClick={() => {
                  setTabCtxMenu(null);
                  if (targetTab.path === entry.path && isDirty) {
                    requestClose();
                    return;
                  }
                  onCloseTabEntry(targetTab.path);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-3.5 h-3.5 text-slate-400" />
                <span>Fechar esta guia</span>
              </button>
            )}
            {onCloseOtherTabs && (
              <button
                type="button"
                disabled={openTabs.length <= 1}
                onClick={() => {
                  setTabCtxMenu(null);
                  if (targetTab.path !== entry.path && isDirty) {
                    onNotify({
                      type: 'warning',
                      title: 'Alterações não salvas',
                      description: 'Salve ou descarte as alterações na guia atual antes de fechá-la.',
                    });
                    return;
                  }
                  onCloseOtherTabs(targetTab.path);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <X className="w-3.5 h-3.5 text-slate-400" />
                <span>Fechar outras guias</span>
              </button>
            )}
            {onCloseTabsToRight && (
              <button
                type="button"
                disabled={!hasRight}
                onClick={() => {
                  setTabCtxMenu(null);
                  if (activeIdx > targetIdx && isDirty) {
                    onNotify({
                      type: 'warning',
                      title: 'Alterações não salvas',
                      description: 'Salve ou descarte as alterações na guia atual antes de fechá-la.',
                    });
                    return;
                  }
                  onCloseTabsToRight(targetTab.path);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span>Fechar guias à direita</span>
              </button>
            )}
            {onCloseAllTabs && (
              <>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <button
                  type="button"
                  onClick={() => {
                    setTabCtxMenu(null);
                    if (isDirty) {
                      requestClose();
                      return;
                    }
                    onCloseAllTabs();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Fechar todas as guias</span>
                </button>
              </>
            )}
          </div>
        );
      })()}

      {/* Top editor header */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 sm:px-6 min-h-14 py-1.5 border-b ld-glass-topbar shrink-0">
        <div className="flex items-center gap-3 min-w-0 flex-1 basis-56">
          {renderIcon()}
          <div className="min-w-0 overflow-hidden">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeHeaderEntry.name}
              </h2>
              {isDirty && (
                <span className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
                  · Alterações não salvas
                </span>
              )}
            </div>
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap overflow-hidden">
              <span className="truncate min-w-0 max-w-[340px]">
                {activeHeaderEntry.path}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(activeHeaderEntry.size)}</span>
              {activeHeaderEntry.lastModified > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatDate(activeHeaderEntry.lastModified)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 max-w-full">
          {hasCarousel && (
            <div className="hidden sm:inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-0.5">
              <button
                type="button"
                onClick={() => requestNavigateSibling(-1)}
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 transition-colors"
                title="Arquivo anterior (Alt+seta esquerda)"
                aria-label="Arquivo anterior"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {currentSiblingIndex + 1}/{steps.length}
              </span>
              <button
                type="button"
                onClick={() => requestNavigateSibling(1)}
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 transition-colors"
                title="Próximo arquivo (Alt+seta direita)"
                aria-label="Próximo arquivo"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {availableConversions.length > 0 && (
            <div ref={convertMenuRef} className="relative">
              <button
                type="button"
                disabled={convertingFormat !== null}
                onClick={() => setShowConvertMenu((s) => !s)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  showConvertMenu
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
                title="Converter formato no servidor local"
              >
                {convertingFormat ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                )}
                <span className="hidden md:inline tabular-nums">
                  {convertingFormat
                    ? `Convertendo .${convertingFormat} (${convertProgress}%)`
                    : 'Converter'}
                </span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>
              {showConvertMenu && (
                <div className="absolute right-0 mt-1.5 w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1.5 z-50">
                  <div className="px-3 py-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    Converter no servidor para
                  </div>
                  {availableConversions.map((conv) => (
                    <button
                      key={conv.ext}
                      type="button"
                      onClick={() => void handleServerConvert(conv.ext)}
                      className="w-full text-left px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between"
                    >
                      <span>{conv.label}</span>
                      <span className="font-mono text-[11px] uppercase text-slate-400">
                        .{conv.ext}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {canWriteDirect && (
            <label
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer select-none hover:bg-slate-50 dark:hover:bg-slate-800"
              title="Salva automaticamente no HD após 4 segundos sem digitar"
            >
              <input
                type="checkbox"
                checked={autoSaveEnabled}
                onChange={(e) => setAutoSaveEnabled(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-blue-600"
              />
              <span>Auto-salvar</span>
            </label>
          )}

          {entry.editorKind === 'pdf' && (
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-0.5 shrink-0"
              role="group"
              aria-label="Anotar PDF"
            >
              <button
                type="button"
                onClick={() =>
                  editorRef.current?.setPdfTool?.(
                    activePdfTool === 'text' ? 'select' : 'text'
                  )
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activePdfTool === 'text'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
                }`}
                title="Adicionar texto diretamente sobre o PDF (salvo com pdf-lib)"
              >
                <Type className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Texto PDF</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  editorRef.current?.setPdfTool?.(
                    activePdfTool === 'draw' ? 'select' : 'draw'
                  )
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activePdfTool === 'draw'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
                }`}
                title="Desenhar à mão livre sobre o PDF (salvo com pdf-lib)"
              >
                <PenTool className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Desenhar</span>
              </button>
            </div>
          )}

          {entry.editorKind === 'pdf' && hasKeepIntegration && (
            <button
              type="button"
              onClick={() => {
                setShowKeepNotes((prev) => {
                  const next = !prev;
                  if (next) setShowHistory(false);
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showKeepNotes
                  ? 'border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-amber-50/70 dark:hover:bg-amber-950/30 hover:border-amber-300 dark:hover:border-amber-700'
              }`}
              title="Abrir painel de anotações estilo Google Keep ao lado do PDF"
            >
              <StickyNote className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden sm:inline">Notas Keep</span>
              {linkedKeepNotesCount > 0 && (
                <span className="tabular-nums text-[11px] opacity-85">
                  ({linkedKeepNotesCount})
                </span>
              )}
            </button>
          )}

          {onChangeSecondaryEntry && (
            <button
              type="button"
              onClick={handleToggleSplitMode}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                isSplitActive
                  ? 'border-blue-400 dark:border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
              title={
                isSplitActive
                  ? 'Fechar visualização lado a lado'
                  : 'Abrir um segundo documento lado a lado (ex: Word + PDF ao mesmo tempo)'
              }
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Lado a lado</span>
            </button>
          )}

          {isEditable && (
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showHistory
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
              title="Histórico local de versões (snapshots salvos antes de cada gravação)"
            >
              <History className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Histórico</span>
              {snapshots.length > 0 && (
                <span className="tabular-nums text-[11px] opacity-80">
                  ({snapshots.length})
                </span>
              )}
            </button>
          )}

          {/* In copy mode the primary button already downloads the edited file, so this one would duplicate it. */}
          {(!isEditable || canWriteDirect || isGoogleDriveEntry) && (
            <button
              type="button"
              onClick={handleDownloadCopy}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              title="Baixar uma cópia para a pasta de downloads"
              aria-label="Baixar cópia"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Baixar cópia</span>
            </button>
          )}

          {!isGoogleDriveEntry && onSendCopyToGoogleDrive && (
            <button
              type="button"
              onClick={() => void handleSendCurrentCopyToDrive()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:text-blue-700 dark:hover:text-blue-300 hover:border-blue-200 dark:hover:border-blue-800 transition-colors whitespace-nowrap shrink-0"
              title="Enviar cópia deste arquivo para o Google Drive (opcional)"
              aria-label="Enviar ao Google Drive"
            >
              <Cloud className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden xl:inline">Enviar ao Drive</span>
            </button>
          )}

          {isEditable && (
            <button
              type="button"
              onClick={() => void handleSaveToDisk()}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg ld-btn-primary disabled:opacity-60 whitespace-nowrap shrink-0"
              title={
                isGoogleDriveEntry && onSaveToGoogleDrive
                  ? 'Salvar alterações no Google Drive (pede confirmação · Ctrl+S)'
                  : canWriteDirect
                    ? 'Salvar alterações no arquivo (Ctrl+S)'
                    : 'Modo cópia: baixa o arquivo com as alterações (Ctrl+S)'
              }
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : justSaved ? (
                <Check className="w-3.5 h-3.5" />
              ) : isGoogleDriveEntry ? (
                <Cloud className="w-3.5 h-3.5" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span className="tabular-nums">
                {isSaving
                  ? saveProgress && saveProgress.totalBytes > 0
                    ? `Salvando ${Math.min(100, Math.round((saveProgress.bytesWritten / saveProgress.totalBytes) * 100))}%`
                    : 'Salvando...'
                  : justSaved
                    ? 'Salvo'
                    : isGoogleDriveEntry && onSaveToGoogleDrive
                      ? 'Salvar no Drive'
                      : canWriteDirect
                        ? 'Salvar'
                        : 'Baixar com alterações'}
              </span>
            </button>
          )}

          {permissionMode === 'granted' &&
            !isGoogleDriveEntry &&
            onRequestDeleteEntry && (
            <button
              type="button"
              onClick={() => onRequestDeleteEntry(entry)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap shrink-0"
              title="Excluir arquivo atual do HD"
              aria-label="Excluir arquivo atual"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Excluir</span>
            </button>
          )}

          <button
            type="button"
            onClick={requestClose}
            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            title="Fechar (Esc)"
            aria-label="Fechar editor"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Real-time disk write progress bar */}
      {isSaving && saveProgress && saveProgress.totalBytes > 0 && (
        <div
          role="progressbar"
          aria-valuenow={Math.min(
            100,
            Math.round((saveProgress.bytesWritten / saveProgress.totalBytes) * 100)
          )}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0"
        >
          <div
            className="h-full bg-blue-600 dark:bg-blue-500 transition-[width] duration-150"
            style={{
              width: `${Math.max(
                4,
                Math.min(
                  100,
                  Math.round(
                    (saveProgress.bytesWritten / saveProgress.totalBytes) * 100
                  )
                )
              )}%`,
            }}
          />
        </div>
      )}

      {/* Write error recovery banner */}
      {writeErrorBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-2.5 bg-red-50 dark:bg-red-950/50 border-b border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200 shrink-0">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{writeErrorBanner}</span>
          </div>
          <button
            type="button"
            onClick={handleDownloadCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-medium whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Baixar cópia de segurança
          </button>
        </div>
      )}

      {/* Live OS external modification / deletion banner */}
      {externalOsAlert && (
        <div
          className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 ${
            externalOsAlert.type === 'deleted'
              ? 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-900/70 text-red-800 dark:text-red-200'
              : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900/70 text-amber-900 dark:text-amber-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate">
              {externalOsAlert.type === 'deleted' ? (
                <>
                  <strong>Arquivo removido ou movido externamente</strong> no sistema operacional.
                </>
              ) : (
                <>
                  <strong>Alterado externamente no sistema operacional</strong> (
                  {formatDate(externalOsAlert.lastModified)} · {formatBytes(externalOsAlert.size)})
                  {isDirty
                    ? ' — você possui edições não salvas neste editor.'
                    : ' — recarregue para ver a versão mais recente do disco.'}
                </>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {externalOsAlert.type === 'modified' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    lastKnownDiskModifiedRef.current = externalOsAlert.lastModified;
                    lastKnownDiskSizeRef.current = externalOsAlert.size;
                    onSaved(entry, {
                      lastModified: externalOsAlert.lastModified,
                      size: externalOsAlert.size,
                    });
                    setIsDirty(false);
                    setExternalOsAlert(null);
                    setEditorMountKey((k) => k + 1);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {isDirty ? 'Recarregar (descartar edições)' : 'Recarregar do HD'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    lastKnownDiskModifiedRef.current = externalOsAlert.lastModified;
                    lastKnownDiskSizeRef.current = externalOsAlert.size;
                    setExternalOsAlert(null);
                  }}
                  className="px-2 py-1 rounded-md border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-100 hover:bg-amber-100 dark:hover:bg-amber-900/60 font-medium transition-colors"
                >
                  Ignorar
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleDownloadCopy}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white font-semibold transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar cópia
                </button>
                <button
                  type="button"
                  onClick={() => setExternalOsAlert(null)}
                  className="px-2 py-1 rounded-md border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/50 font-medium transition-colors"
                >
                  Dispensar
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Editor content area + optional Split Document / Keep Notes / Version History drawer */}
      <div
        ref={splitContainerRef}
        className={`flex-1 flex min-h-0 overflow-hidden ${
          isSplitActive ? 'flex-col md:flex-row' : 'flex-row'
        }`}
      >
        <div
          data-editor-pane="left"
          data-pane-active={!isSplitActive || activePane === 'left' ? 'true' : 'false'}
          onPointerDownCapture={() => setActivePane('left')}
          onFocusCapture={() => setActivePane('left')}
          onContextMenu={(e) => {
            if (e.shiftKey) return;
            e.preventDefault();
            setContentCtxMenu({ x: e.clientX, y: e.clientY });
          }}
          style={
            isSplitActive
              ? { flexGrow: splitLeftWidthPct, flexShrink: 1, flexBasis: 0 }
              : undefined
          }
          className={`${
            isSplitActive ? 'flex flex-col' : 'flex-1'
          } relative min-w-0 min-h-0 overflow-hidden`}
        >
          {isPicture && hasCarousel && !isSplitActive &&
            ([-1, 1] as const).map((direction) => (
              <button
                key={direction}
                type="button"
                onClick={() => requestNavigateSibling(direction)}
                aria-label={direction < 0 ? 'Imagem anterior' : 'Próxima imagem'}
                title={direction < 0 ? 'Imagem anterior (seta esquerda)' : 'Próxima imagem (seta direita)'}
                className={`absolute top-1/2 -translate-y-1/2 z-20 p-2 rounded-full bg-black/45 hover:bg-black/70 text-white shadow-lg transition-colors ${
                  direction < 0 ? 'left-2' : 'right-2'
                }`}
              >
                {direction < 0 ? <ChevronLeft className="w-5 h-5" /> : <ChevronRight className="w-5 h-5" />}
              </button>
            ))}
          {isSplitActive && (
            <div
              className={`flex items-center justify-between gap-2 px-3 h-10 border-b shrink-0 transition-colors ${
                activePane === 'left'
                  ? 'bg-blue-50/50 dark:bg-blue-950/25 border-blue-200/80 dark:border-blue-900/60'
                  : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <FileTypeIcon
                  category={entry.category}
                  extension={entry.extension}
                  className="w-3.5 h-3.5 shrink-0"
                />
                <span
                  className={`text-xs font-semibold truncate ${
                    activePane === 'left'
                      ? 'text-blue-700 dark:text-blue-300'
                      : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {entry.name}
                </span>
                {isDirty && (
                  <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">
                    · Não salvo
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activePane === 'left' && (
                  <span className="hidden xl:inline text-[11px] font-medium text-blue-600/80 dark:text-blue-400/80 whitespace-nowrap">
                    Painel ativo
                  </span>
                )}
                <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                  Esquerda
                </span>
              </div>
            </div>
          )}
          <div className={isSplitActive ? 'flex-1 min-w-0 min-h-0 overflow-hidden' : 'h-full w-full overflow-hidden'}>
          {editorError ? (
            <div className="flex flex-col items-center justify-center h-full p-8 text-center">
              <AlertTriangle className="w-10 h-10 text-red-500 mb-3" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Não foi possível abrir este arquivo
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mt-1">
                {humanizeFileReadError(editorError)}
              </p>
              <button
                type="button"
                onClick={handleDownloadCopy}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <Download className="w-4 h-4" />
                Baixar arquivo original
              </button>
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                  <span className="text-xs font-medium">
                    Carregando editor de {entry.name}...
                  </span>
                </div>
              }
            >
              {entry.editorKind === 'docx' ? (
                <DocxEditor
                  key={`docx-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                  onSaveCompanionFile={onSaveCompanionFile}
                />
              ) : entry.editorKind === 'spreadsheet' ? (
                <SheetEditor
                  key={`sheet-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                  onSaveCompanionFile={onSaveCompanionFile}
                />
              ) : entry.editorKind === 'pdf' ? (
                <PdfEditor
                  key={`pdf-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                  onSaveCompanionFile={onSaveCompanionFile}
                  onActivePdfToolChange={setActivePdfTool}
                  onSendSelectionToKeep={
                    hasKeepIntegration ? handleSendPdfSelectionToKeep : undefined
                  }
                />
              ) : entry.editorKind === 'text' ? (
                <TextCodeEditor
                  key={`text-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                />
              ) : entry.editorKind === 'media' ? (
                <MediaViewer
                  key={`media-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  workspaceKey={workspaceKey}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                  onSaveCompanionFile={onSaveCompanionFile}
                  videoQueue={(siblings ?? []).filter(
                    (s) => s.kind === 'file' && isVideoExtension(s.extension)
                  )}
                  subtitleSiblings={(siblings ?? []).filter(
                    (s) => s.kind === 'file' && isSubtitleExtension(s.extension)
                  )}
                  mediaResumeRecord={mediaResumeMap?.[entry.path] ?? null}
                  mediaResumeMap={mediaResumeMap}
                  onSaveMediaResume={onSaveMediaResume}
                  autoPlayNextVideo={autoPlayNextVideo}
                  onToggleAutoPlayNextVideo={onToggleAutoPlayNextVideo}
                  autoPlayOnLoad={mediaAutoPlayOnLoad}
                  initialSeekTime={mediaInitialSeekTime}
                  onNavigateMediaEntry={(next, opts) => {
                    if (isDirty) {
                      pendingNavEntryRef.current = next;
                      setShowUnsavedConfirm(true);
                      return;
                    }
                    onNavigateEntry?.(next, opts);
                  }}
                  onEnterVideoPip={onEnterVideoPip}
                  musicState={musicState}
                  musicControls={musicControls}
                  onMinimizeMusicEditor={onMinimizeMusicEditor ?? onClose}
                  canMutate={permissionMode === 'granted'}
                  lrcSiblings={(siblings ?? []).filter(
                    (s) => s.kind === 'file' && isLrcExtension(s.extension)
                  )}
                  onRequestMoveEntry={onRequestMoveEntry}
                  onRequestDeleteEntry={onRequestDeleteEntry}
                  onEntryModified={onSaved}
                  rootName={rootName}
                  browseFolderPaths={browseFolderPaths}
                  allAudioEntries={allAudioEntries}
                  allVideoEntries={allVideoEntries}
                  onBrowseAudioDirectory={onBrowseAudioDirectory}
                  cueSiblings={(siblings ?? []).filter(
                    (s) => s.kind === 'file' && s.extension.toLowerCase() === 'cue'
                  )}
                  onOpenMusicLibrary={onOpenMusicLibrary}
                  onOpenNowPlaying={onOpenNowPlaying}
                />
              ) : entry.editorKind === 'zip' ? (
                <ZipViewer
                  key={`zip-${entry.path}-${editorMountKey}`}
                  entry={entry}
                  canExtractToDisk={permissionMode === 'granted'}
                  onError={setEditorError}
                  onExtractFiles={onExtractZipFiles}
                  onNativeExtractArchive={
                    onNativeExtractArchive
                      ? () => onNativeExtractArchive(entry)
                      : undefined
                  }
                  onSaveArchiveBlob={
                    permissionMode === 'granted'
                      ? async (blob) => {
                          await commitWriteToDisk(blob, false);
                        }
                      : undefined
                  }
                />
              ) : entry.editorKind === 'epub' ? (
                <EpubViewer
                  key={`epub-${entry.path}-${editorMountKey}`}
                  entry={entry}
                  workspaceKey={workspaceKey}
                  onError={setEditorError}
                />
              ) : entry.editorKind === 'font' ? (
                <FontViewer
                  key={`font-${entry.path}-${editorMountKey}`}
                  entry={entry}
                  onError={setEditorError}
                />
              ) : entry.editorKind === 'rich-read' ? (
                <RichDocViewer
                  key={`rich-read-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                />
              ) : entry.editorKind === 'sqlite' ? (
                <SqliteViewer
                  key={`sqlite-${entry.path}-${editorMountKey}`}
                  ref={editorRef}
                  entry={entry}
                  onDirtyChange={setIsDirty}
                  onError={setEditorError}
                />
              ) : (
                <div className="flex flex-col items-center justify-center h-full p-8 text-center">
                  <FileCode2 className="w-10 h-10 text-slate-400 mb-3" />
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Visualização direta indisponível para .{entry.extension || 'bin'}
                  </h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mt-1">
                    Este formato binário não possui editor integrado. Você pode
                    baixar uma cópia ou abri-lo no programa padrão do seu sistema
                    operacional.
                  </p>
                  <button
                    type="button"
                    onClick={handleDownloadCopy}
                    className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    <Download className="w-4 h-4" />
                    Baixar cópia
                  </button>
                </div>
              )}
            </Suspense>
          )}
          </div>
        </div>

        {/* Side-by-Side Secondary Document Pane (Word + PDF, Sheet + Doc, etc.) */}
        {isSplitActive && onChangeSecondaryEntry && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Redimensionar documentos lado a lado"
              onMouseDown={() => setIsResizingSplit(true)}
              onDoubleClick={() => setSplitLeftWidthPct(50)}
              className={`shrink-0 cursor-row-resize md:cursor-col-resize h-2 w-full md:h-auto md:w-2 transition-all duration-150 flex items-center justify-center group ${
                isResizingSplit
                  ? 'bg-blue-500/75 dark:bg-blue-500/70'
                  : 'bg-slate-200/70 dark:bg-slate-800/80 hover:bg-blue-500/25 dark:hover:bg-blue-500/30'
              }`}
              title="Arraste para redimensionar os dois documentos (duplo clique para 50/50)"
            >
              <div
                className={`w-10 h-1 md:w-1 md:h-10 rounded-full transition-all duration-150 ${
                  isResizingSplit
                    ? 'bg-white scale-110'
                    : 'bg-slate-400/75 dark:bg-slate-500/80 group-hover:bg-blue-500 dark:group-hover:bg-blue-400 group-hover:scale-y-110'
                }`}
              />
            </div>
            <div
              style={{
                flexGrow: 100 - splitLeftWidthPct,
                flexShrink: 1,
                flexBasis: 0,
              }}
              className="min-w-0 min-h-0 overflow-hidden flex"
            >
              <SecondaryEditorPane
                ref={secondaryPaneRef}
                entry={secondaryEntry}
                primaryEntry={entry}
                openTabs={openTabs ?? []}
                siblings={siblings ?? []}
                allWorkspaceFiles={allWorkspaceFiles}
                workspaceKey={workspaceKey}
                permissionMode={permissionMode}
                isActivePane={activePane === 'right'}
                onActivatePane={() => setActivePane('right')}
                onSelectEntry={(nextSecondary) => {
                  setSplitPickerOpen(false);
                  onChangeSecondaryEntry(nextSecondary);
                  setActivePane('right');
                }}
                onSwapPanes={() => {
                  if (!secondaryEntry) return;
                  if (isDirty) {
                    onNotify({
                      type: 'warning',
                      title: 'Salve o painel esquerdo antes de trocar os lados',
                      description: `Salve as edições em "${entry.name}" antes de inverter esquerda e direita.`,
                    });
                    return;
                  }
                  onSwapSplitEntries?.();
                }}
                onPromoteToFullScreen={(promoted) => {
                  if (isDirty) {
                    pendingNavEntryRef.current = promoted;
                    setShowUnsavedConfirm(true);
                    return;
                  }
                  setSplitPickerOpen(false);
                  onChangeSecondaryEntry(null);
                  onNavigateEntry?.(promoted);
                }}
                onClosePane={() => {
                  setSplitPickerOpen(false);
                  onChangeSecondaryEntry(null);
                  setActivePane('left');
                }}
                onSaved={onSaved}
                onSaveCompanionFile={onSaveCompanionFile}
                onExtractZipFiles={onExtractZipFiles}
                onDirtyChange={setSecondaryIsDirty}
                onNotify={onNotify}
              />
            </div>
          </>
        )}

        {/* Resizable Google Keep Study Notes Side Panel (PDF split-screen) */}
        {entry.editorKind === 'pdf' &&
          showKeepNotes &&
          onCreateStudyNote &&
          onUpdateStudyNote &&
          onDeleteStudyNotePermanently && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Redimensionar painel de notas Keep"
                onMouseDown={() => setIsResizingKeep(true)}
                className={`w-1.5 shrink-0 cursor-col-resize transition-colors flex items-center justify-center group ${
                  isResizingKeep
                    ? 'bg-amber-500/80'
                    : 'bg-slate-200/80 dark:bg-slate-800 hover:bg-amber-400/70 dark:hover:bg-amber-500/60'
                }`}
                title="Arraste para redimensionar PDF e notas Keep"
              >
                <div className="w-0.5 h-8 rounded-full bg-slate-400/70 group-hover:bg-white transition-colors" />
              </div>
              <div
                style={{ flexBasis: `${keepPanelWidthPct}%` }}
                className="shrink-0 min-w-[290px] max-w-[66%] h-full overflow-hidden"
              >
                <KeepNotesSidePanel
                  activePdfEntry={entry}
                  rootName={rootName}
                  permissionMode={permissionMode}
                  notes={studyNotes}
                  savingNoteIds={savingStudyNoteIds ?? emptySavingIdsRef.current}
                  incomingQuote={incomingPdfQuote}
                  onClearIncomingQuote={() => setIncomingPdfQuote(null)}
                  onCreateNote={onCreateStudyNote}
                  onUpdateNote={onUpdateStudyNote}
                  onDeleteNotePermanently={onDeleteStudyNotePermanently}
                  onConnectFolder={onConnectFolder}
                  onClose={() => setShowKeepNotes(false)}
                />
              </div>
            </>
          )}

        {/* Version History (Snapshots) Drawer */}
        {showHistory && (
          <aside className="w-80 border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-col shrink-0">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Histórico local
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Snapshots salvos automaticamente antes de sobrescrever no HD
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHistory(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Fechar histórico"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {snapshots.length === 0 ? (
                <div className="py-12 text-center px-4">
                  <History className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nenhuma versão anterior ainda
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Ao salvar alterações neste arquivo, a versão anterior será
                    guardada aqui automaticamente.
                  </p>
                </div>
              ) : (
                snapshots.map((snap, idx) => (
                  <div
                    key={snap.id}
                    className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatDate(snap.savedAt)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          Versão #{snapshots.length - idx} ·{' '}
                          {formatBytes(snap.size)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSnapshot(snap.id)}
                        className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        title="Remover snapshot"
                        aria-label="Remover snapshot"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={restoringId === snap.id}
                        onClick={() => void handleRestoreSnapshot(snap)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
                      >
                        {restoringId === snap.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3 h-3" />
                        )}
                        <span>
                          {canWriteDirect ? 'Restaurar no HD' : 'Baixar'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCompareSnapshot(snap)}
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Comparar esta versão com o arquivo atual"
                        aria-label="Comparar versão"
                      >
                        <GitCompareArrows className="w-3.5 h-3.5" />
                      </button>
                      {canWriteDirect && (
                        <button
                          type="button"
                          onClick={() =>
                            downloadBlobAsFile(
                              snap.data,
                              snap.fileName,
                              snap.mimeType
                            )
                          }
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Baixar esta versão"
                          aria-label="Baixar esta versão"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* External Disk Conflict Protection Dialog */}
      {externalConflict && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/55 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Arquivo alterado externamente no HD
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
                  Outro programa modificou{' '}
                  <strong className="font-medium text-slate-900 dark:text-slate-100">
                    {entry.name}
                  </strong>{' '}
                  em{' '}
                  <span className="text-xs tabular-nums">
                    {formatDate(externalConflict.diskLastModified)}
                  </span>{' '}
                  enquanto ele estava aberto aqui. Como deseja prosseguir?
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  downloadBlobAsFile(
                    externalConflict.pendingPayload,
                    entry.name,
                    entry.mimeType
                  );
                  setExternalConflict(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar minhas edições</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExternalConflict(null);
                  setIsDirty(false);
                  setEditorMountKey((k) => k + 1);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Recarregar versão do HD</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const payload = externalConflict.pendingPayload;
                  setExternalConflict(null);
                  setIsSaving(true);
                  void commitWriteToDisk(payload, false);
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white"
              >
                Sobrescrever no HD
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Unsaved changes confirmation dialog */}
      {showUnsavedConfirm && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Descartar alterações não salvas?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">
              Você fez modificações em{' '}
              <strong className="font-medium text-slate-900 dark:text-slate-200">
                {isDirty && secondaryIsDirty && secondaryEntry
                  ? `${entry.name} e ${secondaryEntry.name}`
                  : secondaryIsDirty && secondaryEntry && !isDirty
                    ? secondaryEntry.name
                    : entry.name}
              </strong>{' '}
              que ainda não foram gravadas no HD local.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  pendingNavEntryRef.current = null;
                  setShowUnsavedConfirm(false);
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Continuar editando
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = pendingNavEntryRef.current;
                  pendingNavEntryRef.current = null;
                  setShowUnsavedConfirm(false);
                  if (next && onNavigateEntry) {
                    onNavigateEntry(next);
                  } else {
                    onClose();
                  }
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white"
              >
                {pendingNavEntryRef.current ? 'Descartar e avançar' : 'Descartar e fechar'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const next = pendingNavEntryRef.current;
                  pendingNavEntryRef.current = null;
                  setShowUnsavedConfirm(false);
                  if (isDirty) {
                    await handleSaveToDisk();
                  }
                  if (secondaryIsDirty && secondaryEntry) {
                    await secondaryPaneRef.current?.save();
                  }
                  if (next && onNavigateEntry) {
                    onNavigateEntry(next);
                  } else {
                    onClose();
                  }
                }}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                {pendingNavEntryRef.current ? 'Salvar e avançar' : 'Salvar e fechar'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Snapshot Comparison Modal */}
      {comparingSnap && (() => {
        const diffData =
          comparingSnap.oldText !== null && comparingSnap.currentText !== null
            ? computeSideBySideDiff(
                comparingSnap.oldText,
                comparingSnap.currentText
              )
            : null;
        const visibleRows = diffData
          ? diffOnlyChanges
            ? diffData.rows.filter((r) => r.kind !== 'same')
            : diffData.rows
          : [];

        return (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Comparar versão anterior com atual"
          >
            <div className="w-full max-w-5xl max-h-[86vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Comparação visual de versão — {entry.name}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      Snapshot de {formatDate(comparingSnap.snap.savedAt)} (
                      {formatBytes(comparingSnap.snap.size)}) vs. Atual no HD (
                      {formatBytes(comparingSnap.currentSize)})
                    </span>
                    {diffData && (
                      <>
                        <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                          +{diffData.addedCount}
                        </span>
                        <span className="font-mono font-semibold text-red-600 dark:text-red-400">
                          -{diffData.removedCount}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {diffData && (
                    <button
                      type="button"
                      onClick={() => setDiffOnlyChanges((v) => !v)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        diffOnlyChanges
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      Somente diferenças
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const targetSnap = comparingSnap.snap;
                      setComparingSnap(null);
                      void handleRestoreSnapshot(targetSnap);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restaurar esta versão</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setComparingSnap(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    aria-label="Fechar comparação"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {diffData ? (
                <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                  <div className="grid grid-cols-2 border-b border-slate-200 dark:border-slate-800 text-xs font-medium shrink-0">
                    <div className="px-4 py-2 bg-amber-50/70 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 border-r border-slate-200 dark:border-slate-800">
                      Versão salva ({formatDate(comparingSnap.snap.savedAt)})
                    </div>
                    <div className="px-4 py-2 bg-blue-50/70 dark:bg-blue-950/35 text-blue-800 dark:text-blue-300">
                      Versão atual no HD
                    </div>
                  </div>
                  <div className="flex-1 overflow-auto font-mono text-xs divide-y divide-slate-100 dark:divide-slate-800/70">
                    {visibleRows.length === 0 ? (
                      <div className="p-8 text-center text-slate-500 dark:text-slate-400 font-sans">
                        Nenhuma diferença textual encontrada entre o snapshot e o arquivo atual.
                      </div>
                    ) : (
                      visibleRows.map((row, idx) => {
                        const leftBg =
                          row.kind === 'removed'
                            ? 'bg-red-50/90 dark:bg-red-950/35 text-red-900 dark:text-red-200'
                            : row.kind === 'changed'
                              ? 'bg-amber-50/80 dark:bg-amber-950/30 text-amber-950 dark:text-amber-200'
                              : 'text-slate-700 dark:text-slate-300';
                        const rightBg =
                          row.kind === 'added'
                            ? 'bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                            : row.kind === 'changed'
                              ? 'bg-blue-50/70 dark:bg-blue-950/30 text-blue-950 dark:text-blue-200'
                              : 'text-slate-800 dark:text-slate-200';
                        return (
                          <div
                            key={`${idx}-${row.leftLineNo ?? 'x'}-${row.rightLineNo ?? 'y'}`}
                            className="grid grid-cols-2 divide-x divide-slate-200 dark:divide-slate-800"
                          >
                            <div className={`flex items-start gap-2 px-3 py-1 whitespace-pre-wrap break-words ${leftBg}`}>
                              <span className="w-8 shrink-0 text-right text-[11px] text-slate-400 dark:text-slate-500 select-none tabular-nums">
                                {row.leftLineNo ?? ''}
                              </span>
                              <span className="w-3 shrink-0 select-none font-semibold opacity-70">
                                {row.kind === 'removed'
                                  ? '−'
                                  : row.kind === 'changed'
                                    ? '~'
                                    : ''}
                              </span>
                              <span className="flex-1 min-w-0">{row.leftText || ' '}</span>
                            </div>
                            <div className={`flex items-start gap-2 px-3 py-1 whitespace-pre-wrap break-words ${rightBg}`}>
                              <span className="w-8 shrink-0 text-right text-[11px] text-slate-400 dark:text-slate-500 select-none tabular-nums">
                                {row.rightLineNo ?? ''}
                              </span>
                              <span className="w-3 shrink-0 select-none font-semibold opacity-70">
                                {row.kind === 'added'
                                  ? '+'
                                  : row.kind === 'changed'
                                    ? '~'
                                    : ''}
                              </span>
                              <span className="flex-1 min-w-0">{row.rightText || ' '}</span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Arquivo binário ({entry.extension.toUpperCase()})
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    Diferença de tamanho:{' '}
                    {comparingSnap.currentSize - comparingSnap.snap.size >= 0 ? '+' : ''}
                    {formatBytes(
                      Math.abs(comparingSnap.currentSize - comparingSnap.snap.size)
                    )}
                    . Você pode restaurar diretamente ou baixar a cópia do snapshot.
                  </p>
                </div>
              )}
            </div>
          </div>
        );
      })()}
      {/* Right-click Context Menu inside any opened file */}
      {contentCtxMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            left: Math.min(contentCtxMenu.x, Math.max(12, window.innerWidth - 236)),
            top: Math.min(contentCtxMenu.y, Math.max(12, window.innerHeight - 210)),
          }}
          className="fixed z-[65] w-56 rounded-xl border ld-glass-popover ld-animate-pop p-1.5 text-xs"
          role="menu"
        >
          <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500 truncate border-b border-slate-100 dark:border-slate-800 mb-1">
            {entry.name}
          </div>
          {hasCarousel && (
            <>
              <button
                type="button"
                onClick={() => {
                  setContentCtxMenu(null);
                  requestNavigateSibling(-1);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                <span>Arquivo anterior</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContentCtxMenu(null);
                  requestNavigateSibling(1);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                <span>Próximo arquivo</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setContentCtxMenu(null);
              handleDownloadCopy();
            }}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Salvar cópia</span>
          </button>
          {permissionMode === 'granted' && onRequestDeleteEntry && (
            <button
              type="button"
              onClick={() => {
                setContentCtxMenu(null);
                onRequestDeleteEntry(entry);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-medium mt-0.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Excluir este arquivo</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setContentCtxMenu(null);
              requestClose();
            }}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-3.5 h-3.5 text-slate-400" />
            <span>Fechar visualização</span>
          </button>
        </div>
      )}
    </div>
  );
}
