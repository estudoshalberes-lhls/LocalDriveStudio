import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  Check,
  CheckSquare,
  Cloud,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Palette,
  PenTool,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Square,
  StickyNote,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  KeepDrawingPage,
  LocalEntry,
  PermissionMode,
  StudyChecklistItem,
  StudyMasteryLevel,
  StudyNote,
  StudyNoteColor,
} from '../types/files';
import {
  buildStudyNoteFileName,
  createStudyNoteMarkdownBlob,
  exportStudyNotesBundleZip,
  STUDY_NOTES_DIR_NAME,
} from '../services/studyNotesFs';
import { useGoogleDriveSession } from '../services/googleDriveSession';
import { downloadBlobAsFile, writeEntryToDisk } from '../services/fileSystem';
import { formatDate } from '../utils/fileHelpers';
import {
  KeepNotesSidePanel,
  type IncomingPdfQuote,
} from './KeepNotesSidePanel';
import {
  createBlankDrawingPage,
  KeepDrawingCanvas,
  KeepDrawingThumbnail,
} from './KeepDrawingCanvas';
import type { EditorHandle } from './editors/types';

const PdfEditor = lazy(() =>
  import('./editors/PdfEditor').then((m) => ({ default: m.PdfEditor }))
);

interface StudyKeepBoardProps {
  rootName: string | null;
  permissionMode: PermissionMode;
  notes: StudyNote[];
  loading: boolean;
  savingNoteIds: Set<string>;
  hasUnsyncedDrafts: boolean;
  indexedEntries: LocalEntry[];
  initialSelectedNoteId?: string | null;
  onClearInitialSelectedNote?: () => void;
  onCreateNote: (note: StudyNote) => Promise<void>;
  onUpdateNote: (note: StudyNote, previousFileName?: string) => Promise<void>;
  onDeleteNotePermanently: (note: StudyNote) => Promise<void>;
  onReloadFromDisk: () => Promise<void>;
  onSyncDraftsToDisk: () => Promise<void>;
  onConnectFolder: () => void;
  onOpenLinkedEntry: (entry: LocalEntry) => void;
  onSavedFile?: (
    entry: LocalEntry,
    meta: { size: number; lastModified: number }
  ) => void;
  onNotify?: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
  }) => void;
}

type KeepViewTab = 'active' | 'review' | 'archived' | 'trash';

const COLOR_STYLES: Record<
  StudyNoteColor,
  {
    label: string;
    cardBg: string;
    cardBorder: string;
    swatch: string;
  }
> = {
  default: {
    label: 'Padrão',
    cardBg: 'bg-white dark:bg-slate-900',
    cardBorder: 'border-slate-200 dark:border-slate-800',
    swatch: 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600',
  },
  amber: {
    label: 'Âmbar',
    cardBg: 'bg-amber-50/85 dark:bg-amber-950/35',
    cardBorder: 'border-amber-200/90 dark:border-amber-800/60',
    swatch: 'bg-amber-200 dark:bg-amber-700 border-amber-300 dark:border-amber-600',
  },
  emerald: {
    label: 'Esmeralda',
    cardBg: 'bg-emerald-50/80 dark:bg-emerald-950/30',
    cardBorder: 'border-emerald-200/90 dark:border-emerald-800/60',
    swatch: 'bg-emerald-200 dark:bg-emerald-700 border-emerald-300 dark:border-emerald-600',
  },
  sky: {
    label: 'Azul',
    cardBg: 'bg-sky-50/85 dark:bg-sky-950/35',
    cardBorder: 'border-sky-200/90 dark:border-sky-800/60',
    swatch: 'bg-sky-200 dark:bg-sky-700 border-sky-300 dark:border-sky-600',
  },
  violet: {
    label: 'Violeta',
    cardBg: 'bg-violet-50/80 dark:bg-violet-950/35',
    cardBorder: 'border-violet-200/90 dark:border-violet-800/60',
    swatch: 'bg-violet-200 dark:bg-violet-700 border-violet-300 dark:border-violet-600',
  },
  rose: {
    label: 'Rosa',
    cardBg: 'bg-rose-50/80 dark:bg-rose-950/35',
    cardBorder: 'border-rose-200/90 dark:border-rose-800/60',
    swatch: 'bg-rose-200 dark:bg-rose-700 border-rose-300 dark:border-rose-600',
  },
  stone: {
    label: 'Neutro',
    cardBg: 'bg-stone-100/90 dark:bg-stone-900/70',
    cardBorder: 'border-stone-200 dark:border-stone-700/80',
    swatch: 'bg-stone-300 dark:bg-stone-600 border-stone-400 dark:border-stone-500',
  },
};

const COLOR_ORDER: StudyNoteColor[] = [
  'default',
  'amber',
  'emerald',
  'sky',
  'violet',
  'rose',
  'stone',
];

const MASTERY_META: Record<
  StudyMasteryLevel,
  { label: string; textClass: string; next: StudyMasteryLevel }
> = {
  to_review: {
    label: 'Revisar',
    textClass: 'text-amber-700 dark:text-amber-400',
    next: 'learning',
  },
  learning: {
    label: 'Estudando',
    textClass: 'text-blue-700 dark:text-blue-400',
    next: 'mastered',
  },
  mastered: {
    label: 'Dominado',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    next: 'to_review',
  },
};

function createChecklistItem(text = ''): StudyChecklistItem {
  return {
    id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    checked: false,
  };
}

function isDueForReview(note: StudyNote): boolean {
  if (note.trashed || note.archived) return false;
  if (note.mastery === 'to_review') return true;
  if (note.reviewDate) {
    const today = new Date().toISOString().slice(0, 10);
    return note.reviewDate <= today;
  }
  return false;
}

