import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Calendar,
  Check,
  CheckSquare,
  Copy,
  Download,
  FileText,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  Link2,
  List,
  Palette,
  PenTool,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Save,
  Search,
  Square,
  StickyNote,
  Tag,
  Trash2,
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
  createBlankDrawingPage,
  KeepDrawingCanvas,
  KeepDrawingThumbnail,
} from './KeepDrawingCanvas';
import {
  buildStudyNoteFileName,
  createStudyNoteMarkdownBlob,
  STUDY_NOTES_DIR_NAME,
} from '../services/studyNotesFs';
import { downloadBlobAsFile } from '../services/fileSystem';
import { formatDate } from '../utils/fileHelpers';

export interface IncomingPdfQuote {
  id: number;
  text: string;
  pageNumber: number;
}

interface KeepNotesSidePanelProps {
  activePdfEntry: LocalEntry | null;
  rootName: string | null;
  permissionMode: PermissionMode;
  notes: StudyNote[];
  savingNoteIds: Set<string>;
  incomingQuote?: IncomingPdfQuote | null;
  onClearIncomingQuote?: () => void;
  onCreateNote: (note: StudyNote) => Promise<void>;
  onUpdateNote: (note: StudyNote, previousFileName?: string) => Promise<void>;
  onDeleteNotePermanently: (note: StudyNote) => Promise<void>;
  onConnectFolder?: () => void;
  onClose?: () => void;
}

