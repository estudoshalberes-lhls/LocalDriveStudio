import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import * as XLSX from 'xlsx';
import {
  Activity,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  Share2,
  FileCheck2,
  FilePlus2,
  Fingerprint,
  FolderInput,
  History,
  Loader2,
  Lock,
  Minimize2,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  readEntryAsArrayBuffer,
  readEntryFile,
  readEntryTextSlice,
} from '../services/fileSystem';
import { generateImageThumbnailInWorker } from '../services/thumbnailQueue';
import { loadFileSnapshots } from '../services/storage';
import type {
  FileActivityEvent,
  FileActivityType,
  FileAnnotationMeta,
  FileSnapshot,
  FileTag,
  LocalEntry,
} from '../types/files';
import {
  formatBytes,
  formatDate,
  getCategoryLabel,
  isAudioExtension,
  isImageExtension,
  isOpusExtension,
  isVideoExtension,
} from '../utils/fileHelpers';
import {
  parseOpusMetadata,
  prepareOpusPlaybackBlob,
  type OpusAudioInfo,
} from '../services/opusAudio';
import { FileTypeIcon } from './FileTypeIcon';
import { getNativeVideoStill } from './FileExplorerItem';
import { PopoverDetails } from './PopoverDetails';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const TAG_SWATCHES = [
  '#2563eb',
  '#059669',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#475569',
];


/** Real image dimensions from the file header (no full decode). */
async function readImageDimensions(file: File): Promise<string | null> {
  try {
    const buf = new Uint8Array(await file.slice(0, 128 * 1024).arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    // PNG IHDR
    if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) {
      return `${dv.getUint32(16)} × ${dv.getUint32(20)} pixels`;
    }
    // GIF
    if (buf.length > 10 && buf[0] === 0x47 && buf[1] === 0x49) {
      return `${dv.getUint16(6, true)} × ${dv.getUint16(8, true)} pixels`;
    }
    // JPEG SOF0/SOF2
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let off = 2;
      while (off + 9 < buf.length) {
        if (buf[off] !== 0xff) break;
        const marker = buf[off + 1];
        const len = dv.getUint16(off + 2);
        if (marker === 0xc0 || marker === 0xc2) {
          return `${dv.getUint16(off + 7)} × ${dv.getUint16(off + 5)} pixels`;
        }
        off += 2 + len;
      }
    }
    // WebP VP8X
    if (buf.length > 30 && buf[0] === 0x52 && buf[8] === 0x57) {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return `${w} × ${h} pixels`;
    }
  } catch { /* dims are optional */ }
  return null;
}

interface SheetQuickPreview {
  sheetNames: string[];
  sheetsData: Record<string, string[][]>;
}

interface PdfQuickPreview {
  dataUrl: string;
  numPages: number;
  pageNum: number;
}

interface DocxQuickPreview {
  excerpt: string;
  paragraphs: string[];
  wordCount: number;
}

interface DetailsPanelProps {
  /** Header row slot in the address bar (mockup); inline when absent. */
  headerSlot?: HTMLElement | null;
  entry: LocalEntry;
  workspaceKey: string;
  isFavorite: boolean;
  canMutate: boolean;
  availableTags: FileTag[];
  entryMeta?: FileAnnotationMeta;
  activityEvents?: FileActivityEvent[];
  onClearActivity?: (entryPath: string) => void;
  onOpenVersionHistory?: (entry: LocalEntry) => void;
  onClose: () => void;
  onOpenEditor: (entry: LocalEntry) => void;
  onToggleFavorite: (entry: LocalEntry) => void;
  onDownload: (entry: LocalEntry) => void;
  onShare?: (entry: LocalEntry) => void;
  overlayOnMobile?: boolean;
  onRename: (entry: LocalEntry) => void;
  onDelete: (entry: LocalEntry) => void;
  onToggleTag: (entryPath: string, tagId: string) => void;
  onCreateTag: (name: string, color: string) => void;
  onUpdateNote: (entryPath: string, note: string) => void;
  onEncryptOrDecrypt: (entry: LocalEntry) => void;
  canGoPrev?: boolean;
  canGoNext?: boolean;
  siblingPositionLabel?: string;
  onNavigateSibling?: (direction: -1 | 1) => void;
  onVerifyIntegrity?: (entry: LocalEntry) => void;
}

type DetailsTab = 'details' | 'activity';
type ActivityFilter = 'all' | 'edits' | 'organize';

interface ActivityTimelineEntry {
  id: string;
  kind: FileActivityType | 'snapshot' | 'disk-modified';
  title: string;
  detail?: string;
  timestamp: number;
  group: 'edits' | 'organize';
}

const ACTIVITY_META: Record<
  FileActivityType,
  { label: string; group: 'edits' | 'organize' }
> = {
  created: { label: 'Criado', group: 'edits' },
  renamed: { label: 'Renomeado', group: 'organize' },
  modified: { label: 'Modificado', group: 'edits' },
  moved: { label: 'Movido', group: 'organize' },
  copied: { label: 'Copiado', group: 'organize' },
  restored: { label: 'Restaurado', group: 'organize' },
  tagged: { label: 'Etiqueta atualizada', group: 'organize' },
  note: { label: 'Nota atualizada', group: 'organize' },
  favorited: { label: 'Favoritos', group: 'organize' },
  converted: { label: 'Convertido', group: 'edits' },
  optimized: { label: 'Otimizado', group: 'edits' },
  encrypted: { label: 'Criptografado', group: 'edits' },
  decrypted: { label: 'Descriptografado', group: 'edits' },
};