export const StudyKeepBoard = memo(function StudyKeepBoard({
  rootName,
  permissionMode,
  notes,
  loading,
  savingNoteIds,
  hasUnsyncedDrafts,
  indexedEntries,
  initialSelectedNoteId,
  onClearInitialSelectedNote,
  onCreateNote,
  onUpdateNote,
  onDeleteNotePermanently,
  onReloadFromDisk,
  onSyncDraftsToDisk,
  onConnectFolder,
  onOpenLinkedEntry,
  onSavedFile,
  onNotify,
}: StudyKeepBoardProps) {
  const [viewTab, setViewTab] = useState<KeepViewTab>('active');
  const [layoutMode, setLayoutMode] = useState<'grid' | 'list'>('grid');
  const [query, setQuery] = useState('');
  const [selectedSubject, setSelectedSubject] = useState<string | null>(null);
  const [colorPopoverNoteId, setColorPopoverNoteId] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  // Split-screen PDF Reader (left) + Google Keep Notes (right)
  const [splitPdfOpen, setSplitPdfOpen] = useState(false);
  const [activePdfEntry, setActivePdfEntry] = useState<LocalEntry | null>(null);
  const [pdfSplitPct, setPdfSplitPct] = useState(56);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const [pdfDirty, setPdfDirty] = useState(false);
  const [pdfSaving, setPdfSaving] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfPickerOpen, setPdfPickerOpen] = useState(false);
  const [pdfPickerQuery, setPdfPickerQuery] = useState('');
  const [incomingPdfQuote, setIncomingPdfQuote] =
    useState<IncomingPdfQuote | null>(null);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const pdfEditorRef = useRef<EditorHandle>(null);
  const localPdfInputRef = useRef<HTMLInputElement>(null);

  // Fullscreen Google Keep Handwriting / Drawing Studio session (from full board)
  const [boardDrawingSession, setBoardDrawingSession] = useState<{
    note: StudyNote;
    originalFileName: string;
    isNew: boolean;
  } | null>(null);
  const boardDrawingSaveTimerRef = useRef<number | null>(null);

  const persistBoardDrawing = useCallback(
    async (
      session: { note: StudyNote; originalFileName: string; isNew: boolean },
      nextPages: KeepDrawingPage[]
    ) => {
      const hasAnyStrokes = nextPages.some((p) => p.strokes.length > 0);
      const updatedNote: StudyNote = {
        ...session.note,
        drawings: nextPages,
        updatedAt: Date.now(),
      };
      if (session.isNew) {
        if (!hasAnyStrokes) return;
        await onCreateNote(updatedNote);
        setBoardDrawingSession((curr) =>
          curr && curr.note.id === updatedNote.id
            ? { ...curr, note: updatedNote, isNew: false }
            : curr
        );
      } else {
        await onUpdateNote(updatedNote, session.originalFileName);
        setBoardDrawingSession((curr) =>
          curr && curr.note.id === updatedNote.id
            ? { ...curr, note: updatedNote }
            : curr
        );
      }
      setEditingNote((curr) =>
        curr && curr.id === updatedNote.id
          ? { ...curr, drawings: nextPages, updatedAt: updatedNote.updatedAt }
          : curr
      );
    },
    [onCreateNote, onUpdateNote]
  );

  const handleStartNewBoardDrawing = useCallback(() => {
    const now = Date.now();
    const id = `study-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const draft: StudyNote = {
      id,
      fileName: buildStudyNoteFileName('anotacao-manuscrita', id),
      title: 'Anotação manuscrita',
      content: '',
      mode: 'note',
      checklist: [],
      drawings: [createBlankDrawingPage('ruled')],
      color: 'default',
      pinned: false,
      archived: false,
      trashed: false,
      subject: selectedSubject ?? '',
      labels: [],
      mastery: 'learning',
      linkedPaths: [],
      createdAt: now,
      updatedAt: now,
    };
    setComposerOpen(false);
    setBoardDrawingSession({
      note: draft,
      originalFileName: draft.fileName,
      isNew: true,
    });
  }, [selectedSubject]);

  const handleOpenBoardDrawingForNote = useCallback((note: StudyNote) => {
    const pages =
      note.drawings && note.drawings.length > 0
        ? note.drawings
        : [createBlankDrawingPage('ruled')];
    setBoardDrawingSession({
      note: { ...note, drawings: pages },
      originalFileName: note.fileName,
      isNew: false,
    });
  }, []);

  const handleBoardDrawingChange = useCallback(
    (nextPages: KeepDrawingPage[]) => {
      setBoardDrawingSession((curr) => {
        if (!curr) return curr;
        const nextSession = {
          ...curr,
          note: { ...curr.note, drawings: nextPages, updatedAt: Date.now() },
        };
        if (boardDrawingSaveTimerRef.current !== null) {
          window.clearTimeout(boardDrawingSaveTimerRef.current);
        }
        boardDrawingSaveTimerRef.current = window.setTimeout(() => {
          boardDrawingSaveTimerRef.current = null;
          void persistBoardDrawing(nextSession, nextPages);
        }, 700);
        return nextSession;
      });
    },
    [persistBoardDrawing]
  );

  const handleCloseBoardDrawing = useCallback(
    (finalPages: KeepDrawingPage[]) => {
      if (boardDrawingSaveTimerRef.current !== null) {
        window.clearTimeout(boardDrawingSaveTimerRef.current);
        boardDrawingSaveTimerRef.current = null;
      }
      const current = boardDrawingSession;
      setBoardDrawingSession(null);
      if (current) {
        void persistBoardDrawing(current, finalPages);
      }
    },
    [boardDrawingSession, persistBoardDrawing]
  );

  const availablePdfEntries = useMemo(
    () =>
      indexedEntries
        .filter(
          (e) =>
            e.kind === 'file' &&
            (e.extension.toLowerCase() === 'pdf' || e.editorKind === 'pdf')
        )
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    [indexedEntries]
  );

  const filteredPdfEntries = useMemo(() => {
    const q = pdfPickerQuery.trim().toLowerCase();
    if (!q) return availablePdfEntries;
    return availablePdfEntries.filter(
      (e) =>
        e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q)
    );
  }, [availablePdfEntries, pdfPickerQuery]);

  useEffect(() => {
    if (!isResizingSplit) return;
    const onMove = (e: MouseEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const leftPct = ((e.clientX - rect.left) / rect.width) * 100;
      setPdfSplitPct(Math.max(30, Math.min(74, leftPct)));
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

  const handleOpenPdfSideBySide = useCallback((pdfEntry?: LocalEntry | null) => {
    if (pdfEntry) {
      setActivePdfEntry(pdfEntry);
      setPdfDirty(false);
      setPdfError(null);
      setPdfPickerOpen(false);
    }
    setSplitPdfOpen(true);
  }, []);

  const handleSelectLocalPdfFile = useCallback((file: File | null) => {
    if (!file) return;
    const localPdf: LocalEntry = {
      name: file.name,
      path: file.name,
      parentPath: '',
      kind: 'file',
      extension: 'pdf',
      category: 'pdf',
      editorKind: 'pdf',
      size: file.size,
      lastModified: file.lastModified || Date.now(),
      mimeType: file.type || 'application/pdf',
      fallbackFile: file,
    };
    setActivePdfEntry(localPdf);
    setPdfDirty(false);
    setPdfError(null);
    setPdfPickerOpen(false);
    setSplitPdfOpen(true);
  }, []);

  const handleSaveActivePdfToDisk = useCallback(async () => {
    if (!activePdfEntry || !pdfEditorRef.current || pdfSaving) return;
    setPdfSaving(true);
    try {
      const payload = await pdfEditorRef.current.getPayload();
      const canDirectWrite =
        permissionMode === 'granted' && Boolean(activePdfEntry.handle);
      if (canDirectWrite) {
        const meta = await writeEntryToDisk(activePdfEntry, payload);
        setPdfDirty(false);
        onSavedFile?.(activePdfEntry, meta);
        onNotify?.({
          type: 'success',
          title: 'PDF salvo no HD',
          description: activePdfEntry.name,
        });
      } else {
        const blob =
          payload instanceof Blob
            ? payload
            : payload instanceof Uint8Array
              ? new Blob([new Uint8Array(payload)], { type: 'application/pdf' })
              : new Blob([payload], { type: 'application/pdf' });
        downloadBlobAsFile(blob, activePdfEntry.name);
        setPdfDirty(false);
        onNotify?.({
          type: 'info',
          title: 'PDF alterado exportado',
          description: `Download iniciado: ${activePdfEntry.name}`,
        });
      }
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Erro ao salvar PDF',
        description:
          err instanceof Error
            ? err.message
            : 'Não foi possível gravar o PDF alterado.',
      });
    } finally {
      setPdfSaving(false);
    }
  }, [activePdfEntry, pdfSaving, permissionMode, onSavedFile, onNotify]);

  // Quick composer state (Google Keep style expandable bar)
  const [composerOpen, setComposerOpen] = useState(false);
  const [cTitle, setCTitle] = useState('');
  const [cContent, setCContent] = useState('');
  const [cMode, setCMode] = useState<'note' | 'checklist'>('note');
  const [cChecklist, setCChecklist] = useState<StudyChecklistItem[]>([]);
  const [cNewCheckText, setCNewCheckText] = useState('');
  const [cSubject, setCSubject] = useState('');
  const [cLabelInput, setCLabelInput] = useState('');
  const [cLabels, setCLabels] = useState<string[]>([]);
  const [cColor, setCColor] = useState<StudyNoteColor>('default');
  const [cPinned, setCPinned] = useState(false);
  const [cMastery, setCMastery] = useState<StudyMasteryLevel>('learning');
  const [cReviewDate, setCReviewDate] = useState('');
  const [cLinkedPaths, setCLinkedPaths] = useState<string[]>([]);
  const [cShowColorPicker, setCShowColorPicker] = useState(false);
  const [cShowFilePicker, setCShowFilePicker] = useState(false);
  const [cFileSearch, setCFileSearch] = useState('');

  // Modal editor state
  const [editingNote, setEditingNote] = useState<StudyNote | null>(null);
  const [editInitialFileName, setEditInitialFileName] = useState<string>('');
  const [editNewCheckText, setEditNewCheckText] = useState('');
  const [editLabelInput, setEditLabelInput] = useState('');
  const [editShowColorPicker, setEditShowColorPicker] = useState(false);
  const [editShowFilePicker, setEditShowFilePicker] = useState(false);
  const [editFileSearch, setEditFileSearch] = useState('');
  const [editDirty, setEditDirty] = useState(false);

  const composerRef = useRef<HTMLDivElement | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  const canWriteDisk = permissionMode === 'granted' && Boolean(rootName);

  const entryByPath = useMemo(() => {
    const map = new Map<string, LocalEntry>();
    for (const entry of indexedEntries) {
      if (entry.kind === 'file') {
        map.set(entry.path, entry);
      }
    }
    return map;
  }, [indexedEntries]);

  const linkableFiles = useMemo(() => {
    return indexedEntries
      .filter(
        (e) =>
          e.kind === 'file' &&
          !e.path.startsWith(`${STUDY_NOTES_DIR_NAME}/`)
      )
      .sort((a, b) => b.lastModified - a.lastModified);
  }, [indexedEntries]);

  // Open specific note if navigated from Dashboard timeline
  useEffect(() => {
    if (!initialSelectedNoteId) return;
    const found = notes.find((n) => n.id === initialSelectedNoteId);
    if (found) {
      setEditingNote(found);
      setEditInitialFileName(found.fileName);
      setEditDirty(false);
      onClearInitialSelectedNote?.();
    }
  }, [initialSelectedNoteId, notes, onClearInitialSelectedNote]);

  // Existing subjects derived purely from user's real notes
  const subjects = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of notes) {
      if (n.trashed) continue;
      if (n.subject.trim()) {
        counts.set(n.subject.trim(), (counts.get(n.subject.trim()) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'));
  }, [notes]);

  const tabCounts = useMemo(() => {
    let active = 0;
    let review = 0;
    let archived = 0;
    let trash = 0;
    for (const n of notes) {
      if (n.trashed) {
        trash += 1;
      } else if (n.archived) {
        archived += 1;
      } else {
        active += 1;
        if (isDueForReview(n)) review += 1;
      }
    }
    return { active, review, archived, trash };
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notes
      .filter((note) => {
        if (viewTab === 'trash') return note.trashed;
        if (note.trashed) return false;
        if (viewTab === 'archived') return note.archived;
        if (note.archived) return false;
        if (viewTab === 'review') return isDueForReview(note);
        return true;
      })
      .filter((note) => {
        if (!selectedSubject) return true;
        return note.subject.trim().toLowerCase() === selectedSubject.toLowerCase();
      })
      .filter((note) => {
        if (!q) return true;
        return (
          note.title.toLowerCase().includes(q) ||
          note.content.toLowerCase().includes(q) ||
          note.subject.toLowerCase().includes(q) ||
          note.labels.some((l) => l.toLowerCase().includes(q)) ||
          note.checklist.some((item) => item.text.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [notes, query, selectedSubject, viewTab]);

  const pinnedNotes = useMemo(
    () => (viewTab === 'active' || viewTab === 'review' ? filteredNotes.filter((n) => n.pinned) : []),
    [filteredNotes, viewTab]
  );

  const regularNotes = useMemo(
    () => (viewTab === 'active' || viewTab === 'review' ? filteredNotes.filter((n) => !n.pinned) : filteredNotes),
    [filteredNotes, viewTab]
  );

  const resetComposer = useCallback(() => {
    setComposerOpen(false);
    setCTitle('');
    setCContent('');
    setCMode('note');
    setCChecklist([]);
    setCNewCheckText('');
    setCSubject(selectedSubject ?? '');
    setCLabelInput('');
    setCLabels([]);
    setCColor('default');
    setCPinned(false);
    setCMastery('learning');
    setCReviewDate('');
    setCLinkedPaths([]);
    setCShowColorPicker(false);
    setCShowFilePicker(false);
    setCFileSearch('');
  }, [selectedSubject]);

  const handleCommitComposer = useCallback(async () => {
    const pendingCheck = cNewCheckText.trim();
    const finalChecklist = pendingCheck
      ? [...cChecklist, createChecklistItem(pendingCheck)]
      : cChecklist;
    const hasBody =
      cTitle.trim().length > 0 ||
      cContent.trim().length > 0 ||
      finalChecklist.some((i) => i.text.trim().length > 0);

    if (!hasBody) {
      resetComposer();
      return;
    }

    const now = Date.now();
    const id = `study-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const title = cTitle.trim();
    const newNote: StudyNote = {
      id,
      fileName: buildStudyNoteFileName(title || cSubject || 'nota', id),
      title,
      content: cContent.trimEnd(),
      mode: cMode,
      checklist: finalChecklist.filter((i) => i.text.trim().length > 0),
      color: cColor,
      pinned: cPinned,
      archived: false,
      trashed: false,
      subject: cSubject.trim(),
      labels: cLabels,
      mastery: cMastery,
      linkedPaths: cLinkedPaths,
      reviewDate: cReviewDate || undefined,
      createdAt: now,
      updatedAt: now,
    };

    resetComposer();
    await onCreateNote(newNote);
  }, [
    cChecklist,
    cColor,
    cContent,
    cLabels,
    cLinkedPaths,
    cMastery,
    cMode,
    cNewCheckText,
    cPinned,
    cReviewDate,
    cSubject,
    cTitle,
    onCreateNote,
    resetComposer,
  ]);

  // Close & auto-save composer when clicking outside
  useEffect(() => {
    if (!composerOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (composerRef.current && !composerRef.current.contains(e.target as Node)) {
        void handleCommitComposer();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [composerOpen, handleCommitComposer]);

  // Close card color popover on outside click
  useEffect(() => {
    if (!colorPopoverNoteId) return;
    const close = () => setColorPopoverNoteId(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [colorPopoverNoteId]);

  // Debounced auto-save for expanded modal editor directly to HD
  const flushEditModalSave = useCallback(
    async (noteToSave: StudyNote, prevName: string) => {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      const nextFileName =
        noteToSave.fileName ||
        buildStudyNoteFileName(noteToSave.title || noteToSave.subject || 'nota', noteToSave.id);
      const updated: StudyNote = {
        ...noteToSave,
        fileName: nextFileName,
        updatedAt: Date.now(),
      };
      setEditDirty(false);
      await onUpdateNote(updated, prevName);
      setEditInitialFileName(nextFileName);
    },
    [onUpdateNote]
  );

  const patchEditingNote = useCallback(
    (updater: (prev: StudyNote) => StudyNote) => {
      setEditingNote((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        setEditDirty(true);
        if (autoSaveTimerRef.current) {
          window.clearTimeout(autoSaveTimerRef.current);
        }
        const prevFile = editInitialFileName;
        autoSaveTimerRef.current = window.setTimeout(() => {
          void flushEditModalSave(next, prevFile);
        }, 550);
        return next;
      });
    },
    [editInitialFileName, flushEditModalSave]
  );

  const handleCloseEditModal = useCallback(async () => {
    if (editingNote && editDirty) {
      await flushEditModalSave(editingNote, editInitialFileName);
    }
    setEditingNote(null);
    setEditShowColorPicker(false);
    setEditShowFilePicker(false);
    setEditNewCheckText('');
    setEditLabelInput('');
  }, [editDirty, editInitialFileName, editingNote, flushEditModalSave]);

  // Ctrl+S & Escape shortcuts inside modal
  useEffect(() => {
    if (!editingNote) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void flushEditModalSave(editingNote, editInitialFileName);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        void handleCloseEditModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editInitialFileName, editingNote, flushEditModalSave, handleCloseEditModal]);

  // Card quick actions
  const handleToggleChecklistItemOnCard = useCallback(
    (note: StudyNote, itemId: string) => {
      const updated: StudyNote = {
        ...note,
        checklist: note.checklist.map((item) =>
          item.id === itemId ? { ...item, checked: !item.checked } : item
        ),
        updatedAt: Date.now(),
      };
      void onUpdateNote(updated, note.fileName);
    },
    [onUpdateNote]
  );

  const handleDuplicateNote = useCallback(
    async (note: StudyNote) => {
      const now = Date.now();
      const id = `study-${now}-${Math.random().toString(36).slice(2, 7)}`;
      const copyTitle = note.title ? `${note.title} (cópia)` : 'Cópia da nota';
      const clone: StudyNote = {
        ...note,
        id,
        title: copyTitle,
        fileName: buildStudyNoteFileName(copyTitle, id),
        pinned: false,
        archived: false,
        trashed: false,
        createdAt: now,
        updatedAt: now,
      };
      await onCreateNote(clone);
    },
    [onCreateNote]
  );

  const handleDownloadSingleNote = useCallback((note: StudyNote) => {
    const blob = createStudyNoteMarkdownBlob(note);
    const fileName =
      note.fileName && note.fileName.endsWith('.md')
        ? note.fileName
        : buildStudyNoteFileName(note.title || 'nota', note.id);
    downloadBlobAsFile(blob, fileName);
  }, []);

  const gdrive = useGoogleDriveSession();

  const handleExportAllZip = useCallback(async () => {
    if (notes.length === 0) return;
    setExportingZip(true);
    try {
      const blob = await exportStudyNotesBundleZip(notes.filter((n) => !n.trashed));
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlobAsFile(blob, `notas-de-estudo-${stamp}.zip`);
    } finally {
      setExportingZip(false);
    }
  }, [notes]);

  const handleBackupNotesToDrive = useCallback(async () => {
    if (notes.length === 0) return;
    setExportingZip(true);
    try {
      const blob = await exportStudyNotesBundleZip(notes.filter((n) => !n.trashed));
      const stamp = new Date().toISOString().slice(0, 10);
      const fileName = `notas-de-estudo-${stamp}.zip`;
      const file = new File([blob], fileName, { type: 'application/zip' });
      gdrive.requestDriveUpload(
        [
          {
            file,
            relativePath: `LocalDrive Studio Backups/Notas de Estudo/${fileName}`,
          },
        ],
        {
          defaultFolderId: 'root',
          defaultFolderName: 'Meu Drive',
          title: 'Enviar backup das Notas de Estudo ao Google Drive',
        }
      );
    } finally {
      setExportingZip(false);
    }
  }, [gdrive, notes]);

  const toggleComposerMode = () => {
    if (cMode === 'note') {
      const fromLines = cContent
        .split('\n')
        .map((line) => line.replace(/^\s*[-*]\s+/, '').trim())
        .filter(Boolean)
        .map((text) => createChecklistItem(text));
      setCChecklist((prev) => (prev.length > 0 ? prev : fromLines));
      setCContent('');
      setCMode('checklist');
    } else {
      const asText = cChecklist.map((i) => i.text).filter(Boolean).join('\n');
      setCContent((prev) => (prev ? `${prev}\n${asText}` : asText));
      setCChecklist([]);
      setCMode('note');
    }
  };

  const renderNoteCard = (note: StudyNote) => {
    const style = COLOR_STYLES[note.color] ?? COLOR_STYLES.default;
    const mastery = MASTERY_META[note.mastery] ?? MASTERY_META.learning;
    const isSaving = savingNoteIds.has(note.id);
    const unchecked = note.checklist.filter((i) => !i.checked);
    const checked = note.checklist.filter((i) => i.checked);
    const visibleItems = [...unchecked, ...checked].slice(0, 7);
    const hiddenCount = Math.max(0, note.checklist.length - visibleItems.length);
    const dueReview = isDueForReview(note);

    return (
      <article
        key={note.id}
        className={`group relative rounded-xl border ${style.cardBg} ${style.cardBorder} p-4 transition-shadow hover:shadow-sm break-inside-avoid mb-4`}
      >
        {/* Top row: Subject / Mastery quiet metadata + Pin button */}
        <div className="flex items-start justify-between gap-2">
          <div
            onClick={() => {
              setEditingNote(note);
              setEditInitialFileName(note.fileName);
              setEditDirty(false);
            }}
            className="min-w-0 flex-1 cursor-pointer"
          >
            {(note.subject || note.reviewDate || dueReview) && (
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                {note.subject && (
                  <span className="font-medium text-slate-700 dark:text-slate-300 truncate max-w-[160px]">
                    {note.subject}
                  </span>
                )}
                {note.subject && <span aria-hidden="true">·</span>}
                <span className={`font-medium ${mastery.textClass}`}>{mastery.label}</span>
                {note.reviewDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">Rev. {note.reviewDate.split('-').reverse().join('/')}</span>
                  </>
                )}
              </div>
            )}

            {note.title && (
              <h3 className="font-display text-[15px] font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words">
                {note.title}
              </h3>
            )}
          </div>

          {!note.trashed && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onUpdateNote(
                  { ...note, pinned: !note.pinned, updatedAt: Date.now() },
                  note.fileName
                );
              }}
              className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                note.pinned
                  ? 'text-slate-900 dark:text-slate-100 bg-black/5 dark:bg-white/10'
                  : 'text-slate-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
              title={note.pinned ? 'Desafixar nota' : 'Fixar no topo'}
              aria-label={note.pinned ? 'Desafixar nota' : 'Fixar no topo'}
            >
              {note.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {/* Handwritten Drawing Preview Thumbnail on Keep Card */}
        {note.drawings && note.drawings.length > 0 && (
          <div className="mt-2">
            <KeepDrawingThumbnail
              pages={note.drawings}
              onClick={(e) => {
                e.stopPropagation();
                handleOpenBoardDrawingForNote(note);
              }}
            />
          </div>
        )}

        {/* Note Body (Click to open modal editor) */}
        <div
          onClick={() => {
            setEditingNote(note);
            setEditInitialFileName(note.fileName);
            setEditDirty(false);
          }}
          className="mt-2 cursor-pointer"
        >
          {note.content.trim() && (
            <p className="text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap line-clamp-10 break-words">
              {note.content}
            </p>
          )}
        </div>

        {/* Interactive Checklist directly clickable on card */}
        {visibleItems.length > 0 && (
          <div className="mt-2.5 space-y-1.5">
            {visibleItems.map((item) => (
              <div key={item.id} className="flex items-start gap-2 text-[13px]">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleChecklistItemOnCard(note, item.id);
                  }}
                  className="mt-0.5 text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 shrink-0"
                  aria-label={item.checked ? 'Desmarcar item' : 'Marcar item como concluído'}
                >
                  {item.checked ? (
                    <CheckSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Square className="w-3.5 h-3.5" />
                  )}
                </button>
                <span
                  onClick={() => {
                    setEditingNote(note);
                    setEditInitialFileName(note.fileName);
                    setEditDirty(false);
                  }}
                  className={`flex-1 leading-snug break-words cursor-pointer ${
                    item.checked
                      ? 'line-through text-slate-400 dark:text-slate-500'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {item.text}
                </span>
              </div>
            ))}
            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setEditingNote(note);
                  setEditInitialFileName(note.fileName);
                  setEditDirty(false);
                }}
                className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 pl-5"
              >
                + {hiddenCount} {hiddenCount === 1 ? 'item restante' : 'itens restantes'}
              </button>
            )}
          </div>
        )}

        {/* Linked HD Files */}
        {note.linkedPaths.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-black/5 dark:border-white/10 space-y-1">
            {note.linkedPaths.slice(0, 3).map((relPath) => {
              const entry = entryByPath.get(relPath);
              const fileName = entry?.name ?? relPath.split('/').pop() ?? relPath;
              const isPdf = Boolean(
                entry &&
                  (entry.extension.toLowerCase() === 'pdf' ||
                    entry.editorKind === 'pdf')
              );
              return (
                <div key={relPath} className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={!entry}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (entry) onOpenLinkedEntry(entry);
                    }}
                    className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left text-xs text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-50 py-0.5 transition-colors"
                    title={
                      entry
                        ? `Abrir ${relPath}`
                        : `Arquivo não encontrado no índice: ${relPath}`
                    }
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <Link2 className="w-3 h-3 shrink-0 text-slate-400" />
                      <span className="truncate">{fileName}</span>
                    </span>
                    {entry && <ExternalLink className="w-3 h-3 shrink-0 opacity-60" />}
                  </button>
                  {isPdf && entry && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenPdfSideBySide(entry);
                      }}
                      className="p-1 rounded-md text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 transition-colors shrink-0"
                      title="Abrir este PDF ao lado das notas Keep"
                      aria-label={`Abrir ${fileName} ao lado`}
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
            {note.linkedPaths.length > 3 && (
              <div className="text-[11px] text-slate-400 dark:text-slate-500 pl-4">
                + {note.linkedPaths.length - 3} anexos do HD
              </div>
            )}
          </div>
        )}

        {/* Labels as quiet unboxed metadata */}
        {note.labels.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {note.labels.map((label) => (
              <button
                key={label}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setQuery(label);
                }}
                className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
              >
                #{label}
              </button>
            ))}
          </div>
        )}

        {/* Footer Toolbar */}
        <div className="mt-3 pt-2 border-t border-black/5 dark:border-white/5 flex items-center justify-between gap-1">
          <div className="flex items-center gap-0.5 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
            {note.trashed ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateNote(
                      { ...note, trashed: false, updatedAt: Date.now() },
                      note.fileName
                    )
                  }
                  className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Restaurar nota"
                  aria-label="Restaurar nota"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void onDeleteNotePermanently(note)}
                  className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-500/10"
                  title="Excluir arquivo .md permanentemente do HD"
                  aria-label="Excluir permanentemente"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <>
                {/* Color picker trigger */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setColorPopoverNoteId((curr) => (curr === note.id ? null : note.id));
                    }}
                    className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                    title="Alterar cor"
                    aria-label="Alterar cor da nota"
                  >
                    <Palette className="w-3.5 h-3.5" />
                  </button>
                  {colorPopoverNoteId === note.id && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute left-0 bottom-9 z-30 flex items-center gap-1.5 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg"
                    >
                      {COLOR_ORDER.map((cKey) => (
                        <button
                          key={cKey}
                          type="button"
                          onClick={() => {
                            setColorPopoverNoteId(null);
                            void onUpdateNote(
                              { ...note, color: cKey, updatedAt: Date.now() },
                              note.fileName
                            );
                          }}
                          className={`w-5 h-5 rounded-full border flex items-center justify-center ${COLOR_STYLES[cKey].swatch}`}
                          title={COLOR_STYLES[cKey].label}
                          aria-label={`Cor ${COLOR_STYLES[cKey].label}`}
                        >
                          {note.color === cKey && (
                            <Check className="w-3 h-3 text-slate-900 dark:text-white" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Cycle Mastery status */}
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateNote(
                      { ...note, mastery: mastery.next, updatedAt: Date.now() },
                      note.fileName
                    )
                  }
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                  title={`Status atual: ${mastery.label} (clique para alternar)`}
                  aria-label="Alternar status de domínio"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                </button>

                {/* Duplicate */}
                <button
                  type="button"
                  onClick={() => void handleDuplicateNote(note)}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Duplicar nota no HD"
                  aria-label="Duplicar nota"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>

                {/* Download .md backup */}
                <button
                  type="button"
                  onClick={() => handleDownloadSingleNote(note)}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Baixar cópia em Markdown (.md)"
                  aria-label="Baixar nota em Markdown"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>

                {/* Archive / Unarchive */}
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateNote(
                      {
                        ...note,
                        archived: !note.archived,
                        pinned: note.archived ? note.pinned : false,
                        updatedAt: Date.now(),
                      },
                      note.fileName
                    )
                  }
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                  title={note.archived ? 'Desarquivar' : 'Arquivar'}
                  aria-label={note.archived ? 'Desarquivar nota' : 'Arquivar nota'}
                >
                  {note.archived ? (
                    <ArchiveRestore className="w-3.5 h-3.5" />
                  ) : (
                    <Archive className="w-3.5 h-3.5" />
                  )}
                </button>

                {/* Move to Trash */}
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateNote(
                      {
                        ...note,
                        trashed: true,
                        pinned: false,
                        updatedAt: Date.now(),
                      },
                      note.fileName
                    )
                  }
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10"
                  title="Mover para a lixeira"
                  aria-label="Mover nota para a lixeira"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums truncate">
            {isSaving ? 'Salvando...' : note.checklist.length > 0 ? `${checked.length}/${note.checklist.length}` : ''}
          </span>
        </div>
      </article>
    );
  };

  const composerStyle = COLOR_STYLES[cColor] ?? COLOR_STYLES.default;
  const editStyle = editingNote ? COLOR_STYLES[editingNote.color] ?? COLOR_STYLES.default : COLOR_STYLES.default;

  // Split-Screen Study Mode: PDF Reader on the left + Google Keep Notes on the right
  if (splitPdfOpen) {
    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-white dark:bg-slate-950">
        <input
          ref={localPdfInputRef}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0] ?? null;
            handleSelectLocalPdfFile(picked);
            e.target.value = '';
          }}
        />

        {/* Split Studio Top Bar */}
        <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSplitPdfOpen(false)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shrink-0"
              title="Voltar ao mural completo do Keep"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Mural Keep</span>
            </button>

            <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block" />

            <div className="flex items-center gap-1.5 min-w-0">
              <FileText className="w-4 h-4 text-red-500 shrink-0" />
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[220px] sm:max-w-[340px]">
                {activePdfEntry ? activePdfEntry.name : 'Selecione um PDF para estudar'}
              </span>
              {pdfDirty && (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                  • Alterado
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            {availablePdfEntries.length > 0 && (
              <button
                type="button"
                onClick={() => setPdfPickerOpen((o) => !o)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  pdfPickerOpen
                    ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>PDFs do HD ({availablePdfEntries.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => localPdfInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              title="Escolher qualquer arquivo .pdf do computador"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Abrir PDF local</span>
            </button>

            {activePdfEntry && pdfDirty && (
              <button
                type="button"
                disabled={pdfSaving}
                onClick={() => void handleSaveActivePdfToDisk()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition-colors"
              >
                {pdfSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>
                  {canWriteDisk && activePdfEntry.handle
                    ? 'Salvar PDF no HD'
                    : 'Baixar PDF editado'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Main Split Container: PDF (Left) | Resizer | Google Keep (Right) */}
        <div
          ref={splitContainerRef}
          className="flex-1 flex min-h-0 overflow-hidden"
        >
          {/* Left Panel: PDF Viewer or PDF Picker */}
          <div
            style={{ flexBasis: `${pdfSplitPct}%` }}
            className="shrink-0 min-w-[300px] max-w-[76%] h-full flex flex-col min-h-0 overflow-hidden relative bg-slate-100 dark:bg-slate-950"
          >
            {/* Optional quick HD PDF picker drawer */}
            {pdfPickerOpen && availablePdfEntries.length > 0 && (
              <div className="absolute inset-x-3 top-3 z-30 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-3 space-y-2.5 max-h-[70%] flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Escolher PDF do HD conectado
                  </span>
                  <button
                    type="button"
                    onClick={() => setPdfPickerOpen(false)}
                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={pdfPickerQuery}
                    onChange={(e) => setPdfPickerQuery(e.target.value)}
                    placeholder="Filtrar PDF por nome ou pasta..."
                    autoFocus
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="overflow-y-auto space-y-1 pr-1">
                  {filteredPdfEntries.map((pdf) => {
                    const isCurrent = activePdfEntry?.path === pdf.path;
                    return (
                      <button
                        key={pdf.path}
                        type="button"
                        onClick={() => handleOpenPdfSideBySide(pdf)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${
                          isCurrent
                            ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <FileText className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="truncate">{pdf.name}</div>
                            {pdf.parentPath && (
                              <div className="text-[11px] text-slate-400 truncate">
                                {pdf.parentPath}
                              </div>
                            )}
                          </div>
                        </div>
                        {isCurrent && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activePdfEntry ? (
              pdfError ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <FileText className="w-10 h-10 text-red-400 mb-3" />
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    Não foi possível carregar este PDF
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                    {pdfError}
                  </p>
                  <button
                    type="button"
                    onClick={() => localPdfInputRef.current?.click()}
                    className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Escolher outro PDF
                  </button>
                </div>
              ) : (
                <Suspense
                  fallback={
                    <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
                      <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                      <span className="text-xs">
                        Carregando {activePdfEntry.name}...
                      </span>
                    </div>
                  }
                >
                  <PdfEditor
                    key={`split-pdf-${activePdfEntry.path}-${activePdfEntry.lastModified}`}
                    ref={pdfEditorRef}
                    entry={activePdfEntry}
                    onDirtyChange={setPdfDirty}
                    onError={setPdfError}
                    onSendSelectionToKeep={(payload) =>
                      setIncomingPdfQuote({
                        id: Date.now(),
                        text: payload.text,
                        pageNumber: payload.pageNumber,
                      })
                    }
                  />
                </Suspense>
              )
            ) : (
              /* Clean empty PDF selector pane */
              <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center justify-center">
                <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xs space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
                        Coloque um PDF aqui à esquerda
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                        Leia, destaque e selecione trechos do PDF enquanto cria
                        notas, checklists e marcadores estilo Google Keep no
                        painel à direita.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => localPdfInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Selecionar PDF do computador</span>
                    </button>
                    {!canWriteDisk && (
                      <button
                        type="button"
                        onClick={onConnectFolder}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>Conectar pasta do HD</span>
                      </button>
                    )}
                  </div>

                  {availablePdfEntries.length > 0 && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          PDFs encontrados no HD ({availablePdfEntries.length})
                        </span>
                      </div>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={pdfPickerQuery}
                          onChange={(e) => setPdfPickerQuery(e.target.value)}
                          placeholder="Buscar PDF do HD..."
                          className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
                        {filteredPdfEntries.slice(0, 40).map((pdf) => (
                          <button
                            key={pdf.path}
                            type="button"
                            onClick={() => handleOpenPdfSideBySide(pdf)}
                            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            <FileText className="w-4 h-4 text-red-500 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="font-medium truncate">{pdf.name}</div>
                              {pdf.parentPath && (
                                <div className="text-[11px] text-slate-400 truncate">
                                  {pdf.parentPath}
                                </div>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Draggable Vertical Resizer */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Redimensionar PDF e notas Keep"
            onMouseDown={() => setIsResizingSplit(true)}
            className={`w-1.5 shrink-0 cursor-col-resize transition-colors flex items-center justify-center group ${
              isResizingSplit
                ? 'bg-amber-500/80'
                : 'bg-slate-200/90 dark:bg-slate-800 hover:bg-amber-400/70 dark:hover:bg-amber-500/60'
            }`}
            title="Arraste para ajustar a largura do PDF e das notas Keep"
          >
            <div className="w-0.5 h-10 rounded-full bg-slate-400/70 group-hover:bg-white transition-colors" />
          </div>

          {/* Right Panel: Full Google Keep System */}
          <div className="flex-1 min-w-[290px] h-full overflow-hidden">
            <KeepNotesSidePanel
              activePdfEntry={activePdfEntry}
              rootName={rootName}
              permissionMode={permissionMode}
              notes={notes}
              savingNoteIds={savingNoteIds}
              incomingQuote={incomingPdfQuote}
              onClearIncomingQuote={() => setIncomingPdfQuote(null)}
              onCreateNote={onCreateNote}
              onUpdateNote={onUpdateNote}
              onDeleteNotePermanently={onDeleteNotePermanently}
              onConnectFolder={onConnectFolder}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-slate-950">
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-6 space-y-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <HardDrive className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                {canWriteDisk
                  ? `Salvando direto no HD: ${rootName}/${STUDY_NOTES_DIR_NAME}/`
                  : rootName
                    ? 'Modo cópia: as notas ficam neste navegador até você exportar'
                    : 'Nenhuma pasta aberta: conecte uma pasta para salvar as notas no disco'}
              </span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Notas de estudo
            </h1>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => handleOpenPdfSideBySide(activePdfEntry)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              title="Abrir painel dividido com PDF na esquerda e notas Keep na direita"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Abrir PDF ao lado</span>
            </button>
            {!canWriteDisk && (
              <button
                type="button"
                onClick={onConnectFolder}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Conectar pasta do HD</span>
              </button>
            )}
            {canWriteDisk && hasUnsyncedDrafts && (
              <button
                type="button"
                onClick={() => void onSyncDraftsToDisk()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Gravar rascunhos no HD</span>
              </button>
            )}
            {canWriteDisk && (
              <button
                type="button"
                onClick={() => void onReloadFromDisk()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                title="Recarregar arquivos .md da pasta notas de estudo no HD"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Sincronizar HD</span>
              </button>
            )}
            {notes.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={exportingZip}
                  onClick={() => void handleExportAllZip()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{exportingZip ? 'Gerando ZIP...' : 'Backup (.zip)'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingZip}
                  onClick={() => void handleBackupNotesToDrive()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:text-blue-700 dark:hover:text-blue-300 hover:border-blue-200 dark:hover:border-blue-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                  title="Enviar cópia .zip das notas para o Google Drive (opcional)"
                >
                  <Cloud className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Backup no Drive</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Google Keep Centered Quick Composer */}
        {viewTab !== 'trash' && viewTab !== 'archived' && (
          <div ref={composerRef} className="max-w-2xl mx-auto">
            {!composerOpen ? (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-4 py-3 shadow-xs hover:border-slate-300 dark:hover:border-slate-700 transition-colors">
                <button
                  type="button"
                  onClick={() => {
                    setCMode('note');
                    setCSubject(selectedSubject ?? '');
                    setComposerOpen(true);
                  }}
                  className="flex-1 text-left text-sm text-slate-500 dark:text-slate-400"
                >
                  Criar uma nota de estudo...
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCMode('checklist');
                    setCChecklist([]);
                    setCSubject(selectedSubject ?? '');
                    setComposerOpen(true);
                  }}
                  className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  title="Nova lista de revisão (checklist)"
                  aria-label="Nova lista de revisão"
                >
                  <CheckSquare className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleStartNewBoardDrawing}
                  className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
                  title="Nova nota com desenho / mesa digitalizadora"
                  aria-label="Nova nota com desenho"
                >
                  <PenTool className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div
                className={`rounded-xl border ${composerStyle.cardBg} ${composerStyle.cardBorder} p-4 shadow-sm space-y-3`}
              >
                {/* Title + Pin */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={cTitle}
                    onChange={(e) => setCTitle(e.target.value)}
                    placeholder="Título da nota ou tópico de estudo"
                    autoFocus
                    className="flex-1 bg-transparent text-base font-display font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setCPinned((p) => !p)}
                    className={`p-1.5 rounded-lg transition-colors ${
                      cPinned
                        ? 'text-slate-900 dark:text-slate-100 bg-black/5 dark:bg-white/10'
                        : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                    title={cPinned ? 'Desafixar' : 'Fixar no topo'}
                    aria-label={cPinned ? 'Desafixar' : 'Fixar no topo'}
                  >
                    {cPinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                  </button>
                </div>

                {/* Subject, Mastery & Review date row */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    list="study-subjects-datalist"
                    value={cSubject}
                    onChange={(e) => setCSubject(e.target.value)}
                    placeholder="Matéria / disciplina"
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
                  />
                  <select
                    value={cMastery}
                    onChange={(e) => setCMastery(e.target.value as StudyMasteryLevel)}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
                    aria-label="Nível de domínio"
                  >
                    <option value="to_review">Status: revisar</option>
                    <option value="learning">Status: estudando</option>
                    <option value="mastered">Status: dominado</option>
                  </select>
                  <input
                    type="date"
                    value={cReviewDate}
                    onChange={(e) => setCReviewDate(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
                    title="Data da próxima revisão"
                    aria-label="Data da próxima revisão"
                  />
                </div>

                {/* Body or Checklist */}
                {cMode === 'note' ? (
                  <textarea
                    value={cContent}
                    onChange={(e) => setCContent(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        void handleCommitComposer();
                      }
                    }}
                    rows={4}
                    placeholder="Anote resumos, fórmulas, conceitos-chave ou perguntas de revisão..."
                    className="w-full bg-transparent text-sm leading-relaxed text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-y focus:outline-none"
                  />
                ) : (
                  <div className="space-y-2">
                    {cChecklist.map((item) => (
                      <div key={item.id} className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setCChecklist((prev) =>
                              prev.map((i) =>
                                i.id === item.id ? { ...i, checked: !i.checked } : i
                              )
                            )
                          }
                          className="text-slate-500 dark:text-slate-400"
                        >
                          {item.checked ? (
                            <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                        <input
                          type="text"
                          value={item.text}
                          onChange={(e) =>
                            setCChecklist((prev) =>
                              prev.map((i) =>
                                i.id === item.id ? { ...i, text: e.target.value } : i
                              )
                            )
                          }
                          className={`flex-1 bg-transparent text-sm focus:outline-none ${
                            item.checked
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setCChecklist((prev) => prev.filter((i) => i.id !== item.id))
                          }
                          className="p-1 text-slate-400 hover:text-red-500"
                          aria-label="Remover item"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <div className="flex items-center gap-2 pt-1">
                      <Plus className="w-4 h-4 text-slate-400 shrink-0" />
                      <input
                        type="text"
                        value={cNewCheckText}
                        onChange={(e) => setCNewCheckText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && cNewCheckText.trim()) {
                            e.preventDefault();
                            setCChecklist((prev) => [
                              ...prev,
                              createChecklistItem(cNewCheckText.trim()),
                            ]);
                            setCNewCheckText('');
                          }
                        }}
                        placeholder="Adicionar item da lista (pressione Enter)"
                        className="flex-1 bg-transparent text-sm text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {/* Labels & Linked HD Files */}
                {(cLabels.length > 0 || cLinkedPaths.length > 0) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    {cLabels.map((lbl) => (
                      <span
                        key={lbl}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/5 dark:bg-white/10"
                      >
                        #{lbl}
                        <button
                          type="button"
                          onClick={() => setCLabels((prev) => prev.filter((x) => x !== lbl))}
                          className="hover:text-red-500"
                          aria-label={`Remover marcador ${lbl}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    {cLinkedPaths.map((p) => (
                      <span
                        key={p}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-700 dark:text-blue-300"
                      >
                        <Link2 className="w-3 h-3" />
                        <span className="max-w-[160px] truncate">{p.split('/').pop()}</span>
                        <button
                          type="button"
                          onClick={() => setCLinkedPaths((prev) => prev.filter((x) => x !== p))}
                          className="hover:text-red-500"
                          aria-label={`Desvincular ${p}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {/* Add label inline input */}
                <div className="flex items-center gap-2">
                  <Tag className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={cLabelInput}
                    onChange={(e) => setCLabelInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && cLabelInput.trim()) {
                        e.preventDefault();
                        const clean = cLabelInput.trim().replace(/^#/, '');
                        if (clean && !cLabels.includes(clean)) {
                          setCLabels((prev) => [...prev, clean]);
                        }
                        setCLabelInput('');
                      }
                    }}
                    placeholder="Adicionar marcador (ex: prova P1, fórmulas) + Enter"
                    className="flex-1 bg-transparent text-xs text-slate-700 dark:text-slate-300 placeholder:text-slate-400 focus:outline-none"
                  />
                </div>

                {/* Linked file picker drawer */}
                {cShowFilePicker && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 space-y-2">
                    <input
                      type="text"
                      value={cFileSearch}
                      onChange={(e) => setCFileSearch(e.target.value)}
                      placeholder="Buscar arquivo do HD para vincular (PDF, vídeo, DOCX...)"
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                    />
                    <div className="max-h-36 overflow-y-auto space-y-0.5">
                      {linkableFiles
                        .filter((f) =>
                          f.path.toLowerCase().includes(cFileSearch.trim().toLowerCase())
                        )
                        .slice(0, 12)
                        .map((f) => {
                          const linked = cLinkedPaths.includes(f.path);
                          return (
                            <button
                              key={f.path}
                              type="button"
                              onClick={() =>
                                setCLinkedPaths((prev) =>
                                  linked
                                    ? prev.filter((x) => x !== f.path)
                                    : [...prev, f.path]
                                )
                              }
                              className={`w-full flex items-center justify-between gap-2 px-2 py-1 text-xs rounded-md text-left ${
                                linked
                                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <span className="truncate">{f.path}</span>
                              {linked && <Check className="w-3.5 h-3.5 shrink-0" />}
                            </button>
                          );
                        })}
                      {linkableFiles.length === 0 && (
                        <p className="text-xs text-slate-400 px-2 py-1">
                          Conecte uma pasta com arquivos para vincular PDFs ou aulas.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Composer bottom bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/5 dark:border-white/10">
                  <div className="flex items-center gap-1 relative">
                    <button
                      type="button"
                      onClick={toggleComposerMode}
                      className={`p-1.5 rounded-lg text-xs inline-flex items-center gap-1 transition-colors ${
                        cMode === 'checklist'
                          ? 'bg-black/10 dark:bg-white/15 text-slate-900 dark:text-slate-100'
                          : 'text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                      title="Alternar entre texto e checklist"
                    >
                      <CheckSquare className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setCShowColorPicker((v) => !v)}
                      className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10"
                      title="Cor da nota"
                      aria-label="Escolher cor da nota"
                    >
                      <Palette className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setCShowFilePicker((v) => !v)}
                      className={`p-1.5 rounded-lg transition-colors ${
                        cShowFilePicker
                          ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                          : 'text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10'
                      }`}
                      title="Vincular arquivo do HD (PDF, vídeo, documento)"
                      aria-label="Vincular arquivo do HD"
                    >
                      <Link2 className="w-4 h-4" />
                    </button>

                    {cShowColorPicker && (
                      <div className="flex items-center gap-1.5 ml-1 px-2 py-1 rounded-lg bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                        {COLOR_ORDER.map((cKey) => (
                          <button
                            key={cKey}
                            type="button"
                            onClick={() => setCColor(cKey)}
                            className={`w-4 h-4 rounded-full border flex items-center justify-center ${COLOR_STYLES[cKey].swatch}`}
                            title={COLOR_STYLES[cKey].label}
                            aria-label={COLOR_STYLES[cKey].label}
                          >
                            {cColor === cKey && (
                              <Check className="w-2.5 h-2.5 text-slate-900 dark:text-white" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={resetComposer}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCommitComposer()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{canWriteDisk ? 'Salvar no HD' : 'Salvar nota'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Filter Toolbar: Tabs + Search + Subjects + Layout Switch */}
        <div className="space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Segmented view tabs */}
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 self-start overflow-x-auto max-w-full">
              {(
                [
                  { id: 'active', label: 'Notas', count: tabCounts.active },
                  { id: 'review', label: 'Revisar', count: tabCounts.review },
                  { id: 'archived', label: 'Arquivadas', count: tabCounts.archived },
                  { id: 'trash', label: 'Lixeira', count: tabCounts.trash },
                ] as { id: KeepViewTab; label: string; count: number }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    viewTab === tab.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 && (
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      {tab.count}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* Search + Grid/List toggle */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar em notas, matérias ou checklists..."
                  className="w-full pl-8 pr-8 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label="Limpar busca"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 shrink-0">
                <button
                  type="button"
                  onClick={() => setLayoutMode('grid')}
                  className={`p-1.5 rounded-md transition-colors ${
                    layoutMode === 'grid'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  title="Visualização em grade (Keep)"
                  aria-label="Visualização em grade"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('list')}
                  className={`p-1.5 rounded-md transition-colors ${
                    layoutMode === 'list'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  title="Visualização em lista"
                  aria-label="Visualização em lista"
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Dynamic Subjects filter bar (functional filter buttons, derived strictly from user notes) */}
          {subjects.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedSubject(null)}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  selectedSubject === null
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Todas as matérias
              </button>
              {subjects.map((subj) => {
                const active = selectedSubject === subj.name;
                return (
                  <button
                    key={subj.name}
                    type="button"
                    onClick={() => setSelectedSubject(active ? null : subj.name)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      active
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {subj.name}{' '}
                    <span className="text-[11px] opacity-60 tabular-nums">
                      {subj.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Notes Canvas */}
        {loading && notes.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 animate-pulse"
              />
            ))}
          </div>
        ) : filteredNotes.length === 0 ? (
          <div className="py-16 text-center max-w-md mx-auto">
            <StickyNote className="w-10 h-10 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
            <h2 className="font-display text-base font-semibold text-slate-800 dark:text-slate-200">
              {query || selectedSubject
                ? 'Nenhuma nota corresponde ao filtro'
                : viewTab === 'trash'
                  ? 'A lixeira de notas está vazia'
                  : viewTab === 'archived'
                    ? 'Nenhuma nota arquivada'
                    : viewTab === 'review'
                      ? 'Nenhuma nota pendente de revisão'
                      : 'Crie sua primeira nota de estudo'}
            </h2>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {canWriteDisk
                ? `Cada nota é gravada automaticamente como arquivo Markdown (.md) dentro de ${rootName}/${STUDY_NOTES_DIR_NAME}/ no seu HD.`
                : 'Conecte uma pasta local para salvar suas notas automaticamente em arquivos .md no seu computador.'}
            </p>
            {viewTab === 'active' && !query && !selectedSubject && (
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova nota de estudo</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-8">
            {pinnedNotes.length > 0 && (
              <section>
                <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
                  Fixadas ({pinnedNotes.length})
                </h2>
                <div
                  className={
                    layoutMode === 'grid'
                      ? 'columns-1 sm:columns-2 lg:columns-3 xl:columns-4 gap-4'
                      : 'max-w-2xl mx-auto space-y-3'
                  }
                >
                  {pinnedNotes.map(renderNoteCard)}
                </div>
              </section>
            )}

            {regularNotes.length > 0 && (
              <section>
                {pinnedNotes.length > 0 && (
                  <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
                    Outras ({regularNotes.length})
                  </h2>
                )}
                <div
                  className={
                    layoutMode === 'grid'
                      ? 'columns-1 sm:columns-2 lg:columns-3 xl:columns-4 gap-4'
                      : 'max-w-2xl mx-auto space-y-3'
                  }
                >
                  {regularNotes.map(renderNoteCard)}
                </div>
              </section>
            )}
          </div>
        )}

        <datalist id="study-subjects-datalist">
          {subjects.map((s) => (
            <option key={s.name} value={s.name} />
          ))}
        </datalist>
      </div>

      {/* Expanded Google Keep-style Edit Modal */}
      {editingNote && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[1px] p-4"
          onClick={() => void handleCloseEditModal()}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border ${editStyle.cardBg} ${editStyle.cardBorder} shadow-xl overflow-hidden`}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-black/5 dark:border-white/10">
              <input
                type="text"
                value={editingNote.title}
                onChange={(e) =>
                  patchEditingNote((prev) => ({ ...prev, title: e.target.value }))
                }
                placeholder="Título da nota"
                className="flex-1 bg-transparent font-display text-lg font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <div className="flex items-center gap-1 shrink-0">
                {!editingNote.trashed && (
                  <button
                    type="button"
                    onClick={() =>
                      patchEditingNote((prev) => ({ ...prev, pinned: !prev.pinned }))
                    }
                    className={`p-2 rounded-lg transition-colors ${
                      editingNote.pinned
                        ? 'bg-black/10 dark:bg-white/15 text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                    title={editingNote.pinned ? 'Desafixar' : 'Fixar no topo'}
                    aria-label={editingNote.pinned ? 'Desafixar' : 'Fixar no topo'}
                  >
                    {editingNote.pinned ? (
                      <PinOff className="w-4 h-4" />
                    ) : (
                      <Pin className="w-4 h-4" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleCloseEditModal()}
                  className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10"
                  aria-label="Fechar editor"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {/* Study Metadata Row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Matéria / disciplina
                  </label>
                  <input
                    type="text"
                    list="study-subjects-datalist"
                    value={editingNote.subject}
                    onChange={(e) =>
                      patchEditingNote((prev) => ({ ...prev, subject: e.target.value }))
                    }
                    placeholder="Ex.: direito, cálculo, Inglês"
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Nível de domínio
                  </label>
                  <select
                    value={editingNote.mastery}
                    onChange={(e) =>
                      patchEditingNote((prev) => ({
                        ...prev,
                        mastery: e.target.value as StudyMasteryLevel,
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
                  >
                    <option value="to_review">Revisar</option>
                    <option value="learning">Estudando</option>
                    <option value="mastered">Dominado</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                    Próxima revisão
                  </label>
                  <div className="relative">
                    <input
                      type="date"
                      value={editingNote.reviewDate ?? ''}
                      onChange={(e) =>
                        patchEditingNote((prev) => ({
                          ...prev,
                          reviewDate: e.target.value || undefined,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
                    />
                  </div>
                </div>
              </div>

              {/* Handwritten drawing preview inside modal */}
              {editingNote.drawings && editingNote.drawings.length > 0 && (
                <KeepDrawingThumbnail
                  pages={editingNote.drawings}
                  onClick={() => handleOpenBoardDrawingForNote(editingNote)}
                />
              )}

              {/* Note Content */}
              <div>
                <textarea
                  value={editingNote.content}
                  onChange={(e) =>
                    patchEditingNote((prev) => ({ ...prev, content: e.target.value }))
                  }
                  rows={editingNote.mode === 'checklist' ? 3 : 8}
                  placeholder="Escreva suas anotações, resumos ou explicações..."
                  className="w-full bg-transparent text-sm leading-relaxed text-slate-800 dark:text-slate-200 placeholder:text-slate-400 resize-y focus:outline-none"
                />
              </div>

              {/* Checklist Section */}
              {(editingNote.mode === 'checklist' || editingNote.checklist.length > 0) && (
                <div className="space-y-2 pt-2 border-t border-black/5 dark:border-white/10">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                    <span>Checklist de revisão</span>
                    <span className="tabular-nums">
                      {editingNote.checklist.filter((i) => i.checked).length}/
                      {editingNote.checklist.length}
                    </span>
                  </div>
                  {editingNote.checklist.map((item) => (
                    <div key={item.id} className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          patchEditingNote((prev) => ({
                            ...prev,
                            checklist: prev.checklist.map((i) =>
                              i.id === item.id ? { ...i, checked: !i.checked } : i
                            ),
                          }))
                        }
                        className="text-slate-500 dark:text-slate-400"
                      >
                        {item.checked ? (
                          <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                      <input
                        type="text"
                        value={item.text}
                        onChange={(e) =>
                          patchEditingNote((prev) => ({
                            ...prev,
                            checklist: prev.checklist.map((i) =>
                              i.id === item.id ? { ...i, text: e.target.value } : i
                            ),
                          }))
                        }
                        className={`flex-1 bg-transparent text-sm focus:outline-none ${
                          item.checked
                            ? 'line-through text-slate-400 dark:text-slate-500'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          patchEditingNote((prev) => ({
                            ...prev,
                            checklist: prev.checklist.filter((i) => i.id !== item.id),
                          }))
                        }
                        className="p-1 text-slate-400 hover:text-red-500"
                        aria-label="Remover item"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 pt-1">
                    <Plus className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={editNewCheckText}
                      onChange={(e) => setEditNewCheckText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && editNewCheckText.trim()) {
                          e.preventDefault();
                          const nextItem = createChecklistItem(editNewCheckText.trim());
                          patchEditingNote((prev) => ({
                            ...prev,
                            mode: 'checklist',
                            checklist: [...prev.checklist, nextItem],
                          }));
                          setEditNewCheckText('');
                        }
                      }}
                      placeholder="Novo tópico de revisão (Enter para adicionar)"
                      className="flex-1 bg-transparent text-sm text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Labels Section */}
              <div className="space-y-2 pt-2 border-t border-black/5 dark:border-white/10">
                <div className="flex flex-wrap items-center gap-1.5">
                  {editingNote.labels.map((lbl) => (
                    <span
                      key={lbl}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-md bg-black/5 dark:bg-white/10 text-slate-700 dark:text-slate-200"
                    >
                      #{lbl}
                      <button
                        type="button"
                        onClick={() =>
                          patchEditingNote((prev) => ({
                            ...prev,
                            labels: prev.labels.filter((x) => x !== lbl),
                          }))
                        }
                        className="hover:text-red-500"
                        aria-label={`Remover marcador ${lbl}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <Tag className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={editLabelInput}
                    onChange={(e) => setEditLabelInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && editLabelInput.trim()) {
                        e.preventDefault();
                        const clean = editLabelInput.trim().replace(/^#/, '');
                        if (clean && !editingNote.labels.includes(clean)) {
                          patchEditingNote((prev) => ({
                            ...prev,
                            labels: [...prev.labels, clean],
                          }));
                        }
                        setEditLabelInput('');
                      }
                    }}
                    placeholder="Adicionar marcador + Enter"
                    className="flex-1 bg-transparent text-xs text-slate-700 dark:text-slate-300 placeholder:text-slate-400 focus:outline-none"
                  />
                </div>
              </div>

              {/* Linked HD Files Section */}
              {(editingNote.linkedPaths.length > 0 || editShowFilePicker) && (
                <div className="space-y-2 pt-2 border-t border-black/5 dark:border-white/10">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Arquivos vinculados no HD
                  </div>
                  {editingNote.linkedPaths.map((relPath) => {
                    const entry = entryByPath.get(relPath);
                    return (
                      <div
                        key={relPath}
                        className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg bg-black/5 dark:bg-white/5"
                      >
                        <button
                          type="button"
                          disabled={!entry}
                          onClick={() => {
                            if (entry) {
                              void handleCloseEditModal();
                              onOpenLinkedEntry(entry);
                            }
                          }}
                          className="flex items-center gap-1.5 min-w-0 flex-1 text-left text-blue-700 dark:text-blue-400 hover:underline disabled:text-slate-500 disabled:no-underline"
                        >
                          <Link2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{relPath}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            patchEditingNote((prev) => ({
                              ...prev,
                              linkedPaths: prev.linkedPaths.filter((p) => p !== relPath),
                            }))
                          }
                          className="p-0.5 text-slate-400 hover:text-red-500"
                          aria-label={`Remover vínculo ${relPath}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}

                  {editShowFilePicker && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 space-y-2">
                      <input
                        type="text"
                        value={editFileSearch}
                        onChange={(e) => setEditFileSearch(e.target.value)}
                        placeholder="Filtrar arquivos da pasta conectada..."
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                      />
                      <div className="max-h-36 overflow-y-auto space-y-0.5">
                        {linkableFiles
                          .filter((f) =>
                            f.path.toLowerCase().includes(editFileSearch.trim().toLowerCase())
                          )
                          .slice(0, 15)
                          .map((f) => {
                            const linked = editingNote.linkedPaths.includes(f.path);
                            return (
                              <button
                                key={f.path}
                                type="button"
                                onClick={() =>
                                  patchEditingNote((prev) => ({
                                    ...prev,
                                    linkedPaths: linked
                                      ? prev.linkedPaths.filter((x) => x !== f.path)
                                      : [...prev.linkedPaths, f.path],
                                  }))
                                }
                                className={`w-full flex items-center justify-between gap-2 px-2 py-1 text-xs rounded-md text-left ${
                                  linked
                                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                <span className="truncate">{f.path}</span>
                                {linked && <Check className="w-3.5 h-3.5 shrink-0" />}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Disk file metadata line */}
              <div className="pt-2 text-[11px] font-mono text-slate-400 dark:text-slate-500 flex flex-wrap items-center justify-between gap-2">
                <span className="truncate">
                  {STUDY_NOTES_DIR_NAME}/{editingNote.fileName}
                </span>
                <span className="tabular-nums">
                  Editada em {formatDate(editingNote.updatedAt)}
                </span>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    patchEditingNote((prev) => ({
                      ...prev,
                      mode: prev.mode === 'checklist' ? 'note' : 'checklist',
                    }))
                  }
                  className={`p-1.5 rounded-lg transition-colors ${
                    editingNote.mode === 'checklist'
                      ? 'bg-black/10 dark:bg-white/15 text-slate-900 dark:text-slate-100'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                  title="Mostrar/ocultar checklist de revisão"
                  aria-label="Alternar checklist"
                >
                  <CheckSquare className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenBoardDrawingForNote(editingNote)}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Desenhar / escrever à mão com mesa digitalizadora"
                  aria-label="Desenhar com mesa digitalizadora"
                >
                  <PenTool className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setEditShowColorPicker((v) => !v)}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Alterar cor"
                  aria-label="Alterar cor"
                >
                  <Palette className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setEditShowFilePicker((v) => !v)}
                  className={`p-1.5 rounded-lg transition-colors ${
                    editShowFilePicker
                      ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                  title="Vincular arquivo do HD"
                  aria-label="Vincular arquivo do HD"
                >
                  <Link2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => handleDownloadSingleNote(editingNote)}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Baixar cópia (.md)"
                  aria-label="Baixar cópia em Markdown"
                >
                  <Download className="w-4 h-4" />
                </button>

                {editShowColorPicker && (
                  <div className="flex items-center gap-1.5 ml-1 px-2 py-1 rounded-lg bg-white/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                    {COLOR_ORDER.map((cKey) => (
                      <button
                        key={cKey}
                        type="button"
                        onClick={() =>
                          patchEditingNote((prev) => ({ ...prev, color: cKey }))
                        }
                        className={`w-4 h-4 rounded-full border flex items-center justify-center ${COLOR_STYLES[cKey].swatch}`}
                        title={COLOR_STYLES[cKey].label}
                        aria-label={COLOR_STYLES[cKey].label}
                      >
                        {editingNote.color === cKey && (
                          <Check className="w-2.5 h-2.5 text-slate-900 dark:text-white" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {savingNoteIds.has(editingNote.id)
                    ? 'Gravando no HD...'
                    : editDirty
                      ? 'Alterações pendentes...'
                      : canWriteDisk
                        ? 'Salvo no HD'
                        : 'Salvo no cache'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCloseEditModal()}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                >
                  Concluir
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Google Keep Drawing Studio overlay (from full board) */}
      {boardDrawingSession && (
        <KeepDrawingCanvas
          key={`board-draw-${boardDrawingSession.note.id}`}
          pages={boardDrawingSession.note.drawings ?? []}
          noteTitle={boardDrawingSession.note.title}
          startFullscreen
          onChangePages={handleBoardDrawingChange}
          onClose={handleCloseBoardDrawing}
        />
      )}
    </div>
  );
});