type KeepViewTab = 'active' | 'review' | 'archived' | 'trash';
type KeepScope = 'pdf' | 'all';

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
    cardBg: 'bg-amber-50/90 dark:bg-amber-950/35',
    cardBorder: 'border-amber-200/90 dark:border-amber-800/60',
    swatch: 'bg-amber-200 dark:bg-amber-700 border-amber-300 dark:border-amber-600',
  },
  emerald: {
    label: 'Esmeralda',
    cardBg: 'bg-emerald-50/85 dark:bg-emerald-950/30',
    cardBorder: 'border-emerald-200/90 dark:border-emerald-800/60',
    swatch: 'bg-emerald-200 dark:bg-emerald-700 border-emerald-300 dark:border-emerald-600',
  },
  sky: {
    label: 'Azul',
    cardBg: 'bg-sky-50/90 dark:bg-sky-950/35',
    cardBorder: 'border-sky-200/90 dark:border-sky-800/60',
    swatch: 'bg-sky-200 dark:bg-sky-700 border-sky-300 dark:border-sky-600',
  },
  violet: {
    label: 'Violeta',
    cardBg: 'bg-violet-50/85 dark:bg-violet-950/35',
    cardBorder: 'border-violet-200/90 dark:border-violet-800/60',
    swatch: 'bg-violet-200 dark:bg-violet-700 border-violet-300 dark:border-violet-600',
  },
  rose: {
    label: 'Rosa',
    cardBg: 'bg-rose-50/85 dark:bg-rose-950/35',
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

export const KeepNotesSidePanel = memo(function KeepNotesSidePanel({
  activePdfEntry,
  rootName,
  permissionMode,
  notes,
  savingNoteIds,
  incomingQuote,
  onClearIncomingQuote,
  onCreateNote,
  onUpdateNote,
  onDeleteNotePermanently,
  onConnectFolder,
  onClose,
}: KeepNotesSidePanelProps) {
  const canWriteDisk = permissionMode === 'granted' && Boolean(rootName);
  const activePdfPath = activePdfEntry?.path ?? null;

  const [scope, setScope] = useState<KeepScope>(activePdfPath ? 'pdf' : 'all');
  const [viewTab, setViewTab] = useState<KeepViewTab>('active');
  const [layoutMode, setLayoutMode] = useState<'list' | 'grid'>('list');
  const [query, setQuery] = useState('');
  const [colorPopoverNoteId, setColorPopoverNoteId] = useState<string | null>(null);

  // Quick Keep composer state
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
  const [cLinkActivePdf, setCLinkActivePdf] = useState(true);
  const composerRef = useRef<HTMLDivElement>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement>(null);

  // Inline focused editor state (edits inside the right panel without blocking the PDF!)
  const [editingNote, setEditingNote] = useState<StudyNote | null>(null);
  const [editingOriginalFileName, setEditingOriginalFileName] = useState<string>('');
  const [editLabelInput, setEditLabelInput] = useState('');
  const [editNewCheckText, setEditNewCheckText] = useState('');
  const [editColorOpen, setEditColorOpen] = useState(false);
  const editDirtyRef = useRef(false);
  const editAutoSaveTimerRef = useRef<number | null>(null);
  const lastHandledQuoteIdRef = useRef<number | null>(null);

  // Active Google Keep handwriting/drawing session inside right panel (or fullscreen)
  const [drawingSession, setDrawingSession] = useState<{
    note: StudyNote;
    originalFileName: string;
    isNew: boolean;
  } | null>(null);
  const drawingSaveTimerRef = useRef<number | null>(null);

  const persistDrawingSession = useCallback(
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
        setDrawingSession((curr) =>
          curr && curr.note.id === updatedNote.id
            ? { ...curr, note: updatedNote, isNew: false }
            : curr
        );
      } else {
        await onUpdateNote(updatedNote, session.originalFileName);
        setDrawingSession((curr) =>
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

  const handleOpenDrawingForNewNote = useCallback(() => {
    const now = Date.now();
    const id = `note-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const defaultTitle = activePdfEntry
      ? `Desenho — ${activePdfEntry.name.replace(/\.pdf$/i, '')}`
      : 'Anotação manuscrita';
    const draftNote: StudyNote = {
      id,
      fileName: buildStudyNoteFileName(defaultTitle, id),
      title: defaultTitle,
      content: '',
      mode: 'note',
      checklist: [],
      drawings: [createBlankDrawingPage('ruled')],
      color: 'default',
      pinned: false,
      archived: false,
      trashed: false,
      subject: '',
      labels: [],
      mastery: 'learning',
      linkedPaths: activePdfPath ? [activePdfPath] : [],
      createdAt: now,
      updatedAt: now,
    };
    setComposerOpen(false);
    setDrawingSession({
      note: draftNote,
      originalFileName: draftNote.fileName,
      isNew: true,
    });
  }, [activePdfEntry, activePdfPath]);

  const handleOpenDrawingForExistingNote = useCallback((note: StudyNote) => {
    const existingPages =
      note.drawings && note.drawings.length > 0
        ? note.drawings
        : [createBlankDrawingPage('ruled')];
    setDrawingSession({
      note: { ...note, drawings: existingPages },
      originalFileName: note.fileName,
      isNew: false,
    });
  }, []);

  const handleDrawingPagesChange = useCallback(
    (nextPages: KeepDrawingPage[]) => {
      setDrawingSession((curr) => {
        if (!curr) return curr;
        const nextSession = {
          ...curr,
          note: { ...curr.note, drawings: nextPages, updatedAt: Date.now() },
        };
        if (drawingSaveTimerRef.current !== null) {
          window.clearTimeout(drawingSaveTimerRef.current);
        }
        drawingSaveTimerRef.current = window.setTimeout(() => {
          drawingSaveTimerRef.current = null;
          void persistDrawingSession(nextSession, nextPages);
        }, 700);
        return nextSession;
      });
    },
    [persistDrawingSession]
  );

  const handleCloseDrawingSession = useCallback(
    (finalPages: KeepDrawingPage[]) => {
      if (drawingSaveTimerRef.current !== null) {
        window.clearTimeout(drawingSaveTimerRef.current);
        drawingSaveTimerRef.current = null;
      }
      const current = drawingSession;
      setDrawingSession(null);
      if (current) {
        void persistDrawingSession(current, finalPages);
      }
    },
    [drawingSession, persistDrawingSession]
  );

  // When activePdfPath changes, keep scope aligned cleanly
  useEffect(() => {
    if (!activePdfPath) {
      setScope('all');
    } else {
      setCLinkActivePdf(true);
    }
  }, [activePdfPath]);

  // Close color popover on outside click
  useEffect(() => {
    if (!colorPopoverNoteId && !editColorOpen) return;
    const handler = () => {
      setColorPopoverNoteId(null);
      setEditColorOpen(false);
    };
    window.addEventListener('click', handler);
    return () => window.removeEventListener('click', handler);
  }, [colorPopoverNoteId, editColorOpen]);

  const flushEditingNote = useCallback(
    async (noteToSave: StudyNote | null, prevFileName: string) => {
      if (editAutoSaveTimerRef.current !== null) {
        window.clearTimeout(editAutoSaveTimerRef.current);
        editAutoSaveTimerRef.current = null;
      }
      if (!noteToSave || !editDirtyRef.current) return;
      editDirtyRef.current = false;
      const updated: StudyNote = {
        ...noteToSave,
        updatedAt: Date.now(),
      };
      await onUpdateNote(updated, prevFileName);
      setEditingOriginalFileName(updated.fileName);
    },
    [onUpdateNote]
  );

  const patchEditingNote = useCallback(
    (updater: (prev: StudyNote) => StudyNote, immediate = false) => {
      setEditingNote((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        editDirtyRef.current = true;
        if (editAutoSaveTimerRef.current !== null) {
          window.clearTimeout(editAutoSaveTimerRef.current);
        }
        if (immediate) {
          void flushEditingNote(next, editingOriginalFileName);
        } else {
          editAutoSaveTimerRef.current = window.setTimeout(() => {
            void flushEditingNote(next, editingOriginalFileName);
          }, 550);
        }
        return next;
      });
    },
    [editingOriginalFileName, flushEditingNote]
  );

  const handleCloseInlineEditor = useCallback(async () => {
    if (editingNote && editDirtyRef.current) {
      await flushEditingNote(editingNote, editingOriginalFileName);
    }
    setEditingNote(null);
    setEditLabelInput('');
    setEditNewCheckText('');
    setEditColorOpen(false);
  }, [editingNote, editingOriginalFileName, flushEditingNote]);

  // Ctrl+S shortcut inside inline editor
  useEffect(() => {
    if (!editingNote) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void flushEditingNote(editingNote, editingOriginalFileName);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingNote, editingOriginalFileName, flushEditingNote]);

  // Handle incoming PDF text quote from PdfEditor floating selection bar
  useEffect(() => {
    if (!incomingQuote || incomingQuote.id === lastHandledQuoteIdRef.current) return;
    lastHandledQuoteIdRef.current = incomingQuote.id;

    const cleanText = incomingQuote.text.trim().replace(/\s+/g, ' ');
    const formattedQuote = `> "${cleanText}" (pág. ${incomingQuote.pageNumber})`;

    if (editingNote) {
      if (editingNote.mode === 'checklist') {
        patchEditingNote((prev) => ({
          ...prev,
          checklist: [
            ...prev.checklist,
            createChecklistItem(`"${cleanText}" (pág. ${incomingQuote.pageNumber})`),
          ],
          linkedPaths:
            activePdfPath && !prev.linkedPaths.includes(activePdfPath)
              ? [...prev.linkedPaths, activePdfPath]
              : prev.linkedPaths,
        }));
      } else {
        patchEditingNote((prev) => ({
          ...prev,
          content: prev.content.trim()
            ? `${prev.content.trimEnd()}\n\n${formattedQuote}\n`
            : `${formattedQuote}\n`,
          linkedPaths:
            activePdfPath && !prev.linkedPaths.includes(activePdfPath)
              ? [...prev.linkedPaths, activePdfPath]
              : prev.linkedPaths,
        }));
      }
    } else {
      if (viewTab === 'trash' || viewTab === 'archived') {
        setViewTab('active');
      }
      setComposerOpen(true);
      setCLinkActivePdf(true);
      if (cMode === 'checklist') {
        setCChecklist((prev) => [
          ...prev,
          createChecklistItem(`"${cleanText}" (pág. ${incomingQuote.pageNumber})`),
        ]);
      } else {
        setCContent((prev) =>
          prev.trim()
            ? `${prev.trimEnd()}\n\n${formattedQuote}\n`
            : `${formattedQuote}\n`
        );
      }
      window.setTimeout(() => {
        composerTextareaRef.current?.focus();
      }, 40);
    }

    onClearIncomingQuote?.();
  }, [
    incomingQuote,
    editingNote,
    activePdfPath,
    viewTab,
    cMode,
    patchEditingNote,
    onClearIncomingQuote,
  ]);

  const resetComposer = useCallback(() => {
    setComposerOpen(false);
    setCTitle('');
    setCContent('');
    setCMode('note');
    setCChecklist([]);
    setCNewCheckText('');
    setCSubject('');
    setCLabelInput('');
    setCLabels([]);
    setCColor('default');
    setCPinned(false);
    setCMastery('learning');
    setCReviewDate('');
    setCLinkActivePdf(true);
  }, []);

  const handleCommitComposer = useCallback(async () => {
    const trimmedTitle = cTitle.trim();
    const trimmedContent = cContent.trim();
    const pendingCheckItem = cNewCheckText.trim()
      ? [createChecklistItem(cNewCheckText.trim())]
      : [];
    const finalChecklist = [...cChecklist.filter((i) => i.text.trim()), ...pendingCheckItem];

    if (!trimmedTitle && !trimmedContent && finalChecklist.length === 0) {
      resetComposer();
      return;
    }

    const now = Date.now();
    const id = `note-${now}-${Math.random().toString(36).slice(2, 7)}`;
    const pendingLabel = cLabelInput.trim().replace(/^#/, '');
    const finalLabels =
      pendingLabel && !cLabels.includes(pendingLabel)
        ? [...cLabels, pendingLabel]
        : cLabels;

    const linkedPaths =
      activePdfPath && cLinkActivePdf ? [activePdfPath] : [];

    const newNote: StudyNote = {
      id,
      fileName: buildStudyNoteFileName(trimmedTitle || 'nota-de-estudo', id),
      title: trimmedTitle,
      content: trimmedContent,
      mode: finalChecklist.length > 0 ? 'checklist' : cMode,
      checklist: finalChecklist,
      color: cColor,
      pinned: cPinned,
      archived: false,
      trashed: false,
      subject: cSubject.trim(),
      labels: finalLabels,
      mastery: cMastery,
      reviewDate: cReviewDate || undefined,
      linkedPaths,
      createdAt: now,
      updatedAt: now,
    };

    resetComposer();
    await onCreateNote(newNote);
  }, [
    cTitle,
    cContent,
    cNewCheckText,
    cChecklist,
    cLabelInput,
    cLabels,
    cMode,
    cColor,
    cPinned,
    cSubject,
    cMastery,
    cReviewDate,
    cLinkActivePdf,
    activePdfPath,
    resetComposer,
    onCreateNote,
  ]);

  // Auto-commit composer on outside click (classic Google Keep feel)
  useEffect(() => {
    if (!composerOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (composerRef.current && !composerRef.current.contains(e.target as Node)) {
        void handleCommitComposer();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [composerOpen, handleCommitComposer]);

  const linkedToActivePdfCount = useMemo(() => {
    if (!activePdfPath) return 0;
    return notes.filter(
      (n) => !n.trashed && !n.archived && n.linkedPaths.includes(activePdfPath)
    ).length;
  }, [notes, activePdfPath]);

  const subjects = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) {
      if (n.subject.trim()) set.add(n.subject.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [notes]);

  const scopedNotes = useMemo(() => {
    if (scope === 'pdf' && activePdfPath) {
      return notes.filter((n) => n.linkedPaths.includes(activePdfPath));
    }
    return notes;
  }, [notes, scope, activePdfPath]);

  const tabCounts = useMemo(() => {
    let active = 0;
    let review = 0;
    let archived = 0;
    let trash = 0;
    for (const n of scopedNotes) {
      if (n.trashed) trash++;
      else if (n.archived) archived++;
      else {
        active++;
        if (isDueForReview(n)) review++;
      }
    }
    return { active, review, archived, trash };
  }, [scopedNotes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scopedNotes.filter((n) => {
      if (viewTab === 'trash') {
        if (!n.trashed) return false;
      } else if (viewTab === 'archived') {
        if (n.trashed || !n.archived) return false;
      } else if (viewTab === 'review') {
        if (!isDueForReview(n)) return false;
      } else {
        if (n.trashed || n.archived) return false;
      }

      if (!q) return true;
      const hay = [
        n.title,
        n.content,
        n.subject,
        ...n.labels,
        ...n.checklist.map((c) => c.text),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [scopedNotes, viewTab, query]);

  const pinnedNotes = useMemo(
    () =>
      filteredNotes
        .filter((n) => n.pinned)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [filteredNotes]
  );

  const otherNotes = useMemo(
    () =>
      filteredNotes
        .filter((n) => !n.pinned)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [filteredNotes]
  );

  const handleOpenInlineEditor = useCallback(
    async (note: StudyNote) => {
      if (editingNote && editDirtyRef.current) {
        await flushEditingNote(editingNote, editingOriginalFileName);
      }
      setEditingNote({ ...note, checklist: note.checklist.map((i) => ({ ...i })) });
      setEditingOriginalFileName(note.fileName);
      editDirtyRef.current = false;
      setEditLabelInput('');
      setEditNewCheckText('');
      setEditColorOpen(false);
    },
    [editingNote, editingOriginalFileName, flushEditingNote]
  );

  const handleToggleCardChecklist = useCallback(
    (note: StudyNote, itemId: string) => {
      const next: StudyNote = {
        ...note,
        checklist: note.checklist.map((i) =>
          i.id === itemId ? { ...i, checked: !i.checked } : i
        ),
        updatedAt: Date.now(),
      };
      void onUpdateNote(next, note.fileName);
    },
    [onUpdateNote]
  );

  const handleDuplicateNote = useCallback(
    async (note: StudyNote) => {
      const now = Date.now();
      const id = `note-${now}-${Math.random().toString(36).slice(2, 7)}`;
      const copyTitle = note.title ? `${note.title} (cópia)` : 'Cópia da nota';
      const copy: StudyNote = {
        ...note,
        id,
        fileName: buildStudyNoteFileName(copyTitle, id),
        title: copyTitle,
        pinned: false,
        archived: false,
        trashed: false,
        checklist: note.checklist.map((i, idx) => ({
          ...i,
          id: `item-${now}-${idx}`,
        })),
        createdAt: now,
        updatedAt: now,
      };
      await onCreateNote(copy);
    },
    [onCreateNote]
  );

  const handleDownloadNoteMd = useCallback((note: StudyNote) => {
    const blob = createStudyNoteMarkdownBlob(note);
    downloadBlobAsFile(blob, note.fileName || `${note.id}.md`);
  }, []);

  const renderNoteCard = (note: StudyNote) => {
    const style = COLOR_STYLES[note.color] ?? COLOR_STYLES.default;
    const mastery = MASTERY_META[note.mastery] ?? MASTERY_META.learning;
    const isSaving = savingNoteIds.has(note.id);
    const unchecked = note.checklist.filter((c) => !c.checked);
    const checked = note.checklist.filter((c) => c.checked);
    const isLinkedToThisPdf = Boolean(
      activePdfPath && note.linkedPaths.includes(activePdfPath)
    );

    return (
      <article
        key={note.id}
        onClick={() => void handleOpenInlineEditor(note)}
        className={`group relative rounded-xl border ${style.cardBg} ${style.cardBorder} p-3.5 transition-all hover:shadow-md cursor-pointer flex flex-col`}
      >
        {/* Top row: Subject / Mastery + Pin */}
        <div className="flex items-start justify-between gap-2 mb-1">
          <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
            {note.subject && (
              <span className="font-semibold text-slate-700 dark:text-slate-300 truncate max-w-[140px]">
                {note.subject}
              </span>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onUpdateNote(
                  { ...note, mastery: mastery.next, updatedAt: Date.now() },
                  note.fileName
                );
              }}
              className={`font-medium hover:underline ${mastery.textClass}`}
              title="Clique para alternar domínio (Revisar → Estudando → Dominado)"
            >
              {mastery.label}
            </button>
            {note.reviewDate && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                <Calendar className="w-2.5 h-2.5" />
                {note.reviewDate}
              </span>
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
              className={`p-1 rounded-md transition-opacity shrink-0 ${
                note.pinned
                  ? 'text-slate-900 dark:text-slate-100 opacity-100'
                  : 'text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 opacity-70 sm:opacity-0 sm:group-hover:opacity-100'
              }`}
              title={note.pinned ? 'Desafixar' : 'Fixar no topo'}
              aria-label={note.pinned ? 'Desafixar nota' : 'Fixar nota'}
            >
              {note.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {/* Title */}
        {note.title && (
          <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100 leading-snug break-words">
            {note.title}
          </h3>
        )}

        {/* Handwritten Drawing Preview Thumbnail */}
        {note.drawings && note.drawings.length > 0 && (
          <div className="mt-2">
            <KeepDrawingThumbnail
              pages={note.drawings}
              compact
              onClick={(e) => {
                e.stopPropagation();
                handleOpenDrawingForExistingNote(note);
              }}
            />
          </div>
        )}

        {/* Body */}
        {note.content && (
          <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words line-clamp-6">
            {note.content}
          </p>
        )}

        {/* Interactive Checklist */}
        {note.checklist.length > 0 && (
          <div className="mt-2 space-y-1">
            {unchecked.slice(0, 6).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleCardChecklist(note, item.id);
                }}
                className="w-full flex items-start gap-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
              >
                <Square className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400" />
                <span className="break-words">{item.text}</span>
              </button>
            ))}
            {unchecked.length > 6 && (
              <div className="text-[11px] text-slate-400 pl-5">
                + {unchecked.length - 6} itens pendentes
              </div>
            )}
            {checked.length > 0 && (
              <div className="pt-1 border-t border-black/5 dark:border-white/10 space-y-1">
                {checked.slice(0, 2).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleCardChecklist(note, item.id);
                    }}
                    className="w-full flex items-start gap-2 text-left text-xs text-slate-400 dark:text-slate-500 line-through"
                  >
                    <CheckSquare className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-600/80 dark:text-emerald-400/80" />
                    <span className="break-words">{item.text}</span>
                  </button>
                ))}
                {checked.length > 2 && (
                  <div className="text-[11px] text-slate-400 pl-5">
                    + {checked.length - 2} concluídos
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Linked badge + labels */}
        {(note.labels.length > 0 || (scope === 'all' && isLinkedToThisPdf)) && (
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {scope === 'all' && isLinkedToThisPdf && (
              <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium">
                <Link2 className="w-3 h-3" />
                Este PDF
              </span>
            )}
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

        {/* Footer actions */}
        <div className="mt-2.5 pt-2 border-t border-black/5 dark:border-white/5 flex items-center justify-between gap-1">
          <div className="flex items-center gap-0.5 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
            {note.trashed ? (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onUpdateNote(
                      { ...note, trashed: false, updatedAt: Date.now() },
                      note.fileName
                    );
                  }}
                  className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Restaurar nota"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onDeleteNotePermanently(note);
                  }}
                  className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-500/10"
                  title="Excluir permanentemente"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <>
                <div className="relative">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setColorPopoverNoteId((curr) => (curr === note.id ? null : note.id));
                    }}
                    className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                    title="Alterar cor"
                  >
                    <Palette className="w-3.5 h-3.5" />
                  </button>
                  {colorPopoverNoteId === note.id && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute left-0 bottom-8 z-30 flex items-center gap-1.5 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg"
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
                        >
                          {note.color === cKey && (
                            <Check className="w-3 h-3 text-slate-900 dark:text-white" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {activePdfPath && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextLinked = isLinkedToThisPdf
                        ? note.linkedPaths.filter((p) => p !== activePdfPath)
                        : [...note.linkedPaths, activePdfPath];
                      void onUpdateNote(
                        { ...note, linkedPaths: nextLinked, updatedAt: Date.now() },
                        note.fileName
                      );
                    }}
                    className={`p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 ${
                      isLinkedToThisPdf
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                    title={
                      isLinkedToThisPdf
                        ? 'Desvincular deste PDF'
                        : 'Vincular a este PDF'
                    }
                  >
                    <Link2 className="w-3.5 h-3.5" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDuplicateNote(note);
                  }}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Duplicar nota"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDownloadNoteMd(note);
                  }}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Baixar nota (.md)"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onUpdateNote(
                      {
                        ...note,
                        archived: !note.archived,
                        pinned: note.archived ? note.pinned : false,
                        updatedAt: Date.now(),
                      },
                      note.fileName
                    );
                  }}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/10"
                  title={note.archived ? 'Desarquivar' : 'Arquivar'}
                >
                  {note.archived ? (
                    <ArchiveRestore className="w-3.5 h-3.5" />
                  ) : (
                    <Archive className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onUpdateNote(
                      {
                        ...note,
                        trashed: true,
                        pinned: false,
                        updatedAt: Date.now(),
                      },
                      note.fileName
                    );
                  }}
                  className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10"
                  title="Mover para a lixeira"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 tabular-nums truncate">
            {isSaving
              ? 'Salvando...'
              : note.checklist.length > 0
                ? `${checked.length}/${note.checklist.length}`
                : ''}
          </span>
        </div>
      </article>
    );
  };

  const composerStyle = COLOR_STYLES[cColor] ?? COLOR_STYLES.default;
  const editStyle = editingNote
    ? COLOR_STYLES[editingNote.color] ?? COLOR_STYLES.default
    : COLOR_STYLES.default;

  return (
    <aside className="flex flex-col h-full min-h-0 bg-slate-50/70 dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800">
      {/* Keep Panel Header */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-amber-100 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <StickyNote className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs font-display font-bold text-slate-900 dark:text-slate-100 truncate">
                Notas Keep
              </h2>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1">
                <HardDrive className="w-2.5 h-2.5 shrink-0 text-blue-500" />
                {canWriteDisk
                  ? `${rootName}/${STUDY_NOTES_DIR_NAME}/`
                  : 'Cache local · exporte .md ou conecte o HD'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!canWriteDisk && onConnectFolder && (
              <button
                type="button"
                onClick={onConnectFolder}
                className="p-1.5 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50"
                title="Conectar pasta do HD para salvar notas diretamente em .md"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setLayoutMode((m) => (m === 'list' ? 'grid' : 'list'))}
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
              title={layoutMode === 'list' ? 'Visualização em 2 colunas' : 'Visualização em lista'}
              aria-label="Alternar layout das notas"
            >
              {layoutMode === 'list' ? (
                <LayoutGrid className="w-3.5 h-3.5" />
              ) : (
                <List className="w-3.5 h-3.5" />
              )}
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                title="Fechar painel Notas Keep"
                aria-label="Fechar painel Notas Keep"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scope switcher when a PDF is active */}
        {activePdfEntry && !editingNote && !drawingSession && (
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setScope('pdf')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors ${
                  scope === 'pdf'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <FileText className="w-3 h-3 text-red-500" />
                <span>Deste PDF</span>
                <span className="font-mono tabular-nums opacity-75">
                  ({linkedToActivePdfCount})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors ${
                  scope === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <span>Todas</span>
                <span className="font-mono tabular-nums opacity-75">
                  ({notes.filter((n) => !n.trashed && !n.archived).length})
                </span>
              </button>
            </div>
            <span
              className="text-[10px] text-slate-400 dark:text-slate-500 truncate max-w-[140px]"
              title={activePdfEntry.name}
            >
              {activePdfEntry.name}
            </span>
          </div>
        )}
      </div>

      {/* Active Handwriting / Drawing Canvas (replaces Keep panel cleanly beside the PDF, or expands fullscreen!) */}
      {drawingSession ? (
        <KeepDrawingCanvas
          key={`keep-draw-${drawingSession.note.id}`}
          pages={drawingSession.note.drawings ?? []}
          noteTitle={drawingSession.note.title}
          onChangePages={handleDrawingPagesChange}
          onClose={handleCloseDrawingSession}
        />
      ) : editingNote ? (
        <div
          className={`flex-1 flex flex-col min-h-0 ${editStyle.cardBg} transition-colors`}
        >
          {/* Inline editor top bar */}
          <div className="px-3.5 py-2 border-b border-black/5 dark:border-white/10 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCloseInlineEditor()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Voltar às notas</span>
            </button>

            <div className="flex items-center gap-1">
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mr-1">
                {savingNoteIds.has(editingNote.id) ? 'Salvando...' : 'Salvo'}
              </span>

              <button
                type="button"
                onClick={() =>
                  patchEditingNote((prev) => ({ ...prev, pinned: !prev.pinned }), true)
                }
                className={`p-1.5 rounded-lg transition-colors ${
                  editingNote.pinned
                    ? 'bg-black/10 dark:bg-white/15 text-slate-900 dark:text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/10'
                }`}
                title={editingNote.pinned ? 'Desafixar' : 'Fixar'}
              >
                {editingNote.pinned ? (
                  <PinOff className="w-3.5 h-3.5" />
                ) : (
                  <Pin className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  void flushEditingNote(editingNote, editingOriginalFileName)
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90"
                title="Salvar agora (Ctrl+S)"
              >
                <Save className="w-3 h-3" />
                <span>Salvar</span>
              </button>
            </div>
          </div>

          {/* Inline editor body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <input
              type="text"
              value={editingNote.title}
              onChange={(e) =>
                patchEditingNote((prev) => ({ ...prev, title: e.target.value }))
              }
              placeholder="Título da nota"
              className="w-full bg-transparent font-display text-base font-bold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />

            {/* Subject / Mastery / Review Date */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                list="keep-side-subjects-list"
                value={editingNote.subject}
                onChange={(e) =>
                  patchEditingNote((prev) => ({ ...prev, subject: e.target.value }))
                }
                placeholder="Matéria"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
              />
              <select
                value={editingNote.mastery}
                onChange={(e) =>
                  patchEditingNote((prev) => ({
                    ...prev,
                    mastery: e.target.value as StudyMasteryLevel,
                  }))
                }
                className="px-2.5 py-1.5 text-xs rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
              >
                <option value="to_review">Revisar</option>
                <option value="learning">Estudando</option>
                <option value="mastered">Dominado</option>
              </select>
              <input
                type="date"
                value={editingNote.reviewDate ?? ''}
                onChange={(e) =>
                  patchEditingNote((prev) => ({
                    ...prev,
                    reviewDate: e.target.value || undefined,
                  }))
                }
                className="px-2 py-1.5 text-xs font-mono rounded-lg border border-black/10 dark:border-white/10 bg-white/70 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
                title="Data de revisão"
              />
            </div>

            {/* Handwritten drawing preview inside inline editor */}
            {editingNote.drawings && editingNote.drawings.length > 0 && (
              <KeepDrawingThumbnail
                pages={editingNote.drawings}
                onClick={() => handleOpenDrawingForExistingNote(editingNote)}
              />
            )}

            {/* Body or Checklist */}
            {editingNote.mode === 'note' ? (
              <textarea
                value={editingNote.content}
                onChange={(e) =>
                  patchEditingNote((prev) => ({ ...prev, content: e.target.value }))
                }
                rows={12}
                placeholder="Escreva suas anotações enquanto lê o PDF ao lado... Selecione qualquer texto no PDF e clique em 'Nota Keep' para citar automaticamente."
                className="w-full min-h-[220px] bg-transparent text-sm leading-relaxed text-slate-800 dark:text-slate-200 placeholder:text-slate-400 resize-y focus:outline-none"
              />
            ) : (
              <div className="space-y-2">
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
                    placeholder="Adicionar item (Enter)"
                    className="flex-1 bg-transparent text-sm text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Labels */}
            <div className="pt-2 border-t border-black/5 dark:border-white/10 space-y-2">
              {editingNote.labels.length > 0 && (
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
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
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

            {/* Active PDF Link toggle */}
            {activePdfPath && (
              <div className="pt-2 border-t border-black/5 dark:border-white/10 flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 truncate">
                  <Link2 className="w-3.5 h-3.5 shrink-0 text-blue-500" />
                  <span className="truncate">{activePdfEntry?.name}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const hasLink = editingNote.linkedPaths.includes(activePdfPath);
                    patchEditingNote(
                      (prev) => ({
                        ...prev,
                        linkedPaths: hasLink
                          ? prev.linkedPaths.filter((p) => p !== activePdfPath)
                          : [...prev.linkedPaths, activePdfPath],
                      }),
                      true
                    );
                  }}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium shrink-0 ${
                    editingNote.linkedPaths.includes(activePdfPath)
                      ? 'bg-blue-600/15 text-blue-700 dark:text-blue-300'
                      : 'bg-black/5 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {editingNote.linkedPaths.includes(activePdfPath)
                    ? 'Vinculada'
                    : 'Vincular PDF'}
                </button>
              </div>
            )}

            <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 flex items-center justify-between">
              <span className="truncate">{editingNote.fileName}</span>
              <span className="tabular-nums shrink-0">
                {formatDate(editingNote.updatedAt)}
              </span>
            </div>
          </div>

          {/* Inline editor footer toolbar */}
          <div className="px-3.5 py-2 border-t border-black/5 dark:border-white/10 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1">
              {/* Mode switcher */}
              <button
                type="button"
                onClick={() =>
                  patchEditingNote((prev) => ({
                    ...prev,
                    mode: prev.mode === 'checklist' ? 'note' : 'checklist',
                  }))
                }
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                title={
                  editingNote.mode === 'checklist'
                    ? 'Alternar para texto'
                    : 'Alternar para checklist'
                }
              >
                <CheckSquare className="w-4 h-4" />
              </button>

              {/* Handwriting / Drawing tablet button */}
              <button
                type="button"
                onClick={() => handleOpenDrawingForExistingNote(editingNote)}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                title="Adicionar ou editar desenho com mesa digitalizadora"
              >
                <PenTool className="w-4 h-4" />
              </button>

              {/* Color picker */}
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditColorOpen((o) => !o);
                  }}
                  className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                  title="Cor da nota"
                >
                  <Palette className="w-4 h-4" />
                </button>
                {editColorOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 bottom-9 z-30 flex items-center gap-1.5 p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg"
                  >
                    {COLOR_ORDER.map((cKey) => (
                      <button
                        key={cKey}
                        type="button"
                        onClick={() => {
                          setEditColorOpen(false);
                          patchEditingNote((prev) => ({ ...prev, color: cKey }), true);
                        }}
                        className={`w-5 h-5 rounded-full border flex items-center justify-center ${COLOR_STYLES[cKey].swatch}`}
                        title={COLOR_STYLES[cKey].label}
                      >
                        {editingNote.color === cKey && (
                          <Check className="w-3 h-3 text-slate-900 dark:text-white" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleDuplicateNote(editingNote)}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                title="Duplicar nota"
              >
                <Copy className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => handleDownloadNoteMd(editingNote)}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                title="Baixar nota (.md)"
              >
                <Download className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextArchived = !editingNote.archived;
                  patchEditingNote(
                    (prev) => ({
                      ...prev,
                      archived: nextArchived,
                      pinned: nextArchived ? false : prev.pinned,
                    }),
                    true
                  );
                  setEditingNote(null);
                }}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                title={editingNote.archived ? 'Desarquivar' : 'Arquivar'}
              >
                {editingNote.archived ? (
                  <ArchiveRestore className="w-4 h-4" />
                ) : (
                  <Archive className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  patchEditingNote(
                    (prev) => ({ ...prev, trashed: true, pinned: false }),
                    true
                  );
                  setEditingNote(null);
                }}
                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10"
                title="Mover para a lixeira"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Main Keep List / Grid View inside right panel */
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
          {/* Google Keep Expandable Quick Composer */}
          {viewTab !== 'trash' && viewTab !== 'archived' && (
            <div ref={composerRef}>
              {!composerOpen ? (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 shadow-xs hover:border-amber-300 dark:hover:border-amber-700/70 transition-colors">
                  <button
                    type="button"
                    onClick={() => {
                      setCMode('note');
                      setComposerOpen(true);
                    }}
                    className="flex-1 text-left text-xs text-slate-500 dark:text-slate-400"
                  >
                    {activePdfEntry
                      ? 'Criar uma nota sobre este PDF...'
                      : 'Criar uma nota de estudo...'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCMode('checklist');
                      setCChecklist([]);
                      setComposerOpen(true);
                    }}
                    className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="Nova lista (checklist)"
                    aria-label="Nova lista"
                  >
                    <CheckSquare className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenDrawingForNewNote}
                    className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
                    title="Nova nota com desenho / escrita à mão (mesa digitalizadora)"
                    aria-label="Nova nota com desenho"
                  >
                    <PenTool className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div
                  className={`rounded-xl border ${composerStyle.cardBg} ${composerStyle.cardBorder} p-3.5 shadow-sm space-y-2.5`}
                >
                  {/* Title + Pin */}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={cTitle}
                      onChange={(e) => setCTitle(e.target.value)}
                      placeholder="Título"
                      autoFocus
                      className="flex-1 bg-transparent text-sm font-display font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setCPinned((p) => !p)}
                      className={`p-1 rounded-lg transition-colors ${
                        cPinned
                          ? 'text-slate-900 dark:text-slate-100 bg-black/5 dark:bg-white/10'
                          : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                      }`}
                      title={cPinned ? 'Desafixar' : 'Fixar no topo'}
                    >
                      {cPinned ? (
                        <PinOff className="w-3.5 h-3.5" />
                      ) : (
                        <Pin className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {/* Subject + Mastery + Review Date */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                    <input
                      type="text"
                      list="keep-side-subjects-list"
                      value={cSubject}
                      onChange={(e) => setCSubject(e.target.value)}
                      placeholder="Matéria"
                      className="px-2 py-1 text-[11px] rounded-lg border border-black/10 dark:border-white/10 bg-white/75 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
                    />
                    <select
                      value={cMastery}
                      onChange={(e) => setCMastery(e.target.value as StudyMasteryLevel)}
                      className="px-2 py-1 text-[11px] rounded-lg border border-black/10 dark:border-white/10 bg-white/75 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
                    >
                      <option value="to_review">Revisar</option>
                      <option value="learning">Estudando</option>
                      <option value="mastered">Dominado</option>
                    </select>
                    <input
                      type="date"
                      value={cReviewDate}
                      onChange={(e) => setCReviewDate(e.target.value)}
                      className="px-2 py-1 text-[11px] font-mono rounded-lg border border-black/10 dark:border-white/10 bg-white/75 dark:bg-slate-950/50 text-slate-800 dark:text-slate-200"
                      title="Data de revisão"
                    />
                  </div>

                  {/* Body or Checklist */}
                  {cMode === 'note' ? (
                    <textarea
                      ref={composerTextareaRef}
                      value={cContent}
                      onChange={(e) => setCContent(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          e.preventDefault();
                          void handleCommitComposer();
                        }
                      }}
                      rows={4}
                      placeholder="Criar uma nota... (Ctrl+Enter para salvar)"
                      className="w-full bg-transparent text-xs leading-relaxed text-slate-800 dark:text-slate-200 placeholder:text-slate-400 resize-y focus:outline-none"
                    />
                  ) : (
                    <div className="space-y-1.5">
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
                              <CheckSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Square className="w-3.5 h-3.5" />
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
                            className={`flex-1 bg-transparent text-xs focus:outline-none ${
                              item.checked
                                ? 'line-through text-slate-400'
                                : 'text-slate-800 dark:text-slate-200'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setCChecklist((prev) => prev.filter((i) => i.id !== item.id))
                            }
                            className="p-0.5 text-slate-400 hover:text-red-500"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                      <div className="flex items-center gap-2 pt-0.5">
                        <Plus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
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
                          placeholder="Item da lista (Enter)"
                          className="flex-1 bg-transparent text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Labels */}
                  {cLabels.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {cLabels.map((lbl) => (
                        <span
                          key={lbl}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 text-slate-700 dark:text-slate-200"
                        >
                          #{lbl}
                          <button
                            type="button"
                            onClick={() =>
                              setCLabels((prev) => prev.filter((x) => x !== lbl))
                            }
                            className="hover:text-red-500"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <Tag className="w-3 h-3 text-slate-400 shrink-0" />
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
                      placeholder="Marcador (#prova, #cap1) + Enter"
                      className="flex-1 bg-transparent text-[11px] text-slate-700 dark:text-slate-300 placeholder:text-slate-400 focus:outline-none"
                    />
                  </div>

                  {/* Link active PDF toggle */}
                  {activePdfEntry && (
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={cLinkActivePdf}
                        onChange={(e) => setCLinkActivePdf(e.target.checked)}
                        className="w-3.5 h-3.5 rounded accent-blue-600"
                      />
                      <Link2 className="w-3 h-3 text-blue-500 shrink-0" />
                      <span className="truncate">
                        Vincular a <strong>{activePdfEntry.name}</strong>
                      </span>
                    </label>
                  )}

                  {/* Colors + Actions */}
                  <div className="pt-2 border-t border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setCMode((m) => (m === 'note' ? 'checklist' : 'note'))
                        }
                        className={`p-1 rounded-md transition-colors ${
                          cMode === 'checklist'
                            ? 'bg-black/10 dark:bg-white/15 text-slate-900 dark:text-white'
                            : 'text-slate-500 hover:bg-black/5 dark:hover:bg-white/10'
                        }`}
                        title="Alternar texto / checklist"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                      </button>

                      <div className="w-px h-3.5 bg-black/10 dark:bg-white/10 mx-0.5" />

                      {COLOR_ORDER.map((cKey) => (
                        <button
                          key={cKey}
                          type="button"
                          onClick={() => setCColor(cKey)}
                          className={`w-4 h-4 rounded-full border flex items-center justify-center transition-transform ${
                            COLOR_STYLES[cKey].swatch
                          } ${cColor === cKey ? 'scale-110 ring-1 ring-slate-900/40 dark:ring-white/60' : ''}`}
                          title={COLOR_STYLES[cKey].label}
                        >
                          {cColor === cKey && (
                            <Check className="w-2.5 h-2.5 text-slate-900 dark:text-white" />
                          )}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={resetComposer}
                        className="px-2 py-1 text-[11px] font-medium rounded-md text-slate-500 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCommitComposer()}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90"
                      >
                        Salvar
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Search & View Tabs */}
          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar nas notas ou #marcadores..."
                className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Limpar busca"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 text-[11px]">
              {(
                [
                  { id: 'active', label: 'Ativas', count: tabCounts.active },
                  { id: 'review', label: 'Revisão', count: tabCounts.review },
                  { id: 'archived', label: 'Arquivadas', count: tabCounts.archived },
                  { id: 'trash', label: 'Lixeira', count: tabCounts.trash },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewTab(tab.id)}
                  className={`px-2 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                    viewTab === tab.id
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.label}{' '}
                  <span className="font-mono tabular-nums opacity-75">
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Notes List / Grid */}
          {filteredNotes.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40">
              <StickyNote className="w-7 h-7 text-amber-400 mx-auto mb-2" />
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {scope === 'pdf' && activePdfEntry
                  ? 'Nenhuma nota vinculada a este PDF ainda'
                  : 'Nenhuma nota encontrada'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {scope === 'pdf' && activePdfEntry
                  ? 'Crie uma nota acima ou selecione qualquer trecho no PDF à esquerda e clique em "Nota Keep".'
                  : 'Crie uma nota rápida ou altere o filtro de busca.'}
              </p>
              {scope === 'pdf' && notes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className="mt-3 px-3 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Ver todas as notas ({notes.filter((n) => !n.trashed && !n.archived).length})
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {pinnedNotes.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-0.5">
                    Fixadas
                  </div>
                  <div
                    className={
                      layoutMode === 'grid'
                        ? 'grid grid-cols-1 xl:grid-cols-2 gap-2.5 items-start'
                        : 'space-y-2.5'
                    }
                  >
                    {pinnedNotes.map(renderNoteCard)}
                  </div>
                </div>
              )}

              {otherNotes.length > 0 && (
                <div className="space-y-2">
                  {pinnedNotes.length > 0 && (
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-0.5">
                      Outras
                    </div>
                  )}
                  <div
                    className={
                      layoutMode === 'grid'
                        ? 'grid grid-cols-1 xl:grid-cols-2 gap-2.5 items-start'
                        : 'space-y-2.5'
                    }
                  >
                    {otherNotes.map(renderNoteCard)}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Autocomplete datalist for subjects */}
      <datalist id="keep-side-subjects-list">
        {subjects.map((sub) => (
          <option key={sub} value={sub} />
        ))}
      </datalist>
    </aside>
  );
});