function renderActivityIcon(kind: ActivityTimelineEntry['kind']) {
  const cls = 'w-3.5 h-3.5 shrink-0';
  switch (kind) {
    case 'created':
      return <FilePlus2 className={`${cls} text-emerald-600 dark:text-emerald-400`} />;
    case 'renamed':
      return <Pencil className={`${cls} text-amber-600 dark:text-amber-400`} />;
    case 'modified':
      return <Save className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'moved':
      return <FolderInput className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'copied':
      return <Copy className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'restored':
      return <RotateCcw className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'tagged':
      return <Tag className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'note':
      return <StickyNote className={`${cls} text-amber-600 dark:text-amber-400`} />;
    case 'favorited':
      return <Star className={`${cls} text-amber-500`} />;
    case 'converted':
      return <ArrowRightLeft className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'optimized':
      return <Minimize2 className={`${cls} text-emerald-600 dark:text-emerald-400`} />;
    case 'encrypted':
      return <Lock className={`${cls} text-emerald-600 dark:text-emerald-400`} />;
    case 'decrypted':
      return <Unlock className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'snapshot':
      return <History className={`${cls} text-blue-600 dark:text-blue-400`} />;
    case 'disk-modified':
      return <FileCheck2 className={`${cls} text-slate-500 dark:text-slate-400`} />;
  }
}

export function DetailsPanel({
  headerSlot,
  entry,
  workspaceKey,
  isFavorite,
  canMutate,
  availableTags,
  entryMeta,
  activityEvents = [],
  onClearActivity,
  onOpenVersionHistory,
  onClose,
  onOpenEditor,
  onToggleFavorite,
  onDownload,
  onShare,
  overlayOnMobile,
  onRename,
  onDelete,
  onToggleTag,
  onCreateTag,
  onUpdateNote,
  onEncryptOrDecrypt,
  canGoPrev = false,
  canGoNext = false,
  siblingPositionLabel,
  onNavigateSibling,
  onVerifyIntegrity,
}: DetailsPanelProps) {
  const [activeTab, setActiveTab] = useState<DetailsTab>('details');
  const [notesOpen, setNotesOpen] = useState(false);
  const [morePropsOpen, setMorePropsOpen] = useState(false);
  const [imageDims, setImageDims] = useState<string | null>(null);
  const [wideMode, setWideMode] = useState(false);
  const [pdfPageNum, setPdfPageNum] = useState(1);
  const [activeSheetName, setActiveSheetName] = useState<string>('');
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  // A format the player has no picture for shows black: keep a still of it.
  const [videoStill, setVideoStill] = useState({ of: '', url: '' });
  const [opusMeta, setOpusMeta] = useState<OpusAudioInfo | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [pdfPreview, setPdfPreview] = useState<PdfQuickPreview | null>(null);
  const [docxPreview, setDocxPreview] = useState<DocxQuickPreview | null>(null);
  const [sheetPreview, setSheetPreview] = useState<SheetQuickPreview | null>(
    null
  );
  const [snapshots, setSnapshots] = useState<FileSnapshot[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);

  // On-demand SHA-256 fingerprint
  const [sha256, setSha256] = useState<string | null>(null);
  const [hashing, setHashing] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);

  // Local tag creation UI
  const [addingTag, setAddingTag] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_SWATCHES[0]);

  // Local note draft synced to entry
  const [noteDraft, setNoteDraft] = useState(entryMeta?.note ?? '');

  useEffect(() => {
    setNoteDraft(entryMeta?.note ?? '');
    setPdfPageNum(1);
    setActiveSheetName('');
    setImageDims(null);
    setActiveTab('details');
  }, [entry.path, entryMeta?.note]);

  const ext = entry.extension.toLowerCase();
  const isEncryptedVault = entry.kind === 'file' && ext === 'ldenc';
  const isImage = entry.kind === 'file' && isImageExtension(ext);
  const isVideo = entry.kind === 'file' && isVideoExtension(ext);
  const isAudio = entry.kind === 'file' && isAudioExtension(ext);
  const isPdf = entry.kind === 'file' && ext === 'pdf';
  const isDocx = entry.kind === 'file' && ext === 'docx';
  const isSheet =
    entry.kind === 'file' &&
    (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm' || ext === 'ods');
  const isTextPreviewable =
    entry.kind === 'file' && (entry.editorKind === 'text' || ext === 'csv');

  useEffect(() => {
    let cancelled = false;
    let activeObjectUrl: string | null = null;

    async function loadQuickPreview() {
      setMediaUrl(null);
      setTextPreview(null);
      setPdfPreview(null);
      setDocxPreview(null);
      setSheetPreview(null);
      setSnapshots([]);
      setSha256(null);
      setCopiedHash(false);

      if (entry.kind !== 'file') return;

      void loadFileSnapshots(workspaceKey, entry.path).then((snaps) => {
        if (!cancelled) setSnapshots(snaps);
      });

      const hasRichPreview =
        isImage ||
        isVideo ||
        isAudio ||
        isTextPreviewable ||
        isPdf ||
        isDocx ||
        isSheet;
      if (!hasRichPreview) return;

      setLoadingPreview(true);
      setOpusMeta(null);
      try {
        if (isImage && entry.externalThumbnailUrl) {
          // Drive thumbnail enlarged by the CDN instead of downloading the
          // original file just to preview it in a 420px panel.
          setMediaUrl(
            entry.externalThumbnailUrl.replace(/=s\d+(-[a-z]+)?$/, '=s800')
          );
        } else if (isImage || isVideo || isAudio) {
          const file = await readEntryFile(entry);
          if (cancelled) return;
          if (isAudio && (ext === 'opus' || ext === 'oga' || ext === 'weba')) {
            const [{ blob }, parsedOpus] = await Promise.all([
              prepareOpusPlaybackBlob(file),
              isOpusExtension(ext) ? parseOpusMetadata(file) : Promise.resolve(null),
            ]);
            if (cancelled) return;
            activeObjectUrl = URL.createObjectURL(blob);
            setMediaUrl(activeObjectUrl);
            setOpusMeta(parsedOpus);
          } else if (isImage && entry.size > 512 * 1024) {
            // Panel is ~420px wide: decode an 800px preview, not the
            // multi-megapixel original, on every selection change.
            void readImageDimensions(file).then((dims) => {
              if (!cancelled && dims) setImageDims(dims);
            });
            const previewBlob = await generateImageThumbnailInWorker(file, 800, 0.82);
            if (cancelled) return;
            activeObjectUrl = URL.createObjectURL(previewBlob ?? file);
            setMediaUrl(activeObjectUrl);
          } else {
            activeObjectUrl = URL.createObjectURL(file);
            setMediaUrl(activeObjectUrl);
          }
        } else if (isTextPreviewable) {
          const { text: raw } = await readEntryTextSlice(entry, 64 * 1024);
          if (cancelled) return;
          const lines = raw.split('\n').slice(0, 32).join('\n');
          setTextPreview(lines.slice(0, 2400));
        } else if (isPdf && entry.size <= 25 * 1024 * 1024) {
          // Stream the pages needed (Range) instead of reading the whole
          // file into memory just to preview one page.
          const file = await readEntryFile(entry);
          if (cancelled) return;
          const objectUrl = URL.createObjectURL(file);
          const loadingTask = pdfjsLib.getDocument({
            url: objectUrl,
            rangeChunkSize: 65536,
            disableAutoFetch: true,
            disableStream: false,
          });
          const proxy = await Promise.race([
            loadingTask.promise,
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('pdf timeout')), 10_000)
            ),
          ]).catch((err) => {
            void loadingTask.destroy().catch(() => {});
            URL.revokeObjectURL(objectUrl);
            throw err;
          });
          try {
            if (cancelled) return;
            const safePage = Math.max(1, Math.min(proxy.numPages, pdfPageNum));
            const page = await proxy.getPage(safePage);
            const base = page.getViewport({ scale: 1 });
            const targetW = wideMode ? 410 : 280;
            const targetH = wideMode ? 480 : 320;
            const scale = Math.min(targetW / base.width, targetH / base.height);
            const viewport = page.getViewport({ scale: Math.max(0.2, scale) });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              await page.render({ canvasContext: ctx, viewport, canvas })
                .promise;
              if (!cancelled) {
                setPdfPreview({
                  dataUrl: canvas.toDataURL('image/png'),
                  numPages: proxy.numPages,
                  pageNum: safePage,
                });
              }
            }
          } finally {
            await proxy.cleanup();
            URL.revokeObjectURL(objectUrl);
          }
        } else if (isDocx && entry.size <= 15 * 1024 * 1024) {
          const buffer = await readEntryAsArrayBuffer(entry);
          if (cancelled) return;
          const extracted = await mammoth.extractRawText({
            arrayBuffer: buffer,
          });
          if (cancelled) return;
          const clean = extracted.value.trim();
          const words = clean ? clean.split(/\s+/).length : 0;
          const paragraphs = clean
            .split(/\n+/)
            .map((p) => p.trim())
            .filter(Boolean)
            .slice(0, 14);
          setDocxPreview({
            excerpt: clean.slice(0, 1400) || '(Documento sem texto)',
            paragraphs,
            wordCount: words,
          });
        } else if (isSheet && entry.size <= 15 * 1024 * 1024) {
          const buffer = await readEntryAsArrayBuffer(entry);
          if (cancelled) return;
          const wb = XLSX.read(buffer, {
            type: 'array',
            sheetRows: 12,
            cellHTML: false,
            cellStyles: false,
          });
          if (cancelled) return;
          const sheetsData: Record<string, string[][]> = {};
          for (const sName of wb.SheetNames.slice(0, 8)) {
            const ws = wb.Sheets[sName];
            const rawRows = ws
              ? XLSX.utils.sheet_to_json<unknown[]>(ws, {
                  header: 1,
                  raw: false,
                })
              : [];
            sheetsData[sName] = rawRows.slice(0, 10).map((r) =>
              (Array.isArray(r) ? r : [])
                .slice(0, 6)
                .map((cell) =>
                  cell === null || cell === undefined ? '' : String(cell)
                )
            );
          }
          setSheetPreview({
            sheetNames: wb.SheetNames,
            sheetsData,
          });
          setActiveSheetName((prev) =>
            prev && wb.SheetNames.includes(prev) ? prev : wb.SheetNames[0] || ''
          );
        }
      } catch {
        // Ignore quick preview errors gracefully
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    }

    // Debounce: arrow-key navigation through the grid must not start a full
    // preview load (original image decode, PDF parse, docx unzip) per item.
    const timer = window.setTimeout(() => void loadQuickPreview(), 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
    };
  }, [
    entry,
    isAudio,
    isDocx,
    isImage,
    isPdf,
    isSheet,
    isTextPreviewable,
    isVideo,
    pdfPageNum,
    wideMode,
    workspaceKey,
  ]);

  const handleComputeSha256 = async () => {
    if (entry.kind !== 'file' || hashing) return;
    setHashing(true);
    try {
      const buf = await readEntryAsArrayBuffer(entry);
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      setSha256(hex);
    } catch {
      setSha256('Indisponível');
    } finally {
      setHashing(false);
    }
  };

  const activeTagIds = new Set(entryMeta?.tags ?? []);

  const handleSubmitNewTag = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTagName.trim();
    if (!trimmed) return;
    onCreateTag(trimmed, newTagColor);
    setNewTagName('');
    setAddingTag(false);
  };

  const snapshotCount = snapshots.length;

  const timelineItems = useMemo<ActivityTimelineEntry[]>(() => {
    const items: ActivityTimelineEntry[] = activityEvents.map((ev) => {
      const meta = ACTIVITY_META[ev.type] ?? {
        label: 'Operação',
        group: 'organize' as const,
      };
      return {
        id: ev.id,
        kind: ev.type,
        title: meta.label,
        detail: ev.detail,
        timestamp: ev.timestamp,
        group: meta.group,
      };
    });

    for (const snap of snapshots) {
      items.push({
        id: `snap-${snap.id}`,
        kind: 'snapshot',
        title: 'Versão salva',
        detail: `Snapshot local · ${formatBytes(snap.size)}`,
        timestamp: snap.savedAt,
        group: 'edits',
      });
    }

    if (entry.kind === 'file' && entry.lastModified > 0) {
      const hasCloseMod = items.some(
        (it) =>
          (it.kind === 'modified' || it.kind === 'created') &&
          Math.abs(it.timestamp - entry.lastModified) < 5_000
      );
      if (!hasCloseMod) {
        items.push({
          id: `disk-mod-${entry.path}-${entry.lastModified}`,
          kind: 'disk-modified',
          title: 'Modificado no disco',
          detail: `${formatBytes(entry.size)} no HD local`,
          timestamp: entry.lastModified,
          group: 'edits',
        });
      }
    }

    return items.sort((a, b) => b.timestamp - a.timestamp);
  }, [activityEvents, entry.kind, entry.lastModified, entry.path, entry.size, snapshots]);

  const filteredTimeline = useMemo(() => {
    if (activityFilter === 'all') return timelineItems;
    return timelineItems.filter((item) => item.group === activityFilter);
  }, [activityFilter, timelineItems]);

  return (
    <aside
      className={`${
        wideMode ? 'w-[460px]' : 'ld-details-mockup w-[420px]'
      } ld-details-panel ${overlayOnMobile ? 'ld-details-overlay' : ''} shrink-0 border-l ld-glass-panel-right flex flex-col min-h-0 transition-[width] duration-150`}
      aria-label="Detalhes, pré-visualização e atividade"
    >
      {/* Header (mockup): "Detalhes" + "..." + close. Sibling navigation,
          wide mode and the activity view live in the "..." menu. */}
      {(() => {
        const headerNode = (
          <div className="flex items-center justify-between gap-1.5 px-3.5 h-12 border-b border-slate-200/75 dark:border-white/[0.07] shrink-0">
            <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100 truncate">
              Detalhes
            </h2>
            <div className="flex items-center gap-0.5 shrink-0">
              <PopoverDetails className="relative">
                <summary
                  className="list-none cursor-pointer [&::-webkit-details-marker]:hidden p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 inline-flex"
                  title="Mais opções do painel"
                  aria-label="Mais opções do painel de detalhes"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </summary>
                <div className="absolute right-0 top-full mt-1 z-50 w-64 rounded-xl border ld-glass-popover shadow-xl p-2 space-y-1 text-xs">
                  {onNavigateSibling && (canGoPrev || canGoNext) && (
                    <div className="flex items-center justify-between px-2.5 py-1.5">
                      <span className="text-slate-600 dark:text-slate-300">
                        Item {siblingPositionLabel ?? ''}
                      </span>
                      <span className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          disabled={!canGoPrev}
                          data-keep-popover-open=""
                          onClick={() => onNavigateSibling(-1)}
                          className="p-1 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 rounded-l-md"
                          title="Item anterior nesta pasta"
                          aria-label="Item anterior"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!canGoNext}
                          data-keep-popover-open=""
                          onClick={() => onNavigateSibling(1)}
                          className="p-1 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 rounded-r-md"
                          title="Próximo item nesta pasta"
                          aria-label="Próximo item"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setActiveTab(activeTab === 'activity' ? 'details' : 'activity')
                    }
                    className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200"
                  >
                    {activeTab === 'activity'
                      ? 'Voltar aos detalhes'
                      : `Atividade${timelineItems.length > 0 ? ` (${timelineItems.length})` : ''}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotesOpen((v) => !v)}
                    className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200"
                  >
                    Notas locais{entryMeta?.note ? ' (com nota)' : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWideMode((w) => !w)}
                    className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200"
                  >
                    {wideMode ? 'Reduzir largura do painel' : 'Expandir largura do painel'}
                  </button>
                </div>
              </PopoverDetails>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
                aria-label="Fechar painel de detalhes"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        );
        return headerSlot ? createPortal(headerNode, headerSlot) : headerNode;
      })()}

      {/* Scrollable body */}
      {activeTab === 'activity' ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('details')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Detalhes
            </button>
            <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-slate-400" />
              Atividade
            </h3>
          </div>
          {/* Header summary + Clear History button */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              {activityEvents.length}{' '}
              {activityEvents.length === 1
                ? 'registro salvo'
                : 'registros salvos'}
            </span>

            {onClearActivity && (
              <button
                type="button"
                disabled={activityEvents.length === 0}
                onClick={() => onClearActivity(entry.path)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-red-300 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-45 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
                title={
                  activityEvents.length > 0
                    ? 'Limpar histórico de atividades deste item'
                    : 'Nenhuma atividade registrada para limpar'
                }
              >
                <Trash2 className="w-3 h-3" />
                <span>Limpar histórico</span>
              </button>
            )}
          </div>

          {/* Filter controls */}
          <div className="flex items-center">
            <div className="w-full inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5 text-[11px]">
              {(
                [
                  { id: 'all', label: 'Todas' },
                  { id: 'edits', label: 'Edições' },
                  { id: 'organize', label: 'Ações' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivityFilter(tab.id)}
                  className={`flex-1 px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    activityFilter === tab.id
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Snapshot quick shortcut when versions exist */}
          {entry.kind === 'file' && snapshotCount > 0 && onOpenVersionHistory && (
            <button
              type="button"
              onClick={() => onOpenVersionHistory(entry)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Histórico de versões</span>
              </span>
              <span className="tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                {snapshotCount}
              </span>
            </button>
          )}

          {/* Chronological Timeline */}
          {filteredTimeline.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 px-4 py-8 text-center space-y-1.5">
              <Clock className="w-6 h-6 text-slate-300 dark:text-slate-600 mx-auto" />
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Nenhuma atividade registrada
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Criações, renomeações, salvamentos, movimentações e etiquetas neste item aparecerão aqui automaticamente.
              </p>
            </div>
          ) : (
            <ol className="relative border-l border-slate-200 dark:border-slate-800 ml-2.5 pl-4 space-y-4">
              {filteredTimeline.map((item) => (
                <li key={item.id} className="relative">
                  <span className="absolute -left-[25px] top-0.5 flex items-center justify-center w-5 h-5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                    {renderActivityIcon(item.kind)}
                  </span>
                  <div className="space-y-0.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </span>
                      <time
                        dateTime={new Date(item.timestamp).toISOString()}
                        className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap shrink-0"
                      >
                        {formatDate(item.timestamp)}
                      </time>
                    </div>
                    {item.detail && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug break-words">
                        {item.detail}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Universal Quick Preview Box */}
        <div className="rounded-xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-slate-900 overflow-hidden">
          {loadingPreview ? (
            <div className="h-44 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
              <span>Carregando prévia...</span>
            </div>
          ) : isImage && mediaUrl ? (
            <div className="flex items-center justify-center max-h-60 overflow-hidden">
              <img
                src={mediaUrl}
                alt={entry.name}
                className="w-full max-h-60 object-cover"
                onLoad={(e) => {
                  // Read now: React clears currentTarget before the updater runs.
                  const { naturalWidth, naturalHeight } = e.currentTarget;
                  setImageDims((prev) => prev ?? `${naturalWidth} × ${naturalHeight} pixels`);
                }}
              />
            </div>
          ) : isVideo && mediaUrl && videoStill.of === mediaUrl ? (
            <div className="w-full">
              <img src={videoStill.url} alt={entry.name} className="w-full max-h-48 object-contain bg-black" />
              <p className="px-3 py-1.5 text-center text-[11px] text-slate-500 dark:text-slate-400">
                Este formato não toca aqui. Use “Abrir”.
              </p>
            </div>
          ) : isVideo && mediaUrl ? (
            <video
              src={mediaUrl}
              controls
              preload="metadata"
              className="w-full max-h-48 bg-black"
              onLoadedMetadata={(e) => {
                if (e.currentTarget.videoWidth > 0) return;
                void getNativeVideoStill(workspaceKey, entry).then((url) => {
                  if (url) setVideoStill({ of: mediaUrl, url });
                });
              }}
            />
          ) : isAudio && mediaUrl ? (
            <div className="p-4 flex flex-col items-center gap-2.5">
              <div className="flex items-center gap-2">
                <FileTypeIcon
                  category={entry.category}
                  extension={entry.extension}
                  className="w-8 h-8"
                />
                {isOpusExtension(ext) && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                    OPUS
                  </span>
                )}
              </div>
              <audio src={mediaUrl} controls className="w-full h-9" />
              {opusMeta && (
                <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{opusMeta.channelLabel}</span>
                  <span>
                    {(opusMeta.inputSampleRate / 1000).toFixed(
                      opusMeta.inputSampleRate % 1000 === 0 ? 0 : 1
                    )}{' '}
                    kHz
                  </span>
                  {opusMeta.bitrateKbps && <span>~{opusMeta.bitrateKbps} kbps</span>}
                </div>
              )}
            </div>
          ) : pdfPreview ? (
            <div className="p-2.5 bg-slate-100/70 dark:bg-slate-950/60 flex flex-col items-center gap-2">
              <img
                src={pdfPreview.dataUrl}
                alt={`Página ${pdfPreview.pageNum} de ${entry.name}`}
                className={`${
                  wideMode ? 'max-h-80' : 'max-h-56'
                } w-auto rounded border border-slate-200 dark:border-slate-700 bg-white shadow-xs`}
              />
              <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                <button
                  type="button"
                  disabled={pdfPreview.pageNum <= 1}
                  onClick={() => setPdfPageNum((p) => Math.max(1, p - 1))}
                  className="p-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
                  title="Página anterior"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span>
                  Página <strong>{pdfPreview.pageNum}</strong> de{' '}
                  {pdfPreview.numPages}
                </span>
                <button
                  type="button"
                  disabled={pdfPreview.pageNum >= pdfPreview.numPages}
                  onClick={() =>
                    setPdfPageNum((p) => Math.min(pdfPreview.numPages, p + 1))
                  }
                  className="p-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
                  title="Próxima página"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : docxPreview ? (
            <div className="p-3 space-y-2">
              <div
                className={`${
                  wideMode ? 'max-h-72' : 'max-h-48'
                } overflow-y-auto space-y-1.5 pr-1 text-[11px] leading-relaxed text-slate-700 dark:text-slate-300`}
              >
                {docxPreview.paragraphs.length > 0 ? (
                  docxPreview.paragraphs.map((para, idx) => (
                    <p key={idx} className="break-words">
                      {para}
                    </p>
                  ))
                ) : (
                  <p className="whitespace-pre-wrap break-words">
                    {docxPreview.excerpt}
                  </p>
                )}
              </div>
              <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 tabular-nums">
                Word (.docx) · ~{docxPreview.wordCount} palavras
              </div>
            </div>
          ) : sheetPreview ? (
            <div className="p-2.5 space-y-2">
              {sheetPreview.sheetNames.length > 1 && (
                <div className="flex items-center gap-1 overflow-x-auto pb-1">
                  {sheetPreview.sheetNames.slice(0, 8).map((sName) => {
                    const active =
                      (activeSheetName || sheetPreview.sheetNames[0]) === sName;
                    return (
                      <button
                        key={sName}
                        type="button"
                        onClick={() => setActiveSheetName(sName)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {sName}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="overflow-x-auto rounded border border-slate-200 dark:border-slate-800">
                <table className="w-full border-collapse text-[11px] font-mono">
                  <tbody>
                    {(() => {
                      const activeRows =
                        sheetPreview.sheetsData[
                          activeSheetName || sheetPreview.sheetNames[0]
                        ] ?? [];
                      return activeRows.length > 0 ? (
                        activeRows.map((r, rIdx) => (
                          <tr
                            key={rIdx}
                            className={
                              rIdx === 0
                                ? 'bg-slate-100 dark:bg-slate-800 font-semibold'
                                : 'border-t border-slate-100 dark:border-slate-800'
                            }
                          >
                            {r.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="px-1.5 py-1 truncate max-w-[82px] text-slate-700 dark:text-slate-300 border-r last:border-r-0 border-slate-200/70 dark:border-slate-800"
                              >
                                {cell || '—'}
                              </td>
                            ))}
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td className="p-3 text-center text-slate-400">
                            Planilha vazia
                          </td>
                        </tr>
                      );
                    })()}
                  </tbody>
                </table>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {sheetPreview.sheetNames.length}{' '}
                {sheetPreview.sheetNames.length === 1 ? 'aba' : 'abas'}:{' '}
                {sheetPreview.sheetNames.slice(0, 3).join(', ')}
              </div>
            </div>
          ) : textPreview !== null ? (
            <pre className="p-3 text-[11px] leading-4 font-mono text-slate-700 dark:text-slate-300 max-h-52 overflow-hidden whitespace-pre-wrap break-words">
              {textPreview || '(Arquivo vazio)'}
            </pre>
          ) : (
            <div className="h-32 flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-slate-500">
              {isEncryptedVault ? (
                <Lock className="w-9 h-9 text-amber-500" />
              ) : (
                <FileTypeIcon
                  category={entry.category}
                  extension={entry.extension}
                  className="w-10 h-10"
                />
              )}
              <span className="text-xs">
                {getCategoryLabel(entry.category, entry.extension)}
              </span>
            </div>
          )}
        </div>

        <div className="min-w-0">
          <p className="text-[17px] font-semibold text-slate-900 dark:text-slate-50 truncate" title={entry.name}>{entry.name}</p>
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
            {entry.extension ? `${entry.extension.toUpperCase()} · ` : ''}{getCategoryLabel(entry.category, entry.extension)}{entry.kind === 'file' ? ` · ${formatBytes(entry.size)}` : ''}
          </p>
        </div>

        {/* Primary actions (mockup): Compartilhar + Abrir */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => (onShare ? onShare(entry) : onDownload(entry))}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-[13px] font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              <Share2 className="w-4 h-4" />
              <span>Compartilhar</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenEditor(entry)}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-[13px] font-medium rounded-lg border border-slate-300 dark:border-white/15 text-slate-800 dark:text-slate-100 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
            >
              {isEncryptedVault ? <Unlock className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              <span>{entry.kind === 'directory' ? 'Abrir pasta' : isEncryptedVault ? 'Descriptografar' : 'Abrir'}</span>
            </button>
            <PopoverDetails className="relative shrink-0">
              <summary
                className="list-none cursor-pointer [&::-webkit-details-marker]:hidden inline-flex items-center justify-center px-2.5 py-2.5 rounded-lg border border-slate-300 dark:border-white/15 text-slate-700 dark:text-slate-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                title="Mais ações"
                aria-label="Mais ações"
              >
                <MoreHorizontal className="w-4 h-4" />
              </summary>
              <div className="absolute right-0 top-full mt-1 z-50 w-56 rounded-xl border ld-glass-popover shadow-xl p-2 space-y-1 text-xs">
                {entry.kind === 'file' && (
                  <button type="button" onClick={() => onToggleFavorite(entry)}
                    className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                    {isFavorite ? 'Remover dos favoritos' : 'Favoritar'}
                  </button>
                )}
                {entry.kind === 'file' && (
                  <button type="button" onClick={() => onDownload(entry)}
                    className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                    Baixar
                  </button>
                )}
                {canMutate && (
                  <button type="button" onClick={() => onRename(entry)}
                    className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                    Renomear
                  </button>
                )}
                <button type="button" onClick={() => setActiveTab('activity')}
                  className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                  Atividade
                </button>
                <button type="button" onClick={() => setNotesOpen(true)}
                  className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-slate-100 dark:hover:bg-white/[0.06] text-slate-700 dark:text-slate-200">
                  Notas locais
                </button>
                {canMutate && (
                  <button type="button" onClick={() => onDelete(entry)}
                    className="w-full px-2.5 py-1.5 text-left rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400">
                    Excluir
                  </button>
                )}
              </div>
            </PopoverDetails>
          </div>
        </div>

        {/* Metadata (mockup): Tipo/Tamanho/Local/Modificado/Dimensões */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-[12.5px]">
            <dt className="text-slate-500 dark:text-slate-400">Tipo:</dt>
            <dd className="text-slate-800 dark:text-slate-100 min-w-0">
              {getCategoryLabel(entry.category, entry.extension)}
              {entry.extension ? ` (${entry.extension.toUpperCase()})` : ''}
            </dd>
            {entry.kind === 'file' && (
              <>
                <dt className="text-slate-500 dark:text-slate-400">Tamanho:</dt>
                <dd className="text-slate-800 dark:text-slate-100 tabular-nums min-w-0">
                  {formatBytes(entry.size)} ({entry.size.toLocaleString('pt-BR')} bytes)
                </dd>
              </>
            )}
            <dt className="text-slate-500 dark:text-slate-400">Local:</dt>
            <dd className="text-slate-800 dark:text-slate-100 min-w-0 break-words">
              {entry.parentPath ? entry.parentPath.split('/').join(' > ') : 'Raiz da pasta conectada'}
            </dd>
            {entry.lastModified > 0 && (
              <>
                <dt className="text-slate-500 dark:text-slate-400">Modificado:</dt>
                <dd className="text-slate-800 dark:text-slate-100 tabular-nums min-w-0">
                  {formatDate(entry.lastModified)}
                </dd>
              </>
            )}
            {imageDims && (
              <>
                <dt className="text-slate-500 dark:text-slate-400">Dimensões:</dt>
                <dd className="text-slate-800 dark:text-slate-100 tabular-nums min-w-0">
                  {imageDims}
                </dd>
              </>
            )}
          </dl>
        </div>

        {/* Tags section */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-slate-400" />
              <span>Etiquetas</span>
            </h3>
            <button
              type="button"
              onClick={() => setAddingTag((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              <Plus className="w-3 h-3" />
              <span>Nova</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {availableTags.map((tag) => {
              const assigned = activeTagIds.has(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => onToggleTag(entry.path, tag.id)}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                    assigned
                      ? 'border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: tag.color }}
                  />
                  <span>{tag.name}</span>
                  {assigned && <Check className="w-3 h-3 shrink-0" />}
                </button>
              );
            })}
          </div>

          {addingTag && (
            <form
              onSubmit={handleSubmitNewTag}
              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2"
            >
              <input
                type="text"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                placeholder="Nome da etiqueta..."
                maxLength={24}
                autoFocus
                className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {TAG_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() => setNewTagColor(swatch)}
                      style={{ backgroundColor: swatch }}
                      className={`w-4 h-4 rounded-full ${
                        newTagColor === swatch
                          ? 'ring-2 ring-offset-1 ring-slate-900 dark:ring-white'
                          : ''
                      }`}
                      aria-label={`Cor ${swatch}`}
                    />
                  ))}
                </div>
                <button
                  type="submit"
                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Criar
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <h3 className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">Ações rápidas</h3>

          <div className="ld-quick-actions space-y-0.5">
            {entry.kind === 'file' && (
              <button
                type="button"
                onClick={() => onToggleFavorite(entry)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    isFavorite ? 'text-amber-500 fill-amber-500' : 'text-slate-400'
                  }`}
                />
                <span>{isFavorite ? 'Favorito' : 'Favoritar'}</span>
              </button>
            )}
            {entry.kind === 'file' && (
              <button
                type="button"
                onClick={() => onDownload(entry)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5 text-slate-400" />
                <span>Baixar</span>
              </button>
            )}
            {entry.kind === 'file' && (
              <button
                type="button"
                onClick={() => onEncryptOrDecrypt(entry)}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {isEncryptedVault ? (
                  <>
                    <Unlock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Descriptografar cofre AES-256</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Criptografar (AES-256 .ldenc)</span>
                  </>
                )}
              </button>
            )}
            {canMutate && (
              <button
                type="button"
                onClick={() => onRename(entry)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Pencil className="w-3.5 h-3.5 text-slate-400" />
                <span>Renomear</span>
              </button>
            )}
            {canMutate && (
              <button
                type="button"
                onClick={() => onDelete(entry)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Excluir</span>
              </button>
            )}
          </div>
        </div>
        {/* Local Notes section */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <button
            type="button"
            onClick={() => setNotesOpen((v) => !v)}
            aria-expanded={notesOpen}
            className="w-full flex items-center justify-between text-[13px] font-semibold text-slate-900 dark:text-slate-100"
          >
            <span className="inline-flex items-center gap-1.5">
              <StickyNote className="w-3.5 h-3.5 text-slate-400" />
              Notas locais{entryMeta?.note ? ' (com nota)' : ''}
            </span>
            {notesOpen ? (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400" />
            )}
          </button>
          {notesOpen && (
          <textarea
            rows={3}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onBlur={() => {
              if (noteDraft !== (entryMeta?.note ?? '')) {
                onUpdateNote(entry.path, noteDraft);
              }
            }}
            placeholder="Anote lembretes ou contexto sobre este item (salvo apenas no seu navegador)..."
            className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
          />
          )}
        </div>

        {/* Extra properties, collapsed by default */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setMorePropsOpen((v) => !v)}
            aria-expanded={morePropsOpen}
            className="w-full flex items-center justify-between text-[13px] font-semibold text-slate-900 dark:text-slate-100"
          >
            <span>Mais propriedades</span>
            {morePropsOpen ? (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400" />
            )}
          </button>
          {morePropsOpen && (
            <dl className="mt-3 space-y-2.5 text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Caminho local</dt>
                <dd className="text-slate-700 dark:text-slate-300 font-mono text-[11px] break-all mt-0.5">
                  /{entry.path}
                </dd>
              </div>
            {entry.kind === 'file' && entry.mimeType && (
              <div>
                <dt className="text-slate-500 dark:text-slate-400">MIME</dt>
                <dd className="text-slate-700 dark:text-slate-300 font-mono text-[11px] break-all mt-0.5">
                  {entry.mimeType}
                </dd>
              </div>
            )}
            {entry.kind === 'file' && (
              <div>
                <dt className="text-slate-500 dark:text-slate-400 flex items-center justify-between">
                  <span>Integridade (SHA-256)</span>
                  {sha256 && sha256 !== 'Indisponível' && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(sha256);
                        setCopiedHash(true);
                        setTimeout(() => setCopiedHash(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {copiedHash ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedHash ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  )}
                </dt>
                <dd className="mt-1">
                  {sha256 ? (
                    <span className="font-mono text-[11px] break-all text-slate-600 dark:text-slate-300">
                      {sha256}
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={hashing}
                        onClick={() => void handleComputeSha256()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        {hashing ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Fingerprint className="w-3 h-3 text-slate-400" />
                        )}
                        <span>
                          {hashing ? 'Calculando...' : 'Calcular SHA-256'}
                        </span>
                      </button>
                      {onVerifyIntegrity && (
                        <button
                          type="button"
                          onClick={() => onVerifyIntegrity(entry)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Abrir verificador / manifesto .sha256"
                        >
                          <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          <span>Manifesto</span>
                        </button>
                      )}
                    </div>
                  )}
                </dd>
              </div>
            )}
            {entry.kind === 'file' && snapshotCount > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('activity')}
                  className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                >
                  <History className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span className="tabular-nums">
                    {snapshotCount}{' '}
                    {snapshotCount === 1
                      ? 'versão anterior salva'
                      : 'versões anteriores salvas'}
                  </span>
                </button>
              </div>
            )}
            </dl>
          )}
        </div>
      </div>
      )}
    </aside>
  );
}
