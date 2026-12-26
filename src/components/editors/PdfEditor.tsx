import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  BlendMode,
  LineCapStyle,
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
} from 'pdf-lib';
import JSZip from 'jszip';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Eraser,
  FileCheck2,
  FilePlus,
  FilePlus2,
  FileText,
  FolderArchive,
  Globe,
  Hand,
  Hash,
  Highlighter,
  ImageDown,
  Layers,
  ListTree,
  Loader2,
  Maximize2,
  Minimize2,
  MousePointer2,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Pen,
  PenTool,
  Printer,
  Redo2,
  RotateCcw,
  RotateCw,
  ScanText,
  Scissors,
  ScrollText,
  Search,
  Square,
  Stamp,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  SlidersHorizontal,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
  readEntryFile,
} from '../../services/fileSystem';
import { optimizeFileOnServer } from '../../services/serverApi';
import {
  loadSavedSignatures,
  saveSavedSignatures,
} from '../../services/storage';
import { formatBytes } from '../../utils/fileHelpers';
import {
  createStabilizerState,
  filterInkPoint,
  isPointNearStroke,
  polishStrokePoints,
  renderInkStroke,
  splitStrokeByEraser,
  type InkStabilizerLevel,
  type StabilizerState,
} from '../../utils/inkEngine';
import type {
  KeepDrawingPoint,
  KeepDrawingStroke,
  KeepDrawingToolKind,
  SavedSignature,
} from '../../types/files';
import { isEventInActiveEditorPane, type BaseEditorProps, type EditorHandle } from './types';
import { MenuBar, type MenuBarMenu } from './MenuBar';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ReaderMode = 'acrobat' | 'browser';
type LayoutMode = 'continuous' | 'single' | 'two-page';
type ToolMode = 'select' | 'hand' | 'text' | 'highlight' | 'redact' | 'rect' | 'draw';
type SidebarTab = 'thumbs' | 'outline';
type DrawSubTool = KeepDrawingToolKind | 'eraser';
type EraserMode = 'partial' | 'stroke';
type FitMode = 'none' | 'width' | 'page';

interface PdfAnnotation {
  id: string;
  kind: 'text' | 'highlight' | 'redact' | 'rect' | 'signature';
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  text: string;
  color: string;
  fontSize: number;
  imageDataUrl?: string;
}

interface PdfStroke {
  id: string;
  points: { xPct: number; yPct: number; p?: number }[];
  color: string;
  width: number;
  tool?: KeepDrawingToolKind;
  opacity?: number;
}

interface LogicalPdfPage {
  id: string;
  sourceIdx: number;
  sourcePageIndex: number; // 0-based
  rotationDelta: number; // multiples of 90
  annotations: PdfAnnotation[];
  strokes: PdfStroke[];
}

interface WatermarkConfig {
  enabled: boolean;
  text: string;
  color: string;
  opacity: number;
}

interface SearchBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

interface PdfOutlineNode {
  id: string;
  title: string;
  pageIndex: number | null;
  level: number;
}

interface TextSpanItem {
  key: string;
  str: string;
  left: number;
  top: number;
  fontSize: number;
  scaleX: number;
  angleDeg: number;
}

interface SelectionPopoverState {
  pageIdx: number;
  text: string;
  x: number;
  y: number;
  rects: { xPct: number; yPct: number; wPct: number; hPct: number }[];
}

const HIGHLIGHT_SWATCHES = [
  { label: 'Amarelo', color: '#facc15' },
  { label: 'Verde', color: '#4ade80' },
  { label: 'Azul', color: '#60a5fa' },
  { label: 'Rosa', color: '#f472b6' },
];

const ZOOM_PRESETS = [0.5, 0.75, 1, 1.15, 1.25, 1.5, 1.75, 2, 2.5];

let measureCanvasCtx: CanvasRenderingContext2D | null = null;
function measureTextPx(text: string, fontSize: number): number {
  if (!measureCanvasCtx && typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    measureCanvasCtx = c.getContext('2d');
  }
  if (!measureCanvasCtx) return text.length * fontSize * 0.55;
  measureCanvasCtx.font = `${fontSize}px sans-serif`;
  return measureCanvasCtx.measureText(text).width;
}

function foldSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function hexToPdfRgb(hex: string) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(
    Number.isFinite(r) ? r : 0.1,
    Number.isFinite(g) ? g : 0.1,
    Number.isFinite(b) ? b : 0.1
  );
}

function toWinAnsiSafe(text: string): string {
  return text.replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function describePaperSize(ptW: number, ptH: number): string {
  const mmW = Math.round((ptW / 72) * 25.4);
  const mmH = Math.round((ptH / 72) * 25.4);
  const minD = Math.min(mmW, mmH);
  const maxD = Math.max(mmW, mmH);
  let label = '';
  if (Math.abs(minD - 210) <= 4 && Math.abs(maxD - 297) <= 4) label = ' · A4';
  else if (Math.abs(minD - 216) <= 4 && Math.abs(maxD - 279) <= 4) label = ' · Carta';
  else if (Math.abs(minD - 148) <= 4 && Math.abs(maxD - 210) <= 4) label = ' · A5';
  else if (Math.abs(minD - 297) <= 4 && Math.abs(maxD - 420) <= 4) label = ' · A3';
  return `${mmW} × ${mmH} mm${label}`;
}

function parsePageRangeInput(input: string, maxPages: number): number[] {
  const indices: number[] = [];
  const seen = new Set<number>();
  const tokens = input.split(/[,;\s]+/).filter(Boolean);

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const start = Math.max(1, Math.min(maxPages, Number(rangeMatch[1])));
      const end = Math.max(1, Math.min(maxPages, Number(rangeMatch[2])));
      const step = start <= end ? 1 : -1;
      for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
        const idx = p - 1;
        if (!seen.has(idx)) {
          seen.add(idx);
          indices.push(idx);
        }
      }
    } else if (/^\d+$/.test(token)) {
      const num = Number(token);
      if (num >= 1 && num <= maxPages) {
        const idx = num - 1;
        if (!seen.has(idx)) {
          seen.add(idx);
          indices.push(idx);
        }
      }
    }
  }
  return indices;
}

function clonePages(list: LogicalPdfPage[]): LogicalPdfPage[] {
  return list.map((p) => ({
    ...p,
    annotations: p.annotations.map((a) => ({ ...a })),
    strokes: p.strokes.map((s) => ({
      ...s,
      points: s.points.map((pt) => ({ ...pt })),
    })),
  }));
}

function mergeSelectionRects(
  rawRects: { xPct: number; yPct: number; wPct: number; hPct: number }[]
): { xPct: number; yPct: number; wPct: number; hPct: number }[] {
  const valid = rawRects
    .filter((r) => r.wPct > 0.004 && r.hPct > 0.004)
    .sort((a, b) => (Math.abs(a.yPct - b.yPct) > 0.01 ? a.yPct - b.yPct : a.xPct - b.xPct));

  const merged: { xPct: number; yPct: number; wPct: number; hPct: number }[] = [];
  for (const r of valid) {
    const last = merged[merged.length - 1];
    if (
      last &&
      Math.abs(last.yPct - r.yPct) < Math.max(last.hPct, r.hPct) * 0.6 &&
      r.xPct <= last.xPct + last.wPct + 0.025
    ) {
      const right = Math.max(last.xPct + last.wPct, r.xPct + r.wPct);
      const top = Math.min(last.yPct, r.yPct);
      const bottom = Math.max(last.yPct + last.hPct, r.yPct + r.hPct);
      last.xPct = Math.min(last.xPct, r.xPct);
      last.yPct = top;
      last.wPct = right - last.xPct;
      last.hPct = bottom - top;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

const PDF_INK_LOGICAL_W = 1000;
const PDF_DRAW_INK_SWATCHES = [
  { label: 'Preto', color: '#0f172a' },
  { label: 'Azul', color: '#1d4ed8' },
  { label: 'Vermelho', color: '#dc2626' },
  { label: 'Verde', color: '#059669' },
  { label: 'Roxo', color: '#7c3aed' },
  { label: 'Laranja', color: '#ea580c' },
  { label: 'Amarelo', color: '#facc15' },
];
const PDF_STABILIZER_OPTIONS: { value: InkStabilizerLevel; label: string }[] = [
  { value: 'low', label: 'Natural' },
  { value: 'medium', label: 'Fluido' },
  { value: 'high', label: 'Caligrafia' },
];

function getLogicalInkDims(widthPx: number, heightPx: number) {
  const safeW = Math.max(1, widthPx);
  const safeH = Math.max(1, heightPx);
  const logicalW = PDF_INK_LOGICAL_W;
  const logicalH = Math.max(100, (safeH / safeW) * PDF_INK_LOGICAL_W);
  return { logicalW, logicalH };
}

function pdfStrokeToKeepStroke(
  stroke: PdfStroke,
  logicalW: number,
  logicalH: number,
  basePageWidthPt: number
): KeepDrawingStroke {
  const ptScale = logicalW / Math.max(300, basePageWidthPt || 595);
  const toolKind: KeepDrawingToolKind = stroke.tool ?? 'pen';
  return {
    id: stroke.id,
    tool: toolKind,
    color: stroke.color,
    size: Math.max(1, stroke.width * ptScale),
    opacity: stroke.opacity ?? (toolKind === 'highlighter' ? 0.48 : 1),
    points: stroke.points.map((pt) => ({
      x: pt.xPct * logicalW,
      y: pt.yPct * logicalH,
      p: typeof pt.p === 'number' ? pt.p : 0.55,
    })),
  };
}

function keepPointsToPdfPoints(
  points: KeepDrawingPoint[],
  logicalW: number,
  logicalH: number
): { xPct: number; yPct: number; p: number }[] {
  return points.map((pt) => ({
    xPct: Math.max(0, Math.min(1, pt.x / Math.max(1, logicalW))),
    yPct: Math.max(0, Math.min(1, pt.y / Math.max(1, logicalH))),
    p: Math.max(0.08, Math.min(1, Number(pt.p.toFixed(3)))),
  }));
}

function buildQuadraticSvgPathForPdf(
  points: { xPct: number; yPct: number }[],
  width: number,
  height: number
): string {
  if (points.length < 2) return '';
  const fmt = (n: number) => n.toFixed(2);
  const pts = points.map((p) => ({ x: p.xPct * width, y: p.yPct * height }));
  let d = `M ${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  if (pts.length === 2) {
    d += ` L ${fmt(pts[1].x)} ${fmt(pts[1].y)}`;
    return d;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) * 0.5;
    const midY = (pts[i].y + pts[i + 1].y) * 0.5;
    d += ` Q ${fmt(pts[i].x)} ${fmt(pts[i].y)} ${fmt(midX)} ${fmt(midY)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${fmt(last.x)} ${fmt(last.y)}`;
  return d;
}

function renderSolidHighlighterCurve(
  ctx: CanvasRenderingContext2D,
  pts: KeepDrawingPoint[],
  color: string,
  size: number
) {
  if (pts.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (pts.length === 1) {
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[0].x + 0.1, pts[0].y + 0.1);
  } else {
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) * 0.5;
      const midY = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
  ctx.restore();
}

interface PdfPageThumbnailProps {
  proxy: pdfjsLib.PDFDocumentProxy | undefined;
  sourcePageIndex: number;
  rotationDelta: number;
}

const PdfPageThumbnail = memo(function PdfPageThumbnail({
  proxy,
  sourcePageIndex,
  rotationDelta,
}: PdfPageThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = holderRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '250px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: ReturnType<pdfjsLib.PDFPageProxy['render']> | null = null;

    async function drawThumb() {
      const canvas = canvasRef.current;
      if (!canvas || !proxy) return;
      try {
        const page = await proxy.getPage(sourcePageIndex + 1);
        if (cancelled) return;
        const baseViewport = page.getViewport({
          scale: 1,
          rotation: (page.rotate + rotationDelta) % 360,
        });
        const thumbScale = Math.min(
          112 / baseViewport.width,
          142 / baseViewport.height
        );
        const viewport = page.getViewport({
          scale: Math.max(0.15, thumbScale),
          rotation: (page.rotate + rotationDelta) % 360,
        });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        renderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
      } catch {
        // Ignore cancelled thumbnail renders
      }
    }

    void drawThumb();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [proxy, rotationDelta, sourcePageIndex, visible]);

  return (
    <div ref={holderRef} className="min-h-[118px] flex items-center justify-center">
      <canvas
        ref={canvasRef}
        className="mx-auto block rounded border border-slate-200 dark:border-slate-700 bg-white max-w-full shadow-xs"
      />
    </div>
  );
});

interface PdfPageSurfaceProps {
  page: LogicalPdfPage;
  pageIdx: number;
  totalPages: number;
  proxy: pdfjsLib.PDFDocumentProxy | undefined;
  zoom: number;
  tool: ToolMode;
  searchTerm: string;
  watermark: WatermarkConfig;
  addPageNumbers: boolean;
  isActive: boolean;
  selectedAnnId: string | null;
  editingAnnId: string | null;
  highlightColor: string;
  drawSubTool: DrawSubTool;
  drawColor: string;
  strokeWidth: number;
  eraserSize: number;
  eraserMode: EraserMode;
  stabilizer: InkStabilizerLevel;
  palmRejection: boolean;
  defaultPoints: { width: number; height: number };
  registerNode: (idx: number, el: HTMLDivElement | null) => void;
  onActivatePage: (idx: number) => void;
  onSelectAnnotation: (pageIdx: number, annId: string | null) => void;
  onStartInlineEdit: (pageIdx: number, annId: string) => void;
  onFinishInlineEdit: () => void;
  onUpdateTextAnnotation: (pageIdx: number, annId: string, text: string) => void;
  onAddAnnotationAtClick: (pageIdx: number, xPct: number, yPct: number) => void;
  onAddHighlightRect: (
    pageIdx: number,
    rect: { xPct: number; yPct: number; wPct: number; hPct: number }
  ) => void;
  onStartDragAnnotation: (
    pageIdx: number,
    overlayEl: HTMLDivElement,
    mode: 'move' | 'resize',
    ann: PdfAnnotation,
    clientX: number,
    clientY: number
  ) => void;
  onCommitStroke: (pageIdx: number, stroke: PdfStroke) => void;
  onReplacePageStrokes: (
    pageIdx: number,
    strokes: PdfStroke[],
    snapshotBefore?: PdfStroke[]
  ) => void;
  onStartTouchPan?: (clientX: number, clientY: number) => void;
  onTextSelectionFinished: (
    pageIdx: number,
    overlayEl: HTMLDivElement
  ) => void;
  onReportBaseSize?: (pts: { width: number; height: number }) => void;
}

const PdfPageSurface = memo(function PdfPageSurface({
  page,
  pageIdx,
  totalPages,
  proxy,
  zoom,
  tool,
  searchTerm,
  watermark,
  addPageNumbers,
  isActive,
  selectedAnnId,
  editingAnnId,
  highlightColor,
  drawSubTool,
  drawColor,
  strokeWidth,
  eraserSize,
  eraserMode,
  stabilizer,
  palmRejection,
  defaultPoints,
  registerNode,
  onActivatePage,
  onSelectAnnotation,
  onStartInlineEdit,
  onFinishInlineEdit,
  onUpdateTextAnnotation,
  onAddAnnotationAtClick,
  onAddHighlightRect,
  onStartDragAnnotation,
  onCommitStroke,
  onReplacePageStrokes,
  onStartTouchPan,
  onTextSelectionFinished,
  onReportBaseSize,
}: PdfPageSurfaceProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement>(null);
  const highlighterCanvasRef = useRef<HTMLCanvasElement>(null);
  const liveInkCanvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const renderTaskRef = useRef<ReturnType<pdfjsLib.PDFPageProxy['render']> | null>(
    null
  );

  // Refs to keep page rendering isolated from active-page / search re-renders (prevents flashing!)
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const onReportBaseSizeRef = useRef(onReportBaseSize);
  onReportBaseSizeRef.current = onReportBaseSize;
  const basePtsRef = useRef<{ width: number; height: number }>({
    width: defaultPoints.width,
    height: defaultPoints.height,
  });
  const lastReportedPtsRef = useRef<{ width: number; height: number } | null>(null);

  const textCacheRef = useRef<{
    pdfPage: pdfjsLib.PDFPageProxy;
    items: Awaited<ReturnType<pdfjsLib.PDFPageProxy['getTextContent']>>['items'];
    effectiveRotation: number;
  } | null>(null);
  const [textCacheVersion, setTextCacheVersion] = useState(0);

  const [inView, setInView] = useState(pageIdx < 3);
  const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
    width: Math.round(defaultPoints.width * zoom),
    height: Math.round(defaultPoints.height * zoom),
  });
  const [textSpans, setTextSpans] = useState<TextSpanItem[]>([]);
  const [searchBoxes, setSearchBoxes] = useState<SearchBox[]>([]);
  const [draftHighlight, setDraftHighlight] = useState<{
    startXPct: number;
    startYPct: number;
    curXPct: number;
    curYPct: number;
  } | null>(null);

  // Keep-style live drawing & eraser refs (zero React re-renders during writing!)
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const isTempHardwareEraserRef = useRef(false);
  const stabilizerStateRef = useRef<StabilizerState>(createStabilizerState());
  const activeStrokeRef = useRef<KeepDrawingStroke | null>(null);
  const liveRafRef = useRef<number | null>(null);
  const pageStrokesRef = useRef<PdfStroke[]>(page.strokes);
  pageStrokesRef.current = page.strokes;
  const eraserSnapshotRef = useRef<PdfStroke[] | null>(null);
  const eraserHistoryPushedRef = useRef(false);
  const skipNextClickHighlightRef = useRef(false);

  const setCombinedRef = useCallback(
    (el: HTMLDivElement | null) => {
      wrapperRef.current = el;
      registerNode(pageIdx, el);
    },
    [pageIdx, registerNode]
  );

  // Lazy-render pages near the viewport (650px buffer above/below)
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const hit = entries.some((e) => e.isIntersecting);
        if (hit) setInView(true);
      },
      { rootMargin: '650px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Update placeholder dimensions cleanly when zoom changes before page is rendered
  useEffect(() => {
    if (!inView) {
      setPageDims({
        width: Math.round(defaultPoints.width * zoom),
        height: Math.round(defaultPoints.height * zoom),
      });
    }
  }, [defaultPoints.height, defaultPoints.width, inView, zoom]);

  // Report base dimensions cleanly if active page becomes active without needing bitmap re-render
  useEffect(() => {
    if (!isActive || !onReportBaseSizeRef.current) return;
    const pts = basePtsRef.current;
    const prev = lastReportedPtsRef.current;
    if (
      !prev ||
      Math.abs(prev.width - pts.width) > 0.5 ||
      Math.abs(prev.height - pts.height) > 0.5
    ) {
      lastReportedPtsRef.current = { width: pts.width, height: pts.height };
      onReportBaseSizeRef.current({ width: pts.width, height: pts.height });
    }
  }, [isActive]);

  // 1) Render PDF page bitmap onto an offscreen canvas first -> atomic swap (ZERO flashing!)
  useEffect(() => {
    if (!inView || !proxy) return;
    let cancelled = false;

    async function renderPageBitmap() {
      renderTaskRef.current?.cancel();
      try {
        const pdfPage = await proxy!.getPage(page.sourcePageIndex + 1);
        if (cancelled) return;

        const effectiveRotation = (pdfPage.rotate + page.rotationDelta) % 360;
        const baseVp = pdfPage.getViewport({
          scale: 1,
          rotation: effectiveRotation,
        });
        basePtsRef.current = { width: baseVp.width, height: baseVp.height };

        if (isActiveRef.current && onReportBaseSizeRef.current) {
          const prev = lastReportedPtsRef.current;
          if (
            !prev ||
            Math.abs(prev.width - baseVp.width) > 0.5 ||
            Math.abs(prev.height - baseVp.height) > 0.5
          ) {
            lastReportedPtsRef.current = {
              width: baseVp.width,
              height: baseVp.height,
            };
            onReportBaseSizeRef.current({
              width: baseVp.width,
              height: baseVp.height,
            });
          }
        }

        const viewport = pdfPage.getViewport({
          scale: zoom,
          rotation: effectiveRotation,
        });

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const offscreen = document.createElement('canvas');
        offscreen.width = Math.max(1, Math.floor(viewport.width * dpr));
        offscreen.height = Math.max(1, Math.floor(viewport.height * dpr));
        const offCtx = offscreen.getContext('2d');
        if (!offCtx) return;

        offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const task = pdfPage.render({
          canvasContext: offCtx,
          viewport,
          canvas: offscreen,
        });
        renderTaskRef.current = task;
        await task.promise;
        if (cancelled) return;

        const displayCanvas = canvasRef.current;
        if (displayCanvas) {
          displayCanvas.width = offscreen.width;
          displayCanvas.height = offscreen.height;
          displayCanvas.style.width = `${viewport.width}px`;
          displayCanvas.style.height = `${viewport.height}px`;
          const displayCtx = displayCanvas.getContext('2d');
          if (displayCtx) {
            displayCtx.setTransform(1, 0, 0, 1, 0, 0);
            displayCtx.drawImage(offscreen, 0, 0);
          }
        }

        setPageDims((prev) =>
          Math.abs(prev.width - viewport.width) > 0.5 ||
          Math.abs(prev.height - viewport.height) > 0.5
            ? { width: viewport.width, height: viewport.height }
            : prev
        );
      } catch (err) {
        if (
          err instanceof Error &&
          err.name !== 'RenderingCancelledException'
        ) {
          // ignore transient render cancellation
        }
      }
    }

    void renderPageBitmap();
    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [inView, page.rotationDelta, page.sourcePageIndex, proxy, zoom]);

  // 2) Cache getTextContent() per page/rotation (independent of zoom, search, or active state!)
  useEffect(() => {
    if (!inView || !proxy) return;
    let cancelled = false;

    async function loadTextCache() {
      try {
        const pdfPage = await proxy!.getPage(page.sourcePageIndex + 1);
        if (cancelled) return;
        const effectiveRotation = (pdfPage.rotate + page.rotationDelta) % 360;
        const content = await pdfPage.getTextContent();
        if (cancelled) return;
        textCacheRef.current = {
          pdfPage,
          items: content.items,
          effectiveRotation,
        };
        setTextCacheVersion((v) => v + 1);
      } catch {
        // Ignore transient cleanup
      }
    }

    void loadTextCache();
    return () => {
      cancelled = true;
    };
  }, [inView, page.rotationDelta, page.sourcePageIndex, proxy]);

  // 3) Recompute selectable spans & search match boxes purely in memory (instant, zero flicker!)
  useEffect(() => {
    const cached = textCacheRef.current;
    if (!cached) return;

    const viewport = cached.pdfPage.getViewport({
      scale: zoom,
      rotation: cached.effectiveRotation,
    });

    const foldedQuery = foldSearch(searchTerm.trim());
    const spans: TextSpanItem[] = [];
    const boxes: SearchBox[] = [];

    cached.items.forEach((rawItem, idx) => {
      if (!('str' in rawItem) || !rawItem.str) return;
      const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
      const fontHeight = Math.max(6, Math.hypot(tx[2], tx[3]));
      const angleDeg = (Math.atan2(tx[1], tx[0]) * 180) / Math.PI;
      const left = tx[4];
      const top = tx[5] - fontHeight * 0.88;

      let scaleX = 1;
      if (rawItem.width && rawItem.width > 0 && rawItem.str.trim().length > 0) {
        const targetW = rawItem.width * viewport.scale;
        const measured = measureTextPx(rawItem.str, fontHeight);
        if (measured > 0) {
          scaleX = Math.max(0.5, Math.min(2.2, targetW / measured));
        }
      }

      spans.push({
        key: `t-${idx}`,
        str: rawItem.str,
        left,
        top,
        fontSize: fontHeight,
        scaleX,
        angleDeg,
      });

      if (foldedQuery && foldSearch(rawItem.str).includes(foldedQuery)) {
        const itemW = Math.max(14, (rawItem.width || 24) * viewport.scale);
        boxes.push({
          xPct: Math.max(0, Math.min(0.98, left / viewport.width)),
          yPct: Math.max(0, Math.min(0.98, top / viewport.height)),
          wPct: Math.min(1, itemW / viewport.width),
          hPct: Math.min(0.15, (fontHeight * 1.15) / viewport.height),
        });
      }
    });

    setTextSpans(spans);
    setSearchBoxes(boxes);
  }, [textCacheVersion, zoom, searchTerm]);

  // Keep-style committed ink rendering (Pen/Marker canvas + Multiply Highlighter canvas)
  const computeInkBacking = useCallback(() => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayW = Math.max(1, Math.round(pageDims.width));
    const displayH = Math.max(1, Math.round(pageDims.height));
    const pixelW = Math.max(1, Math.round(displayW * dpr));
    const pixelH = Math.max(1, Math.round(displayH * dpr));
    const { logicalW, logicalH } = getLogicalInkDims(displayW, displayH);
    return {
      pixelW,
      pixelH,
      scaleX: pixelW / logicalW,
      scaleY: pixelH / logicalH,
      logicalW,
      logicalH,
    };
  }, [pageDims.height, pageDims.width]);

  const redrawCommittedInk = useCallback(() => {
    const { pixelW, pixelH, scaleX, scaleY, logicalW, logicalH } =
      computeInkBacking();
    const baseW = basePtsRef.current.width || defaultPoints.width;

    const penCanvas = inkCanvasRef.current;
    if (penCanvas) {
      if (penCanvas.width !== pixelW || penCanvas.height !== pixelH) {
        penCanvas.width = pixelW;
        penCanvas.height = pixelH;
      }
      const ctx = penCanvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, pixelW, pixelH);
        ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        for (const st of page.strokes) {
          if ((st.tool ?? 'pen') === 'highlighter') continue;
          const keepStroke = pdfStrokeToKeepStroke(st, logicalW, logicalH, baseW);
          renderInkStroke(ctx, keepStroke);
        }
      }
    }

    const hlCanvas = highlighterCanvasRef.current;
    if (hlCanvas) {
      if (hlCanvas.width !== pixelW || hlCanvas.height !== pixelH) {
        hlCanvas.width = pixelW;
        hlCanvas.height = pixelH;
      }
      const ctx = hlCanvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, pixelW, pixelH);
        ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        for (const st of page.strokes) {
          if (st.tool !== 'highlighter') continue;
          const keepStroke = pdfStrokeToKeepStroke(st, logicalW, logicalH, baseW);
          renderSolidHighlighterCurve(
            ctx,
            keepStroke.points,
            keepStroke.color,
            keepStroke.size
          );
        }
      }
    }

    const liveCanvas = liveInkCanvasRef.current;
    if (liveCanvas && (liveCanvas.width !== pixelW || liveCanvas.height !== pixelH)) {
      liveCanvas.width = pixelW;
      liveCanvas.height = pixelH;
    }
  }, [computeInkBacking, defaultPoints.width, page.strokes]);

  useEffect(() => {
    redrawCommittedInk();
  }, [redrawCommittedInk]);

  const redrawLiveInk = useCallback(() => {
    liveRafRef.current = null;
    const liveCanvas = liveInkCanvasRef.current;
    if (!liveCanvas) return;
    const { pixelW, pixelH, scaleX, scaleY } = computeInkBacking();
    if (liveCanvas.width !== pixelW || liveCanvas.height !== pixelH) {
      liveCanvas.width = pixelW;
      liveCanvas.height = pixelH;
    }
    const ctx = liveCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixelW, pixelH);

    const active = activeStrokeRef.current;
    if (!active) return;

    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    if (active.tool === 'highlighter') {
      renderSolidHighlighterCurve(ctx, active.points, active.color, active.size);
    } else {
      renderInkStroke(ctx, active);
    }
  }, [computeInkBacking]);

  const scheduleLiveInkRedraw = useCallback(() => {
    if (liveRafRef.current === null) {
      liveRafRef.current = window.requestAnimationFrame(redrawLiveInk);
    }
  }, [redrawLiveInk]);

  useEffect(() => {
    return () => {
      if (liveRafRef.current !== null) {
        window.cancelAnimationFrame(liveRafRef.current);
      }
    };
  }, []);

  const clientToLogicalInk = useCallback(
    (clientX: number, clientY: number) => {
      const el = wrapperRef.current;
      if (!el) return { x: 0, y: 0, logicalW: PDF_INK_LOGICAL_W, logicalH: 1414 };
      const rect = el.getBoundingClientRect();
      const { logicalW, logicalH } = getLogicalInkDims(rect.width, rect.height);
      const x = Math.max(
        0,
        Math.min(logicalW, ((clientX - rect.left) / Math.max(1, rect.width)) * logicalW)
      );
      const y = Math.max(
        0,
        Math.min(logicalH, ((clientY - rect.top) / Math.max(1, rect.height)) * logicalH)
      );
      return { x, y, logicalW, logicalH };
    },
    []
  );

  const updateCustomCursor = useCallback(
    (clientX: number, clientY: number, visible: boolean) => {
      const cursorEl = cursorRef.current;
      const el = wrapperRef.current;
      if (!cursorEl || !el) return;
      if (!visible || tool !== 'draw') {
        cursorEl.style.opacity = '0';
        return;
      }
      const rect = el.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      if (localX < 0 || localY < 0 || localX > rect.width || localY > rect.height) {
        cursorEl.style.opacity = '0';
        return;
      }
      cursorEl.style.opacity = '1';
      cursorEl.style.transform = `translate3d(${localX}px, ${localY}px, 0)`;
    },
    [tool]
  );

  const applyEraserAtLogical = useCallback(
    (x: number, y: number, logicalW: number, logicalH: number) => {
      const currStrokes = pageStrokesRef.current;
      if (currStrokes.length === 0) return;

      const baseW = basePtsRef.current.width || defaultPoints.width;
      const ptScale = logicalW / Math.max(300, baseW || 595);
      const radius = Math.max(4, eraserSize * 0.5 * ptScale);

      let changed = false;
      const nextStrokes: PdfStroke[] = [];

      for (const st of currStrokes) {
        const keepSt = pdfStrokeToKeepStroke(st, logicalW, logicalH, baseW);
        if (eraserMode === 'stroke') {
          if (isPointNearStroke(keepSt, x, y, radius)) {
            changed = true;
          } else {
            nextStrokes.push(st);
          }
        } else {
          const splitResult = splitStrokeByEraser(keepSt, x, y, radius);
          if (splitResult !== null) {
            changed = true;
            for (const piece of splitResult) {
              nextStrokes.push({
                ...st,
                id: piece.id,
                points: keepPointsToPdfPoints(piece.points, logicalW, logicalH),
              });
            }
          } else {
            nextStrokes.push(st);
          }
        }
      }

      if (changed) {
        let snapshotToCommit: PdfStroke[] | undefined;
        if (!eraserHistoryPushedRef.current && eraserSnapshotRef.current) {
          snapshotToCommit = eraserSnapshotRef.current;
          eraserHistoryPushedRef.current = true;
        }
        pageStrokesRef.current = nextStrokes;
        onReplacePageStrokes(pageIdx, nextStrokes, snapshotToCommit);
      }
    },
    [defaultPoints.width, eraserMode, eraserSize, onReplacePageStrokes, pageIdx]
  );

  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    onActivatePage(pageIdx);
    if (tool === 'draw' || tool === 'hand') return;
    if (tool === 'highlight' && skipNextClickHighlightRef.current) {
      skipNextClickHighlightRef.current = false;
      return;
    }
    if (tool === 'select') {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        onSelectAnnotation(pageIdx, null);
      }
      return;
    }

    const el = wrapperRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const xPct = Math.max(0.02, Math.min(0.88, (e.clientX - rect.left) / rect.width));
    const yPct = Math.max(0.02, Math.min(0.92, (e.clientY - rect.top) / rect.height));
    onAddAnnotationAtClick(pageIdx, xPct, yPct);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === 'highlight' && wrapperRef.current && e.button === 0) {
      skipNextClickHighlightRef.current = false;
      onActivatePage(pageIdx);
      const rect = wrapperRef.current.getBoundingClientRect();
      const xPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const yPct = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      e.currentTarget.setPointerCapture(e.pointerId);
      setDraftHighlight({
        startXPct: xPct,
        startYPct: yPct,
        curXPct: xPct,
        curYPct: yPct,
      });
      return;
    }

    if (tool !== 'draw' || !wrapperRef.current) return;
    onActivatePage(pageIdx);

    if (palmRejection && e.pointerType === 'touch') {
      onStartTouchPan?.(e.clientX, e.clientY);
      return;
    }

    if (e.button !== 0 && e.button !== 5) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;
    isDrawingRef.current = true;
    updateCustomCursor(e.clientX, e.clientY, true);

    const isHardwareEraser =
      e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);
    isTempHardwareEraserRef.current = isHardwareEraser;
    const effectiveSubTool: DrawSubTool = isHardwareEraser ? 'eraser' : drawSubTool;

    const { x, y, logicalW, logicalH } = clientToLogicalInk(e.clientX, e.clientY);

    if (effectiveSubTool === 'eraser') {
      eraserSnapshotRef.current = pageStrokesRef.current.map((s) => ({
        ...s,
        points: s.points.map((pt) => ({ ...pt })),
      }));
      eraserHistoryPushedRef.current = false;
      applyEraserAtLogical(x, y, logicalW, logicalH);
      return;
    }

    const baseW = basePtsRef.current.width || defaultPoints.width;
    const ptScale = logicalW / Math.max(300, baseW || 595);
    const logicalSize = Math.max(1, strokeWidth * ptScale);
    const pressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.55;

    stabilizerStateRef.current = createStabilizerState();
    const firstPt = filterInkPoint(
      stabilizerStateRef.current,
      x,
      y,
      pressure,
      e.timeStamp || performance.now(),
      stabilizer
    );

    activeStrokeRef.current = {
      id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tool: effectiveSubTool,
      color: drawColor,
      size: logicalSize,
      opacity: effectiveSubTool === 'highlighter' ? 0.48 : 1,
      points: firstPt ? [firstPt] : [{ x, y, p: pressure }],
    };
    scheduleLiveInkRedraw();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === 'highlight' && draftHighlight && wrapperRef.current) {
      const rect = wrapperRef.current.getBoundingClientRect();
      const xPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const yPct = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      setDraftHighlight((prev) =>
        prev ? { ...prev, curXPct: xPct, curYPct: yPct } : null
      );
      return;
    }

    if (tool !== 'draw') return;
    updateCustomCursor(e.clientX, e.clientY, true);

    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    if (palmRejection && e.pointerType === 'touch') return;

    const effectiveSubTool: DrawSubTool = isTempHardwareEraserRef.current
      ? 'eraser'
      : drawSubTool;

    const nativeEvent = e.nativeEvent as PointerEvent;
    const samples: PointerEvent[] =
      typeof nativeEvent.getCoalescedEvents === 'function'
        ? nativeEvent.getCoalescedEvents()
        : [];
    const eventsToProcess = samples.length > 0 ? samples : [nativeEvent];

    if (effectiveSubTool === 'eraser') {
      for (const ev of eventsToProcess) {
        const { x, y, logicalW, logicalH } = clientToLogicalInk(ev.clientX, ev.clientY);
        applyEraserAtLogical(x, y, logicalW, logicalH);
      }
      return;
    }

    const active = activeStrokeRef.current;
    if (!active) return;

    let added = false;
    for (const ev of eventsToProcess) {
      const pt = clientToLogicalInk(ev.clientX, ev.clientY);
      let targetX = pt.x;
      let targetY = pt.y;
      if (ev.shiftKey && active.points.length > 0) {
        const origin = active.points[0];
        if (Math.abs(pt.x - origin.x) >= Math.abs(pt.y - origin.y)) {
          targetY = origin.y;
        } else {
          targetX = origin.x;
        }
      }
      const pressure =
        ev.pointerType === 'pen' && ev.pressure > 0 ? ev.pressure : 0.55;
      const filtered = filterInkPoint(
        stabilizerStateRef.current,
        targetX,
        targetY,
        pressure,
        ev.timeStamp || performance.now(),
        stabilizer
      );
      if (filtered) {
        active.points.push(filtered);
        added = true;
      }
    }

    if (added) {
      scheduleLiveInkRedraw();
    }
  };

  const finishPointerDrawOrHighlight = (e?: React.PointerEvent<HTMLDivElement>) => {
    if (tool === 'highlight' && draftHighlight) {
      const minX = Math.min(draftHighlight.startXPct, draftHighlight.curXPct);
      const maxX = Math.max(draftHighlight.startXPct, draftHighlight.curXPct);
      const minY = Math.min(draftHighlight.startYPct, draftHighlight.curYPct);
      const maxY = Math.max(draftHighlight.startYPct, draftHighlight.curYPct);
      const wPct = maxX - minX;
      const hPct = maxY - minY;
      setDraftHighlight(null);

      if (wPct > 0.015 || hPct > 0.015) {
        skipNextClickHighlightRef.current = true;
        onAddHighlightRect(pageIdx, {
          xPct: Math.max(0.01, minX),
          yPct: Math.max(0.01, minY),
          wPct: Math.max(0.03, Math.min(0.98 - minX, wPct)),
          hPct: Math.max(0.022, Math.min(0.98 - minY, hPct)),
        });
      }
      return;
    }

    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    const wasHwEraser = isTempHardwareEraserRef.current;
    isTempHardwareEraserRef.current = false;
    const effectiveSubTool: DrawSubTool = wasHwEraser ? 'eraser' : drawSubTool;

    if (effectiveSubTool === 'eraser') {
      eraserSnapshotRef.current = null;
      eraserHistoryPushedRef.current = false;
      return;
    }

    const raw = activeStrokeRef.current;
    activeStrokeRef.current = null;
    scheduleLiveInkRedraw();

    if (raw && raw.points.length > 0 && wrapperRef.current) {
      const rect = wrapperRef.current.getBoundingClientRect();
      const { logicalW, logicalH } = getLogicalInkDims(rect.width, rect.height);
      if (e) {
        const endPt = clientToLogicalInk(e.clientX, e.clientY);
        const last = raw.points[raw.points.length - 1];
        if (Math.hypot(endPt.x - last.x, endPt.y - last.y) > 0.8) {
          raw.points.push({
            x: endPt.x,
            y: endPt.y,
            p: Math.max(0.2, last.p * 0.85),
          });
        }
      }
      const polished = polishStrokePoints(raw.points, stabilizer);
      onCommitStroke(pageIdx, {
        id: raw.id,
        tool: raw.tool,
        color: raw.color,
        width: strokeWidth,
        opacity: raw.opacity,
        points: keepPointsToPdfPoints(polished, logicalW, logicalH),
      });
    }
  };

  const cursorDiameterPx = useMemo(() => {
    const baseW = basePtsRef.current.width || defaultPoints.width || 595;
    const scale = pageDims.width / Math.max(1, baseW);
    const activeW = drawSubTool === 'eraser' ? eraserSize : strokeWidth;
    return Math.max(6, activeW * scale);
  }, [defaultPoints.width, drawSubTool, eraserSize, pageDims.width, strokeWidth]);

  return (
    <div className="flex flex-col items-center">
      <div
        ref={setCombinedRef}
        data-page-idx={pageIdx}
        onClick={handleSurfaceClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointerDrawOrHighlight(e)}
        onPointerCancel={() => finishPointerDrawOrHighlight()}
        onPointerLeave={() => {
          if (cursorRef.current) cursorRef.current.style.opacity = '0';
        }}
        onMouseUp={() => {
          if (tool === 'select' && wrapperRef.current) {
            onTextSelectionFinished(pageIdx, wrapperRef.current);
          }
        }}
        style={{
          width: `${pageDims.width}px`,
          height: `${pageDims.height}px`,
        }}
        className={`relative isolate bg-white shadow-[0_6px_24px_rgba(0,0,0,0.38)] shrink-0 transition-shadow ${
          isActive ? 'ring-2 ring-blue-500/80' : 'ring-1 ring-black/25'
        } ${
          tool === 'draw'
            ? 'cursor-none touch-none select-none'
            : tool === 'hand'
              ? 'cursor-grab select-none'
              : tool === 'highlight'
                ? 'cursor-crosshair select-none'
                : tool !== 'select'
                  ? 'cursor-cell select-none'
                  : 'cursor-text'
        }`}
      >
        <canvas ref={canvasRef} className="block" />

        {/* Real Selectable PDF Text Layer (Acrobat Reader text selection) */}
        {inView && textSpans.length > 0 && (
          <div
            className={`ld-pdf-text-layer ${
              tool === 'select' ? 'pointer-events-auto select-text' : 'pointer-events-none select-none'
            }`}
          >
            {textSpans.map((sp) => (
              <span
                key={sp.key}
                style={{
                  left: `${sp.left}px`,
                  top: `${sp.top}px`,
                  fontSize: `${sp.fontSize}px`,
                  transform:
                    sp.angleDeg !== 0
                      ? `rotate(${sp.angleDeg}deg) scaleX(${sp.scaleX})`
                      : `scaleX(${sp.scaleX})`,
                }}
              >
                {sp.str}
              </span>
            ))}
          </div>
        )}

        {/* Live Search Match Highlights Overlay (multiply so underlying text stays crisp) */}
        {searchBoxes.map((box, idx) => (
          <div
            key={`sbox-${idx}`}
            style={{
              left: `${box.xPct * 100}%`,
              top: `${box.yPct * 100}%`,
              width: `${box.wPct * 100}%`,
              height: `${box.hPct * 100}%`,
              mixBlendMode: 'multiply',
            }}
            className="absolute pointer-events-none rounded-xs bg-amber-300/75 ring-1 ring-amber-500/90"
          />
        ))}

        {/* Watermark live preview */}
        {watermark.enabled && watermark.text.trim() && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center overflow-hidden">
            <span
              style={{
                color: watermark.color,
                opacity: watermark.opacity,
                fontSize: `${Math.max(
                  24,
                  Math.min(72, Math.floor(Math.min(pageDims.width, pageDims.height) * 0.085))
                )}px`,
                transform: 'rotate(-45deg)',
              }}
              className="font-semibold tracking-wider whitespace-nowrap select-none"
            >
              {watermark.text}
            </span>
          </div>
        )}

        {/* Page Number Footer Preview */}
        {addPageNumbers && (
          <div className="absolute bottom-2 inset-x-0 text-center pointer-events-none text-[11px] font-sans text-slate-600 tabular-nums">
            Página {pageIdx + 1} de {totalPages}
          </div>
        )}

        {/* Keep-style Highlighter Ink Canvas (Multiply blend keeps PDF text crisp black) */}
        <canvas
          ref={highlighterCanvasRef}
          style={{ mixBlendMode: 'multiply', opacity: 0.48 }}
          className="absolute inset-0 w-full h-full pointer-events-none"
        />

        {/* Keep-style Pen & Marker Committed Ink Canvas */}
        <canvas
          ref={inkCanvasRef}
          className="absolute inset-0 w-full h-full pointer-events-none"
        />

        {/* Keep-style Zero-Lag Live Stroke Canvas */}
        <canvas
          ref={liveInkCanvasRef}
          style={
            drawSubTool === 'highlighter'
              ? { mixBlendMode: 'multiply', opacity: 0.48 }
              : undefined
          }
          className="absolute inset-0 w-full h-full pointer-events-none"
        />

        {/* Drag-to-Highlight live preview */}
        {draftHighlight && (
          <div
            style={{
              left: `${Math.min(draftHighlight.startXPct, draftHighlight.curXPct) * 100}%`,
              top: `${Math.min(draftHighlight.startYPct, draftHighlight.curYPct) * 100}%`,
              width: `${Math.max(0.01, Math.abs(draftHighlight.curXPct - draftHighlight.startXPct)) * 100}%`,
              height: `${Math.max(0.02, Math.abs(draftHighlight.curYPct - draftHighlight.startYPct)) * 100}%`,
              backgroundColor: highlightColor,
              opacity: 0.48,
              mixBlendMode: 'multiply',
            }}
            className="absolute pointer-events-none rounded-xs"
          />
        )}

        {/* Interactive Annotations Layer */}
        {page.annotations.map((ann) => {
          const isSelected = ann.id === selectedAnnId && isActive;
          const isEditingText =
            ann.kind === 'text' && ann.id === editingAnnId && isActive;
          const isHighlight = ann.kind === 'highlight';
          return (
            <div
              key={ann.id}
              onClick={(e) => {
                if (tool === 'draw') return;
                e.stopPropagation();
                onSelectAnnotation(pageIdx, ann.id);
              }}
              onDoubleClick={(e) => {
                if (ann.kind === 'text') {
                  e.stopPropagation();
                  onStartInlineEdit(pageIdx, ann.id);
                }
              }}
              onPointerDown={(e) => {
                if (isEditingText || tool !== 'select' || !wrapperRef.current) return;
                e.stopPropagation();
                onSelectAnnotation(pageIdx, ann.id);
                onStartDragAnnotation(
                  pageIdx,
                  wrapperRef.current,
                  'move',
                  ann,
                  e.clientX,
                  e.clientY
                );
              }}
              style={{
                left: `${ann.xPct * 100}%`,
                top: `${ann.yPct * 100}%`,
                width: ann.kind !== 'text' ? `${ann.wPct * 100}%` : undefined,
                height: ann.kind !== 'text' ? `${ann.hPct * 100}%` : undefined,
                backgroundColor: isHighlight
                  ? ann.color
                  : ann.kind === 'redact'
                    ? '#0f172a'
                    : undefined,
                opacity: isHighlight ? 0.48 : undefined,
                mixBlendMode: isHighlight ? 'multiply' : undefined,
                border: ann.kind === 'rect' ? `2px solid ${ann.color}` : undefined,
              }}
              className={`absolute ${
                tool === 'draw' ? 'pointer-events-none' : ''
              } ${
                isEditingText ? 'cursor-text' : 'cursor-move select-none'
              } ${
                isSelected
                  ? 'ring-2 ring-blue-500 ring-offset-1'
                  : 'hover:ring-1 hover:ring-blue-400/70'
              }`}
            >
              {ann.kind === 'text' &&
                (isEditingText ? (
                  <textarea
                    autoFocus
                    rows={Math.max(1, ann.text.split('\n').length)}
                    value={ann.text}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      onUpdateTextAnnotation(pageIdx, ann.id, e.target.value)
                    }
                    onBlur={onFinishInlineEdit}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
                        e.preventDefault();
                        onFinishInlineEdit();
                      }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                    style={{
                      color: ann.color,
                      fontSize: `${Math.max(10, ann.fontSize * zoom)}px`,
                    }}
                    placeholder="Digite sua anotação..."
                    className="font-sans leading-tight bg-white/90 px-1.5 py-0.5 rounded-xs border border-blue-500 outline-none resize-none min-w-[140px]"
                  />
                ) : (
                  <div
                    style={{
                      color: ann.color,
                      fontSize: `${Math.max(10, ann.fontSize * zoom)}px`,
                    }}
                    title="Clique duas vezes para editar o texto"
                    className="font-sans whitespace-pre px-1 leading-tight"
                  >
                    {ann.text || 'Texto'}
                  </div>
                ))}

              {ann.kind === 'signature' && ann.imageDataUrl && (
                <img
                  src={ann.imageDataUrl}
                  alt={ann.text || 'Assinatura'}
                  draggable={false}
                  className="w-full h-full object-contain pointer-events-none select-none"
                />
              )}

              {ann.kind !== 'text' && isSelected && (
                <div
                  onPointerDown={(e) => {
                    if (!wrapperRef.current) return;
                    e.stopPropagation();
                    onStartDragAnnotation(
                      pageIdx,
                      wrapperRef.current,
                      'resize',
                      ann,
                      e.clientX,
                      e.clientY
                    );
                  }}
                  className="absolute -right-1.5 -bottom-1.5 w-3 h-3 rounded-full bg-blue-600 border-2 border-white cursor-nwse-resize"
                  title="Redimensionar"
                />
              )}
            </div>
          );
        })}

        {/* Keep-style precision circular ink/eraser cursor */}
        {tool === 'draw' && (
          <div
            ref={cursorRef}
            style={{
              width: `${cursorDiameterPx}px`,
              height: `${cursorDiameterPx}px`,
              marginLeft: `${-cursorDiameterPx / 2}px`,
              marginTop: `${-cursorDiameterPx / 2}px`,
              borderColor: drawSubTool === 'eraser' ? '#ef4444' : drawColor,
              backgroundColor:
                drawSubTool === 'eraser'
                  ? 'rgba(239, 68, 68, 0.14)'
                  : drawSubTool === 'highlighter'
                    ? `${drawColor}44`
                    : 'transparent',
              opacity: 0,
            }}
            className="pointer-events-none absolute left-0 top-0 rounded-full border-2 shadow-2xs z-30 transition-opacity duration-75"
          />
        )}
      </div>
    </div>
  );
});

export const PdfEditor = forwardRef<EditorHandle, BaseEditorProps>(
  function PdfEditor(
    {
      entry,
      onDirtyChange,
      onError,
      onSaveCompanionFile,
      onActivePdfToolChange,
      onSendSelectionToKeep,
    },
    ref
  ) {
    const [loading, setLoading] = useState(true);
    const [readerMode, setReaderMode] = useState<ReaderMode>('acrobat');
    // Phones: the PDF toolbar is collapsed behind a toggle; the menu bar reaches everything.
    const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);
    const [layoutMode, setLayoutMode] = useState<LayoutMode>('continuous');
    // The page-thumbnail panel would cover half a phone screen, so it starts closed there.
    const [sidebarOpen, setSidebarOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 768);
    const [sidebarTab, setSidebarTab] = useState<SidebarTab>('thumbs');

    const [pages, setPages] = useState<LogicalPdfPage[]>([]);
    const [activePageIdx, setActivePageIdx] = useState(0);
    const [pageInput, setPageInput] = useState('1');
    const [zoom, setZoom] = useState(1.15);
    const [fitMode, setFitMode] = useState<FitMode>('none');
    const [tool, setTool] = useState<ToolMode>('select');
    const [textColor, setTextColor] = useState('#1d4ed8');
    const [highlightColor, setHighlightColor] = useState('#facc15');
    const [rectColor, setRectColor] = useState('#dc2626');
    const [drawSubTool, setDrawSubTool] = useState<DrawSubTool>('pen');
    const [penColor, setPenColor] = useState('#0f172a');
    const [markerColor, setMarkerColor] = useState('#1d4ed8');
    const [highlighterDrawColor, setHighlighterDrawColor] = useState('#facc15');
    const [penSize, setPenSize] = useState(2.2);
    const [markerSize, setMarkerSize] = useState(5);
    const [highlighterDrawSize, setHighlighterDrawSize] = useState(15);
    const [eraserSize, setEraserSize] = useState(18);
    const [eraserMode, setEraserMode] = useState<EraserMode>('partial');
    const [stabilizer, setStabilizer] = useState<InkStabilizerLevel>('medium');
    const [palmRejection, setPalmRejection] = useState(false);
    const [fontSize, setFontSize] = useState(14);
    const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
    const [editingAnnId, setEditingAnnId] = useState<string | null>(null);

    const activeDrawColor =
      drawSubTool === 'marker'
        ? markerColor
        : drawSubTool === 'highlighter'
          ? highlighterDrawColor
          : penColor;
    const activeDrawSize =
      drawSubTool === 'marker'
        ? markerSize
        : drawSubTool === 'highlighter'
          ? highlighterDrawSize
          : penSize;

    const setActiveDrawColor = (nextColor: string) => {
      if (drawSubTool === 'marker') setMarkerColor(nextColor);
      else if (drawSubTool === 'highlighter') setHighlighterDrawColor(nextColor);
      else setPenColor(nextColor);
    };

    const setActiveDrawSize = (nextSize: number) => {
      if (drawSubTool === 'marker') setMarkerSize(nextSize);
      else if (drawSubTool === 'highlighter') setHighlighterDrawSize(nextSize);
      else setPenSize(nextSize);
    };
    const [basePagePoints, setBasePagePoints] = useState<{
      width: number;
      height: number;
    }>({ width: 595, height: 842 });
    const [proxyVersion, setProxyVersion] = useState(0);
    const [isDirtyLocal, setIsDirtyLocal] = useState(false);

    // Native browser PDF viewer Blob URL
    const [browserPdfUrl, setBrowserPdfUrl] = useState<string | null>(null);
    const [refreshingBrowserPdf, setRefreshingBrowserPdf] = useState(false);

    // PDF Outline / Bookmarks
    const [outlineItems, setOutlineItems] = useState<PdfOutlineNode[]>([]);

    // Floating Quick Text-Selection Toolbar (Highlight / Copy / Redact selected PDF text)
    const [selectionPopover, setSelectionPopover] =
      useState<SelectionPopoverState | null>(null);
    const [copiedSelection, setCopiedSelection] = useState(false);

    // Search
    const [searchTerm, setSearchTerm] = useState('');
    const [searchMatches, setSearchMatches] = useState<number[]>([]);
    const [activeMatchCursor, setActiveMatchCursor] = useState(0);
    const [searching, setSearching] = useState(false);

    // Undo / Redo history
    const [historyPast, setHistoryPast] = useState<LogicalPdfPage[][]>([]);
    const [historyFuture, setHistoryFuture] = useState<LogicalPdfPage[][]>([]);

    // Text Extraction & Reading Drawer
    const [showTextDrawer, setShowTextDrawer] = useState(false);
    const [pageExtractedText, setPageExtractedText] = useState('');
    const [loadingText, setLoadingText] = useState(false);
    const [copiedText, setCopiedText] = useState(false);
    const [exportingFullText, setExportingFullText] = useState(false);

    // OCR Drawer (Tesseract.js)
    const [showOcrDrawer, setShowOcrDrawer] = useState(false);
    const [ocrScope, setOcrScope] = useState<'current' | 'all'>('current');
    const [ocrRunning, setOcrRunning] = useState(false);
    const [ocrProgress, setOcrProgress] = useState(0);
    const [ocrStatusText, setOcrStatusText] = useState('');
    const [ocrText, setOcrText] = useState('');
    const [ocrError, setOcrError] = useState<string | null>(null);
    const [copiedOcr, setCopiedOcr] = useState(false);
    const ocrCancelledRef = useRef(false);

    // Watermark & Page Numbers
    const [showWatermarkPanel, setShowWatermarkPanel] = useState(false);
    const [watermark, setWatermark] = useState<WatermarkConfig>({
      enabled: false,
      text: 'CONFIDENCIAL',
      color: '#dc2626',
      opacity: 0.22,
    });
    const [addPageNumbers, setAddPageNumbers] = useState(false);

    // Extract / split & batch PNG export
    const [showExtractPanel, setShowExtractPanel] = useState(false);
    const [splitMode, setSplitMode] = useState<'range' | 'every_n'>('range');
    const [splitChunkSize, setSplitChunkSize] = useState(1);
    const [extractRange, setExtractRange] = useState('1');
    const [extracting, setExtracting] = useState(false);
    const [exportingPng, setExportingPng] = useState(false);
    const [exportingZipProgress, setExportingZipProgress] = useState<string | null>(
      null
    );
    const [printing, setPrinting] = useState(false);

    // Stamp & Signature Pad + PDF Optimization
    const [showSignModal, setShowSignModal] = useState(false);
    const [signPlacement, setSignPlacement] = useState<'bottom-right' | 'bottom-left' | 'center'>('bottom-right');
    const [signColor, setSignColor] = useState('#1d4ed8');
    const [signStrokes, setSignStrokes] = useState<{ x: number; y: number }[][]>([]);
    const [savedSignatures, setSavedSignatures] = useState<SavedSignature[]>([]);
    const [sigNameDraft, setSigNameDraft] = useState('Minha Assinatura');
    const [saveSigToLibrary, setSaveSigToLibrary] = useState(true);
    const signCanvasRef = useRef<HTMLCanvasElement>(null);
    const signFileInputRef = useRef<HTMLInputElement>(null);
    const signDrawingRef = useRef(false);
    const [optimizingPdf, setOptimizingPdf] = useState(false);
    const [optimizeBanner, setOptimizeBanner] = useState<string | null>(null);

    useEffect(() => {
      let cancelled = false;
      void loadSavedSignatures().then((list) => {
        if (!cancelled) setSavedSignatures(list);
      });
      return () => {
        cancelled = true;
      };
    }, []);

    // Drag-to-reorder thumbnail state
    const [draggedThumbIdx, setDraggedThumbIdx] = useState<number | null>(null);

    const sourcesRef = useRef<Uint8Array[]>([]);
    const pdfProxiesRef = useRef<pdfjsLib.PDFDocumentProxy[]>([]);
    const viewportScrollRef = useRef<HTMLDivElement>(null);
    const pageNodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
    const mergeInputRef = useRef<HTMLInputElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const programmaticScrollUntilRef = useRef<number>(0);
    const scrollRafRef = useRef<number | null>(null);

    // Hand tool pan state
    const panDragRef = useRef<{
      startX: number;
      startY: number;
      origScrollLeft: number;
      origScrollTop: number;
    } | null>(null);

    const dragAnnRef = useRef<{
      pageIdx: number;
      overlayEl: HTMLDivElement;
      mode: 'move' | 'resize';
      annId: string;
      startX: number;
      startY: number;
      origXPct: number;
      origYPct: number;
      origWPct: number;
      origHPct: number;
    } | null>(null);

    const markDirty = useCallback(
      (dirty: boolean) => {
        setIsDirtyLocal(dirty);
        onDirtyChange(dirty);
      },
      [onDirtyChange]
    );

    useEffect(() => {
      setPageInput(String(activePageIdx + 1));
    }, [activePageIdx]);

    const registerPageNode = useCallback((idx: number, el: HTMLDivElement | null) => {
      if (el) {
        pageNodesRef.current.set(idx, el);
      } else {
        pageNodesRef.current.delete(idx);
      }
    }, []);

    // Smoothly scroll to a specific page in continuous / two-page mode
    const scrollToPage = useCallback(
      (idx: number) => {
        const clamped = Math.max(0, Math.min(pages.length - 1, idx));
        setActivePageIdx(clamped);
        setPageInput(String(clamped + 1));
        if (layoutMode === 'single') return;
        programmaticScrollUntilRef.current = Date.now() + 550;
        const targetEl = pageNodesRef.current.get(clamped);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      },
      [layoutMode, pages.length]
    );

    // Load PDF + extract Bookmarks/Outline + initial base dimensions
    useEffect(() => {
      let cancelled = false;
      let initialBlobUrl: string | null = null;

      async function loadPdf() {
        setLoading(true);
        try {
          const file = await readEntryFile(entry);
          if (cancelled) return;
          initialBlobUrl = URL.createObjectURL(file);
          const loadingTask = pdfjsLib.getDocument({
            url: initialBlobUrl,
            rangeChunkSize: 65536,
          });
          const proxy = await loadingTask.promise;
          if (cancelled) {
            await proxy.cleanup();
            return;
          }

          // Reserve slot 0 for primary PDF and lazy-load raw bytes only when editing/exporting/saving
          sourcesRef.current = [null as unknown as Uint8Array];
          pdfProxiesRef.current = [proxy];
          setProxyVersion((v) => v + 1);
          setBrowserPdfUrl(initialBlobUrl);

          // Read first page dimensions for crisp layout placeholders
          try {
            const firstPage = await proxy.getPage(1);
            const vp1 = firstPage.getViewport({ scale: 1 });
            if (!cancelled) {
              setBasePagePoints({ width: vp1.width, height: vp1.height });
            }
          } catch {
            // keep default A4
          }

          const initialPages: LogicalPdfPage[] = Array.from(
            { length: proxy.numPages },
            (_, idx) => ({
              id: `p-0-${idx}-${Date.now()}`,
              sourceIdx: 0,
              sourcePageIndex: idx,
              rotationDelta: 0,
              annotations: [],
              strokes: [],
            })
          );
          setPages(initialPages);
          setActivePageIdx(0);
          setExtractRange(proxy.numPages > 1 ? `1-${proxy.numPages}` : '1');
          setSelectedAnnId(null);
          setSelectionPopover(null);
          setHistoryPast([]);
          setHistoryFuture([]);
          setSearchMatches([]);
          setOutlineItems([]);
          markDirty(false);
          setLoading(false);

          // Extract PDF Outline (Bookmarks) asynchronously in the background without blocking first page render
          void (async () => {
            try {
              const rawOutline = await proxy.getOutline();
              if (rawOutline && rawOutline.length > 0 && !cancelled) {
                const flattened: PdfOutlineNode[] = [];
                const walkOutline = async (
                  items: typeof rawOutline,
                  level: number
                ) => {
                  for (let i = 0; i < items.length; i++) {
                    if (cancelled) return;
                    const item = items[i];
                    let resolvedPage: number | null = null;
                    try {
                      let dest = item.dest;
                      if (typeof dest === 'string') {
                        dest = await proxy.getDestination(dest);
                      }
                      if (Array.isArray(dest) && dest[0]) {
                        resolvedPage = await proxy.getPageIndex(dest[0]);
                      }
                    } catch {
                      resolvedPage = null;
                    }
                    flattened.push({
                      id: `out-${level}-${i}-${flattened.length}`,
                      title: item.title || 'Seção',
                      pageIndex: resolvedPage,
                      level,
                    });
                    if (item.items && item.items.length > 0 && level < 3) {
                      await walkOutline(item.items, level + 1);
                    }
                  }
                };
                await walkOutline(rawOutline, 0);
                if (!cancelled) setOutlineItems(flattened);
              }
            } catch {
              if (!cancelled) setOutlineItems([]);
            }
          })();
        } catch (err) {
          if (!cancelled) {
            onError(
              err instanceof Error
                ? `Não foi possível carregar o PDF: ${err.message}`
                : 'Arquivo PDF corrompido ou protegido por senha.'
            );
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      void loadPdf();
      return () => {
        cancelled = true;
        if (initialBlobUrl) URL.revokeObjectURL(initialBlobUrl);
        pdfProxiesRef.current.forEach((p) => {
          void p.cleanup();
        });
        pdfProxiesRef.current = [];
        sourcesRef.current = [];
      };
    }, [entry, markDirty, onError]);

    const activePage = pages[activePageIdx] ?? null;

    const commitPages = useCallback(
      (updater: (prev: LogicalPdfPage[]) => LogicalPdfPage[]) => {
        setPages((prev) => {
          setHistoryPast((past) => [...past.slice(-29), clonePages(prev)]);
          setHistoryFuture([]);
          return updater(prev);
        });
        markDirty(true);
      },
      [markDirty]
    );

    const mutatePageAt = useCallback(
      (
        targetIdx: number,
        updater: (page: LogicalPdfPage) => LogicalPdfPage,
        recordHistory = true
      ) => {
        const apply = (prev: LogicalPdfPage[]) =>
          prev.map((p, idx) => (idx === targetIdx ? updater(p) : p));
        if (recordHistory) {
          commitPages(apply);
        } else {
          setPages(apply);
          markDirty(true);
        }
      },
      [commitPages, markDirty]
    );

    const mutateActivePage = useCallback(
      (updater: (page: LogicalPdfPage) => LogicalPdfPage, recordHistory = true) => {
        mutatePageAt(activePageIdx, updater, recordHistory);
      },
      [activePageIdx, mutatePageAt]
    );

    const handleUndo = useCallback(() => {
      setHistoryPast((past) => {
        if (past.length === 0) return past;
        const previous = past[past.length - 1];
        setPages((curr) => {
          setHistoryFuture((f) => [clonePages(curr), ...f.slice(0, 29)]);
          return previous;
        });
        setActivePageIdx((idx) => Math.min(idx, Math.max(0, previous.length - 1)));
        markDirty(true);
        return past.slice(0, -1);
      });
    }, [markDirty]);

    const handleRedo = useCallback(() => {
      setHistoryFuture((future) => {
        if (future.length === 0) return future;
        const next = future[0];
        setPages((curr) => {
          setHistoryPast((p) => [...p.slice(-29), clonePages(curr)]);
          return next;
        });
        setActivePageIdx((idx) => Math.min(idx, Math.max(0, next.length - 1)));
        markDirty(true);
        return future.slice(1);
      });
    }, [markDirty]);

    // Track exact visible page while scrolling in Continuous / Two-Page Acrobat mode
    const handleViewportScroll = useCallback(() => {
      if (layoutMode === 'single') return;
      if (Date.now() < programmaticScrollUntilRef.current) return;
      if (scrollRafRef.current !== null) return;

      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const container = viewportScrollRef.current;
        if (!container) return;
        const cRect = container.getBoundingClientRect();
        const anchorY = cRect.top + cRect.height * 0.35;

        let bestIdx = activePageIdx;
        let bestVisible = -1;
        let anchorMatchIdx: number | null = null;

        pageNodesRef.current.forEach((node, idx) => {
          const r = node.getBoundingClientRect();
          if (r.top <= anchorY && r.bottom >= anchorY) {
            anchorMatchIdx = idx;
          }
          const visibleH = Math.max(
            0,
            Math.min(cRect.bottom, r.bottom) - Math.max(cRect.top, r.top)
          );
          if (visibleH > bestVisible) {
            bestVisible = visibleH;
            bestIdx = idx;
          }
        });

        const resolved = anchorMatchIdx !== null ? anchorMatchIdx : bestIdx;
        setActivePageIdx((prev) => (prev === resolved ? prev : resolved));
      });
    }, [activePageIdx, layoutMode]);

    // Keyboard shortcuts: Ctrl+F search, Ctrl+Z/Y undo/redo, Left/Right/PgUp/PgDn in single mode, +/- zoom
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (!isEventInActiveEditorPane(viewportScrollRef.current, e.target)) return;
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

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && readerMode === 'acrobat') {
          e.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
          e.preventDefault();
          handleRedo();
        } else if (layoutMode === 'single' && e.key === 'ArrowLeft') {
          setActivePageIdx((p) => Math.max(0, p - 1));
        } else if (layoutMode === 'single' && e.key === 'ArrowRight') {
          setActivePageIdx((p) => Math.min(pages.length - 1, p + 1));
        } else if (e.key === 'Escape') {
          setSelectionPopover(null);
          setSelectedAnnId(null);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [handleRedo, handleUndo, layoutMode, pages.length, readerMode]);

    // Extract text for current page whenever Text Drawer is open
    useEffect(() => {
      if (!showTextDrawer || !activePage) return;
      let cancelled = false;
      async function loadPageText() {
        setLoadingText(true);
        try {
          const proxy = pdfProxiesRef.current[activePage!.sourceIdx];
          if (!proxy) return;
          const pdfPage = await proxy.getPage(activePage!.sourcePageIndex + 1);
          const content = await pdfPage.getTextContent();
          if (cancelled) return;
          const lines: string[] = [];
          let currentLine = '';
          let lastY: number | null = null;
          for (const item of content.items) {
            if (!('str' in item)) continue;
            const y = Math.round(item.transform[5]);
            if (lastY !== null && Math.abs(y - lastY) > 6) {
              lines.push(currentLine.trim());
              currentLine = item.str;
            } else {
              currentLine +=
                (currentLine && item.str && !currentLine.endsWith(' ') ? ' ' : '') +
                item.str;
            }
            lastY = y;
          }
          if (currentLine.trim()) lines.push(currentLine.trim());
          setPageExtractedText(
            lines.join('\n').trim() ||
              '(Nenhum texto selecionável encontrado nesta página — pode ser uma imagem digitalizada.)'
          );
        } finally {
          if (!cancelled) setLoadingText(false);
        }
      }
      void loadPageText();
      return () => {
        cancelled = true;
      };
    }, [activePage, showTextDrawer]);

    // Annotation drag / resize listeners
    useEffect(() => {
      const handleMove = (e: PointerEvent) => {
        const drag = dragAnnRef.current;
        if (!drag) return;
        const rect = drag.overlayEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const dxPct = (e.clientX - drag.startX) / rect.width;
        const dyPct = (e.clientY - drag.startY) / rect.height;

        mutatePageAt(
          drag.pageIdx,
          (p) => ({
            ...p,
            annotations: p.annotations.map((ann) => {
              if (ann.id !== drag.annId) return ann;
              if (drag.mode === 'move') {
                return {
                  ...ann,
                  xPct: Math.max(0, Math.min(0.95, drag.origXPct + dxPct)),
                  yPct: Math.max(0, Math.min(0.95, drag.origYPct + dyPct)),
                };
              }
              return {
                ...ann,
                wPct: Math.max(
                  0.04,
                  Math.min(1 - ann.xPct, drag.origWPct + dxPct)
                ),
                hPct: Math.max(
                  0.015,
                  Math.min(1 - ann.yPct, drag.origHPct + dyPct)
                ),
              };
            }),
          }),
          false
        );
      };

      const handleUp = () => {
        dragAnnRef.current = null;
        panDragRef.current = null;
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      return () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };
    }, [mutatePageAt]);

    // Hand tool drag-to-pan listeners
    useEffect(() => {
      const handleMove = (e: PointerEvent) => {
        const pan = panDragRef.current;
        const scrollEl = viewportScrollRef.current;
        if (!pan || !scrollEl) return;
        scrollEl.scrollLeft = pan.origScrollLeft - (e.clientX - pan.startX);
        scrollEl.scrollTop = pan.origScrollTop - (e.clientY - pan.startY);
      };
      window.addEventListener('pointermove', handleMove);
      return () => window.removeEventListener('pointermove', handleMove);
    }, []);

    const ensurePrimaryPdfBytes = useCallback(async (): Promise<Uint8Array> => {
      if (sourcesRef.current[0]) {
        return sourcesRef.current[0];
      }
      const buffer = await readEntryAsArrayBuffer(entry);
      const bytes = new Uint8Array(buffer);
      sourcesRef.current[0] = bytes;
      return bytes;
    }, [entry]);

    const buildPdfBytesForPages = useCallback(
      async (targetPages: LogicalPdfPage[]): Promise<Uint8Array> => {
        const outPdf = await PDFDocument.create();
        const font = await outPdf.embedFont(StandardFonts.Helvetica);
        const boldFont = await outPdf.embedFont(StandardFonts.HelveticaBold);

        await ensurePrimaryPdfBytes();
        const loadedSources: PDFDocument[] = [];
        for (const srcBytes of sourcesRef.current) {
          const doc = await PDFDocument.load(srcBytes, {
            ignoreEncryption: true,
          });
          loadedSources.push(doc);
        }

        const embeddedPngCache = new Map<
          string,
          Awaited<ReturnType<PDFDocument['embedPng']>>
        >();

        for (let pIdx = 0; pIdx < targetPages.length; pIdx++) {
          const logical = targetPages[pIdx];
          const srcDoc = loadedSources[logical.sourceIdx];
          const [copiedPage] = await outPdf.copyPages(srcDoc, [
            logical.sourcePageIndex,
          ]);
          outPdf.addPage(copiedPage);

          if (logical.rotationDelta !== 0) {
            const currentAngle = copiedPage.getRotation().angle;
            copiedPage.setRotation(
              degrees((currentAngle + logical.rotationDelta) % 360)
            );
          }

          const { width, height } = copiedPage.getSize();

          for (const ann of logical.annotations) {
            const color = hexToPdfRgb(ann.color);
            const rectW = ann.wPct * width;
            const rectH = ann.hPct * height;
            const x = ann.xPct * width;
            const y = height - ann.yPct * height - rectH;

            if (ann.kind === 'highlight') {
              copiedPage.drawRectangle({
                x,
                y,
                width: rectW,
                height: rectH,
                color,
                opacity: 0.48,
                blendMode: BlendMode.Multiply,
              });
            } else if (ann.kind === 'redact') {
              copiedPage.drawRectangle({
                x,
                y,
                width: rectW,
                height: rectH,
                color: rgb(0.05, 0.05, 0.06),
                opacity: 1,
              });
            } else if (ann.kind === 'rect') {
              copiedPage.drawRectangle({
                x,
                y,
                width: rectW,
                height: rectH,
                borderColor: color,
                borderWidth: 2,
              });
            } else if (ann.kind === 'signature' && ann.imageDataUrl) {
              let embedded = embeddedPngCache.get(ann.imageDataUrl);
              if (!embedded) {
                const commaIdx = ann.imageDataUrl.indexOf(',');
                const b64 =
                  commaIdx >= 0
                    ? ann.imageDataUrl.slice(commaIdx + 1)
                    : ann.imageDataUrl;
                const bin = atob(b64);
                const bytes = new Uint8Array(bin.length);
                for (let b = 0; b < bin.length; b++) {
                  bytes[b] = bin.charCodeAt(b);
                }
                embedded = await outPdf.embedPng(bytes);
                embeddedPngCache.set(ann.imageDataUrl, embedded);
              }
              copiedPage.drawImage(embedded, {
                x,
                y,
                width: rectW,
                height: rectH,
              });
            } else if (ann.kind === 'text' && ann.text.trim()) {
              const lines = ann.text.split('\n');
              const lineHeight = ann.fontSize * 1.25;
              const startY = height - ann.yPct * height - ann.fontSize;
              lines.forEach((line, lineIdx) => {
                const safeLine = toWinAnsiSafe(line);
                if (!safeLine) return;
                copiedPage.drawText(safeLine, {
                  x,
                  y: Math.max(8, startY - lineIdx * lineHeight),
                  size: ann.fontSize,
                  font,
                  color,
                });
              });
            }
          }

          for (const stroke of logical.strokes) {
            if (stroke.points.length === 0) continue;
            const strokeColor = hexToPdfRgb(stroke.color);
            const isHighlighter = stroke.tool === 'highlighter';
            const strokeOpacity = isHighlighter
              ? (stroke.opacity ?? 0.48)
              : (stroke.opacity ?? 1);
            const strokeBlend = isHighlighter ? BlendMode.Multiply : undefined;

            if (stroke.points.length === 1) {
              copiedPage.drawCircle({
                x: stroke.points[0].xPct * width,
                y: height - stroke.points[0].yPct * height,
                size: Math.max(0.6, stroke.width * 0.5),
                color: strokeColor,
                opacity: strokeOpacity,
                blendMode: strokeBlend,
              });
              continue;
            }

            const svgPath = buildQuadraticSvgPathForPdf(stroke.points, width, height);
            if (svgPath) {
              copiedPage.drawSvgPath(svgPath, {
                x: 0,
                y: height,
                borderColor: strokeColor,
                borderWidth: stroke.width,
                borderLineCap: LineCapStyle.Round,
                borderOpacity: strokeOpacity,
                blendMode: strokeBlend,
              });
            }
          }

          if (watermark.enabled && watermark.text.trim()) {
            const safeWm = toWinAnsiSafe(watermark.text.trim());
            const wmSize = Math.max(
              22,
              Math.min(64, Math.floor(Math.min(width, height) * 0.085))
            );
            const wmWidth = boldFont.widthOfTextAtSize(safeWm, wmSize);
            const diagOffset = (wmWidth / 2) * Math.SQRT1_2;
            copiedPage.drawText(safeWm, {
              x: width / 2 - diagOffset,
              y: height / 2 - diagOffset,
              size: wmSize,
              font: boldFont,
              color: hexToPdfRgb(watermark.color),
              opacity: watermark.opacity,
              rotate: degrees(45),
            });
          }

          if (addPageNumbers) {
            const footerText = `Pagina ${pIdx + 1} de ${targetPages.length}`;
            const fw = font.widthOfTextAtSize(footerText, 9);
            copiedPage.drawText(footerText, {
              x: (width - fw) / 2,
              y: 20,
              size: 9,
              font,
              color: rgb(0.35, 0.4, 0.46),
            });
          }
        }

        return await outPdf.save();
      },
      [addPageNumbers, watermark]
    );

    // Switch between Acrobat mode and Native Browser PDF mode (baking edits if dirty)
    const switchReaderMode = async (nextMode: ReaderMode) => {
      setSelectionPopover(null);
      if (nextMode === 'browser') {
        if (isDirtyLocal || !browserPdfUrl) {
          setRefreshingBrowserPdf(true);
          try {
            const bytes = isDirtyLocal
              ? await buildPdfBytesForPages(pages)
              : await ensurePrimaryPdfBytes();
            if (bytes) {
              const nextUrl = URL.createObjectURL(
                new Blob([bytes.slice()], { type: 'application/pdf' })
              );
              setBrowserPdfUrl((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return nextUrl;
              });
            }
          } catch (err) {
            onError(
              err instanceof Error
                ? `Erro ao preparar leitor do navegador: ${err.message}`
                : 'Não foi possível preparar a visualização nativa.'
            );
          } finally {
            setRefreshingBrowserPdf(false);
          }
        }
      }
      setReaderMode(nextMode);
    };

    // Direct Print via hidden iframe (no window.open needed)
    const handlePrintPdf = async () => {
      if (printing) return;
      setPrinting(true);
      try {
        const bytes = isDirtyLocal
          ? await buildPdfBytesForPages(pages)
          : await ensurePrimaryPdfBytes();
        if (!bytes) return;
        const blobUrl = URL.createObjectURL(
          new Blob([bytes.slice()], { type: 'application/pdf' })
        );
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        iframe.src = blobUrl;
        document.body.appendChild(iframe);
        iframe.onload = () => {
          try {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
          } finally {
            setTimeout(() => {
              iframe.remove();
              URL.revokeObjectURL(blobUrl);
            }, 60_000);
          }
        };
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao imprimir PDF: ${err.message}`
            : 'Falha ao preparar impressão.'
        );
      } finally {
        setPrinting(false);
      }
    };

    useEffect(() => {
      onActivePdfToolChange?.(readerMode === 'browser' ? 'browser' : tool);
    }, [onActivePdfToolChange, readerMode, tool]);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          return await buildPdfBytesForPages(pages);
        },
        setPdfTool(nextTool) {
          setSelectionPopover(null);
          setEditingAnnId(null);
          if (readerMode === 'browser') {
            setReaderMode('acrobat');
          }
          setTool(nextTool);
        },
      }),
      [buildPdfBytesForPages, pages, readerMode]
    );

    const renderPageToPngBlob = useCallback(
      async (
        logical: LogicalPdfPage,
        pageNum: number,
        total: number
      ): Promise<Blob> => {
        const proxy = pdfProxiesRef.current[logical.sourceIdx];
        if (!proxy) throw new Error('Fonte PDF indisponível.');
        const pdfPage = await proxy.getPage(logical.sourcePageIndex + 1);
        const effectiveRotation = (pdfPage.rotate + logical.rotationDelta) % 360;
        const scale = 2;
        const viewport = pdfPage.getViewport({
          scale,
          rotation: effectiveRotation,
        });

        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = Math.floor(viewport.width);
        exportCanvas.height = Math.floor(viewport.height);
        const ctx = exportCanvas.getContext('2d');
        if (!ctx) throw new Error('Contexto 2D indisponível.');

        await pdfPage.render({
          canvasContext: ctx,
          viewport,
          canvas: exportCanvas,
        }).promise;

        const w = exportCanvas.width;
        const h = exportCanvas.height;

        for (const ann of logical.annotations) {
          if (ann.kind === 'highlight') {
            ctx.save();
            ctx.globalCompositeOperation = 'multiply';
            ctx.globalAlpha = 0.48;
            ctx.fillStyle = ann.color;
            ctx.fillRect(ann.xPct * w, ann.yPct * h, ann.wPct * w, ann.hPct * h);
            ctx.restore();
          } else if (ann.kind === 'redact') {
            ctx.save();
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(ann.xPct * w, ann.yPct * h, ann.wPct * w, ann.hPct * h);
            ctx.restore();
          } else if (ann.kind === 'rect') {
            ctx.save();
            ctx.strokeStyle = ann.color;
            ctx.lineWidth = 3 * scale;
            ctx.strokeRect(
              ann.xPct * w,
              ann.yPct * h,
              ann.wPct * w,
              ann.hPct * h
            );
            ctx.restore();
          } else if (ann.kind === 'signature' && ann.imageDataUrl) {
            await new Promise<void>((resolve) => {
              const img = new Image();
              img.onload = () => {
                ctx.drawImage(
                  img,
                  ann.xPct * w,
                  ann.yPct * h,
                  ann.wPct * w,
                  ann.hPct * h
                );
                resolve();
              };
              img.onerror = () => resolve();
              img.src = ann.imageDataUrl!;
            });
          } else if (ann.kind === 'text' && ann.text.trim()) {
            ctx.save();
            ctx.fillStyle = ann.color;
            ctx.font = `${ann.fontSize * scale}px sans-serif`;
            ctx.textBaseline = 'top';
            ctx.fillText(ann.text, ann.xPct * w, ann.yPct * h);
            ctx.restore();
          }
        }

        const baseVp1 = pdfPage.getViewport({
          scale: 1,
          rotation: effectiveRotation,
        });
        for (const stroke of logical.strokes) {
          if (stroke.points.length === 0) continue;
          const keepStroke = pdfStrokeToKeepStroke(
            stroke,
            w,
            h,
            baseVp1.width
          );
          renderInkStroke(ctx, keepStroke);
        }

        if (watermark.enabled && watermark.text.trim()) {
          ctx.save();
          ctx.translate(w / 2, h / 2);
          ctx.rotate(-Math.PI / 4);
          ctx.globalAlpha = watermark.opacity;
          ctx.fillStyle = watermark.color;
          const wmPx = Math.max(36, Math.floor(Math.min(w, h) * 0.085));
          ctx.font = `bold ${wmPx}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(watermark.text.trim(), 0, 0);
          ctx.restore();
        }

        if (addPageNumbers) {
          ctx.save();
          ctx.fillStyle = '#475569';
          ctx.font = '18px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`Página ${pageNum} de ${total}`, w / 2, h - 28);
          ctx.restore();
        }

        return await new Promise<Blob>((resolve, reject) => {
          exportCanvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Falha ao codificar PNG.'))),
            'image/png'
          );
        });
      },
      [addPageNumbers, watermark]
    );

    const handleExtractPages = async () => {
      const indices = parsePageRangeInput(extractRange, pages.length);
      if (indices.length === 0) {
        onError(
          `Intervalo inválido. Use números entre 1 e ${pages.length} (ex.: 1-3, 5).`
        );
        return;
      }
      setExtracting(true);
      try {
        const subset = indices.map((idx) => pages[idx]);
        const bytes = await buildPdfBytesForPages(subset);
        const base = entry.name.replace(/\.pdf$/i, '');
        const cleanTag = extractRange
          .replace(/[^0-9,-]/g, '')
          .replace(/,/g, '_');
        const outName = `${base}_pags_${cleanTag || 'extraidas'}.pdf`;

        if (onSaveCompanionFile) {
          await onSaveCompanionFile(outName, bytes, 'application/pdf');
        } else {
          downloadBlobAsFile(bytes, outName, 'application/pdf');
        }
        setShowExtractPanel(false);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao extrair páginas: ${err.message}`
            : 'Falha ao gerar PDF extraído.'
        );
      } finally {
        setExtracting(false);
      }
    };

    const handleSplitEveryNPages = async () => {
      const chunk = Math.max(1, Math.min(pages.length, Math.floor(splitChunkSize) || 1));
      setExtracting(true);
      try {
        const base = entry.name.replace(/\.pdf$/i, '');
        let partNum = 1;
        for (let i = 0; i < pages.length; i += chunk) {
          const subset = pages.slice(i, i + chunk);
          const bytes = await buildPdfBytesForPages(subset);
          const startPage = i + 1;
          const endPage = Math.min(pages.length, i + chunk);
          const tag =
            startPage === endPage
              ? `pag_${String(startPage).padStart(2, '0')}`
              : `pags_${String(startPage).padStart(2, '0')}-${String(endPage).padStart(2, '0')}`;
          const outName = `${base}_parte_${String(partNum).padStart(2, '0')}_${tag}.pdf`;
          if (onSaveCompanionFile) {
            await onSaveCompanionFile(outName, bytes, 'application/pdf');
          } else {
            downloadBlobAsFile(bytes, outName, 'application/pdf');
          }
          partNum++;
        }
        setShowExtractPanel(false);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao dividir PDF em partes: ${err.message}`
            : 'Falha ao dividir PDF em múltiplos arquivos.'
        );
      } finally {
        setExtracting(false);
      }
    };

    const redrawSignCanvas = useCallback(
      (strokesList: { x: number; y: number }[][], strokeHex: string) => {
        const canvas = signCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = strokeHex;
        for (const stroke of strokesList) {
          if (stroke.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(stroke[0].x, stroke[0].y);
          for (let i = 1; i < stroke.length; i++) {
            ctx.lineTo(stroke[i].x, stroke[i].y);
          }
          ctx.stroke();
        }
      },
      []
    );

    useEffect(() => {
      if (showSignModal) {
        redrawSignCanvas(signStrokes, signColor);
      }
    }, [redrawSignCanvas, showSignModal, signColor, signStrokes]);

    const applyQuickStamp = useCallback(
      (label: string, colorHex: string) => {
        const pos =
          signPlacement === 'bottom-right'
            ? { xPct: 0.64, yPct: 0.84 }
            : signPlacement === 'bottom-left'
              ? { xPct: 0.08, yPct: 0.84 }
              : { xPct: 0.36, yPct: 0.44 };
        const stampText = `${label} · ${new Date().toLocaleDateString('pt-BR')}`;
        const rectId = `stamp-rect-${Date.now()}`;
        const textId = `stamp-txt-${Date.now() + 1}`;
        mutateActivePage((p) => ({
          ...p,
          annotations: [
            ...p.annotations,
            {
              id: rectId,
              kind: 'rect',
              xPct: pos.xPct,
              yPct: pos.yPct,
              wPct: 0.28,
              hPct: 0.065,
              text: '',
              color: colorHex,
              fontSize: 12,
            },
            {
              id: textId,
              kind: 'text',
              xPct: pos.xPct + 0.015,
              yPct: pos.yPct + 0.016,
              wPct: 0.25,
              hPct: 0.04,
              text: stampText,
              color: colorHex,
              fontSize: 12,
            },
          ],
        }));
        setShowSignModal(false);
      },
      [mutateActivePage, signPlacement]
    );

    const insertSignatureAnnotation = useCallback(
      (dataUrl: string, label: string, aspectRatio = 2.8) => {
        const wPct = 0.28;
        const hPct = Math.max(0.06, Math.min(0.22, (wPct / Math.max(0.5, aspectRatio)) * 0.72));
        const pos =
          signPlacement === 'bottom-right'
            ? { xPct: 0.63, yPct: Math.max(0.1, 0.92 - hPct) }
            : signPlacement === 'bottom-left'
              ? { xPct: 0.08, yPct: Math.max(0.1, 0.92 - hPct) }
              : { xPct: 0.36, yPct: 0.44 };
        const annId = `sig-img-${Date.now()}`;
        mutateActivePage((p) => ({
          ...p,
          annotations: [
            ...p.annotations,
            {
              id: annId,
              kind: 'signature',
              xPct: pos.xPct,
              yPct: pos.yPct,
              wPct,
              hPct,
              text: label,
              color: '#0f172a',
              fontSize: 12,
              imageDataUrl: dataUrl,
            },
          ],
        }));
        setSelectedAnnId(annId);
        setTool('select');
        setShowSignModal(false);
      },
      [mutateActivePage, signPlacement]
    );

    const buildCroppedSignatureDataUrl = useCallback((): {
      dataUrl: string;
      aspectRatio: number;
    } | null => {
      const validStrokes = signStrokes.filter((s) => s.length >= 2);
      if (validStrokes.length === 0) return null;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const s of validStrokes) {
        for (const pt of s) {
          if (pt.x < minX) minX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y > maxY) maxY = pt.y;
        }
      }
      const pad = 12;
      const w = Math.max(40, Math.ceil(maxX - minX + pad * 2));
      const h = Math.max(24, Math.ceil(maxY - minY + pad * 2));
      const off = document.createElement('canvas');
      off.width = w * 2;
      off.height = h * 2;
      const ctx = off.getContext('2d');
      if (!ctx) return null;
      ctx.scale(2, 2);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = signColor;
      for (const s of validStrokes) {
        ctx.beginPath();
        ctx.moveTo(s[0].x - minX + pad, s[0].y - minY + pad);
        for (let i = 1; i < s.length; i++) {
          ctx.lineTo(s[i].x - minX + pad, s[i].y - minY + pad);
        }
        ctx.stroke();
      }
      return {
        dataUrl: off.toDataURL('image/png'),
        aspectRatio: w / h,
      };
    }, [signColor, signStrokes]);

    const applyDrawnSignature = useCallback(async () => {
      const built = buildCroppedSignatureDataUrl();
      if (!built) return;
      const label = sigNameDraft.trim() || 'Assinatura';
      if (saveSigToLibrary) {
        const newSig: SavedSignature = {
          id: `sig-${Date.now()}`,
          name: label,
          dataUrl: built.dataUrl,
          createdAt: Date.now(),
        };
        const updated = [newSig, ...savedSignatures].slice(0, 12);
        setSavedSignatures(updated);
        void saveSavedSignatures(updated);
      }
      setSignStrokes([]);
      insertSignatureAnnotation(built.dataUrl, label, built.aspectRatio);
    }, [
      buildCroppedSignatureDataUrl,
      insertSignatureAnnotation,
      saveSigToLibrary,
      savedSignatures,
      sigNameDraft,
    ]);

    const handleUploadSignaturePng = useCallback(
      async (file: File) => {
        try {
          const url = URL.createObjectURL(file);
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Imagem inválida.'));
            el.src = url;
          });
          URL.revokeObjectURL(url);
          const maxW = 640;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const w = Math.max(24, Math.round(img.width * scale));
          const h = Math.max(16, Math.round(img.height * scale));
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, w, h);
          const pngDataUrl = c.toDataURL('image/png');
          const cleanName = file.name.replace(/\.[^.]+$/, '') || 'Assinatura PNG';
          const newSig: SavedSignature = {
            id: `sig-${Date.now()}`,
            name: cleanName,
            dataUrl: pngDataUrl,
            createdAt: Date.now(),
          };
          const updated = [newSig, ...savedSignatures].slice(0, 12);
          setSavedSignatures(updated);
          void saveSavedSignatures(updated);
          insertSignatureAnnotation(pngDataUrl, cleanName, w / h);
        } catch (err) {
          onError(
            err instanceof Error
              ? err.message
              : 'Não foi possível importar a imagem de assinatura.'
          );
        }
      },
      [insertSignatureAnnotation, onError, savedSignatures]
    );

    const handleDeleteSavedSignature = useCallback(
      (id: string) => {
        const next = savedSignatures.filter((s) => s.id !== id);
        setSavedSignatures(next);
        void saveSavedSignatures(next);
      },
      [savedSignatures]
    );

    const applyDateStamp = useCallback(() => {
      const now = new Date();
      const stampText = `${now.toLocaleDateString('pt-BR')} ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
      const pos =
        signPlacement === 'bottom-right'
          ? { xPct: 0.66, yPct: 0.88 }
          : signPlacement === 'bottom-left'
            ? { xPct: 0.08, yPct: 0.88 }
            : { xPct: 0.38, yPct: 0.48 };
      const id = `stamp-date-${Date.now()}`;
      mutateActivePage((p) => ({
        ...p,
        annotations: [
          ...p.annotations,
          {
            id,
            kind: 'text',
            xPct: pos.xPct,
            yPct: pos.yPct,
            wPct: 0.24,
            hPct: 0.04,
            text: `Assinado em ${stampText}`,
            color: '#334155',
            fontSize: 11,
          },
        ],
      }));
      setSelectedAnnId(id);
      setTool('select');
      setShowSignModal(false);
    }, [mutateActivePage, signPlacement]);

    const handleOptimizePdf = useCallback(async () => {
      if (optimizingPdf) return;
      setOptimizingPdf(true);
      setOptimizeBanner(null);
      try {
        const bytes = isDirtyLocal
          ? await buildPdfBytesForPages(pages)
          : await ensurePrimaryPdfBytes();
        if (!bytes) throw new Error('PDF não carregado.');
        const res = await optimizeFileOnServer({
          file: new Blob([bytes.slice()], { type: 'application/pdf' }),
          fileName: entry.name,
        });
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(res.fileName, res.blob, res.mimeType);
        } else {
          downloadBlobAsFile(res.blob, res.fileName, res.mimeType);
        }
        const savedBytes = Math.max(0, res.originalSize - res.optimizedSize);
        const pct =
          res.originalSize > 0
            ? Math.round((savedBytes / res.originalSize) * 100)
            : 0;
        setOptimizeBanner(
          `PDF otimizado salvo como "${res.fileName}" (${formatBytes(res.originalSize)} → ${formatBytes(res.optimizedSize)}${pct > 0 ? `, -${pct}%` : ''}).`
        );
      } catch (err) {
        setOptimizeBanner(
          err instanceof Error ? err.message : 'Falha ao otimizar PDF.'
        );
      } finally {
        setOptimizingPdf(false);
      }
    }, [buildPdfBytesForPages, entry.name, isDirtyLocal, onSaveCompanionFile, optimizingPdf, pages]);

    const handleExportActivePagePng = async () => {
      if (!activePage || exportingPng) return;
      setExportingPng(true);
      try {
        const pngBlob = await renderPageToPngBlob(
          activePage,
          activePageIdx + 1,
          pages.length
        );
        const base = entry.name.replace(/\.pdf$/i, '');
        const pngName = `${base}_pag_${activePageIdx + 1}.png`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(pngName, pngBlob, 'image/png');
        } else {
          downloadBlobAsFile(pngBlob, pngName, 'image/png');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao exportar PNG: ${err.message}`
            : 'Não foi possível exportar a página como PNG.'
        );
      } finally {
        setExportingPng(false);
      }
    };

    const handleExportAllPagesZip = async () => {
      if (exportingZipProgress || pages.length === 0) return;
      try {
        const zip = new JSZip();
        const base = entry.name.replace(/\.pdf$/i, '');
        for (let i = 0; i < pages.length; i++) {
          setExportingZipProgress(`${i + 1}/${pages.length}`);
          const blob = await renderPageToPngBlob(pages[i], i + 1, pages.length);
          const pad = String(i + 1).padStart(String(pages.length).length, '0');
          zip.file(`${base}_pag_${pad}.png`, blob);
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const zipName = `${base}_paginas_png.zip`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(zipName, zipBlob, 'application/zip');
        } else {
          downloadBlobAsFile(zipBlob, zipName, 'application/zip');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao exportar ZIP de imagens: ${err.message}`
            : 'Falha ao exportar páginas em lote.'
        );
      } finally {
        setExportingZipProgress(null);
      }
    };

    const handleExportAllText = async () => {
      if (exportingFullText) return;
      setExportingFullText(true);
      try {
        const parts: string[] = [];
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          const proxy = pdfProxiesRef.current[p.sourceIdx];
          if (!proxy) continue;
          const pdfPage = await proxy.getPage(p.sourcePageIndex + 1);
          const content = await pdfPage.getTextContent();
          const text = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          parts.push(`--- Página ${i + 1} ---\n${text}`);
        }
        const blob = new Blob([parts.join('\n\n')], {
          type: 'text/plain;charset=utf-8',
        });
        const base = entry.name.replace(/\.pdf$/i, '');
        const txtName = `${base}.txt`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(txtName, blob, 'text/plain;charset=utf-8');
        } else {
          downloadBlobAsFile(blob, txtName, 'text/plain;charset=utf-8');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao extrair texto do PDF: ${err.message}`
            : 'Falha ao exportar texto do PDF.'
        );
      } finally {
        setExportingFullText(false);
      }
    };

    useEffect(() => {
      return () => {
        ocrCancelledRef.current = true;
      };
    }, [entry]);

    const runPdfOcr = async () => {
      if (ocrRunning || pages.length === 0) return;
      ocrCancelledRef.current = false;
      setOcrRunning(true);
      setOcrError(null);
      setOcrProgress(0);
      setOcrStatusText('Inicializando motor OCR (por + eng)...');

      let worker: Awaited<
        ReturnType<(typeof import('tesseract.js'))['createWorker']>
      > | null = null;

      try {
        const targetIndices =
          ocrScope === 'current'
            ? [activePageIdx]
            : pages.map((_, idx) => idx);

        const { createWorker } = await import('tesseract.js');
        worker = await createWorker(['por', 'eng'], undefined, {
          logger: (m) => {
            if (ocrCancelledRef.current) return;
            if (typeof m.progress === 'number') {
              setOcrStatusText(m.status || 'Reconhecendo texto...');
            }
          },
        });

        const results: string[] = [];
        for (let step = 0; step < targetIndices.length; step++) {
          if (ocrCancelledRef.current) break;
          const pageIdx = targetIndices[step];
          const logical = pages[pageIdx];
          if (!logical) continue;
          const proxy = pdfProxiesRef.current[logical.sourceIdx];
          if (!proxy) continue;

          setOcrStatusText(
            `Reconhecendo página ${pageIdx + 1} (${step + 1}/${targetIndices.length})...`
          );

          const pdfPage = await proxy.getPage(logical.sourcePageIndex + 1);
          const effectiveRotation = (pdfPage.rotate + logical.rotationDelta) % 360;
          const viewport = pdfPage.getViewport({
            scale: 2,
            rotation: effectiveRotation,
          });

          const offscreen = document.createElement('canvas');
          offscreen.width = Math.floor(viewport.width);
          offscreen.height = Math.floor(viewport.height);
          const ctx = offscreen.getContext('2d');
          if (!ctx) throw new Error('Contexto 2D indisponível para OCR.');

          await pdfPage.render({
            canvasContext: ctx,
            viewport,
            canvas: offscreen,
          }).promise;

          const { data } = await worker.recognize(offscreen);
          const cleaned = (data.text ?? '').trim();
          if (targetIndices.length > 1) {
            results.push(`--- Página ${pageIdx + 1} ---\n${cleaned}`);
          } else {
            results.push(cleaned);
          }

          if (!ocrCancelledRef.current) {
            setOcrProgress(Math.round(((step + 1) / targetIndices.length) * 100));
          }
        }

        if (!ocrCancelledRef.current) {
          setOcrText(results.join('\n\n'));
          setOcrStatusText('Reconhecimento concluído.');
          setOcrProgress(100);
        }
      } catch (err) {
        if (!ocrCancelledRef.current) {
          setOcrError(
            err instanceof Error
              ? `Falha no OCR: ${err.message}`
              : 'Não foi possível executar OCR neste PDF.'
          );
        }
      } finally {
        if (worker) {
          try {
            await worker.terminate();
          } catch {
            // ignore termination errors
          }
        }
        setOcrRunning(false);
      }
    };

    const handleSaveOcrTxt = async () => {
      if (!ocrText.trim()) return;
      const blob = new Blob([ocrText], { type: 'text/plain;charset=utf-8' });
      const base = entry.name.replace(/\.pdf$/i, '');
      const outName = `${base}_ocr.txt`;
      if (onSaveCompanionFile) {
        await onSaveCompanionFile(outName, blob, 'text/plain;charset=utf-8');
      } else {
        downloadBlobAsFile(blob, outName, 'text/plain;charset=utf-8');
      }
    };

    const handleSearchText = async () => {
      const q = foldSearch(searchTerm.trim());
      if (!q) {
        setSearchMatches([]);
        return;
      }
      setSearching(true);
      try {
        const matchedPageIndices: number[] = [];
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          const proxy = pdfProxiesRef.current[p.sourceIdx];
          if (!proxy) continue;
          const pdfPage = await proxy.getPage(p.sourcePageIndex + 1);
          const content = await pdfPage.getTextContent();
          const fullText = foldSearch(
            content.items
              .map((item) => ('str' in item ? item.str : ''))
              .join(' ')
          );
          if (fullText.includes(q)) {
            matchedPageIndices.push(i);
          }
        }
        setSearchMatches(matchedPageIndices);
        setActiveMatchCursor(0);
        if (matchedPageIndices.length > 0) {
          scrollToPage(matchedPageIndices[0]);
        }
      } finally {
        setSearching(false);
      }
    };

    const jumpSearchMatch = (delta: -1 | 1) => {
      if (searchMatches.length === 0) return;
      const nextCursor =
        (activeMatchCursor + delta + searchMatches.length) %
        searchMatches.length;
      setActiveMatchCursor(nextCursor);
      scrollToPage(searchMatches[nextCursor]);
    };

    const computeFitWidthZoom = useCallback(() => {
      const scrollEl = viewportScrollRef.current;
      if (!scrollEl || basePagePoints.width <= 0) return null;
      const divisor = layoutMode === 'two-page' ? 2 : 1;
      const availableW = Math.max(
        260,
        (scrollEl.clientWidth - (layoutMode === 'two-page' ? 88 : 56)) / divisor
      );
      return Math.max(
        0.45,
        Math.min(2.5, +(availableW / basePagePoints.width).toFixed(2))
      );
    }, [basePagePoints.width, layoutMode]);

    const computeFitPageZoom = useCallback(() => {
      const scrollEl = viewportScrollRef.current;
      if (!scrollEl || basePagePoints.width <= 0 || basePagePoints.height <= 0) {
        return null;
      }
      const availW = Math.max(260, scrollEl.clientWidth - 56);
      const availH = Math.max(260, scrollEl.clientHeight - 88);
      const scaleW = availW / basePagePoints.width;
      const scaleH = availH / basePagePoints.height;
      return Math.max(
        0.4,
        Math.min(2.5, +Math.min(scaleW, scaleH).toFixed(2))
      );
    }, [basePagePoints.height, basePagePoints.width]);

    const fitToWidth = useCallback(() => {
      const nextZoom = computeFitWidthZoom();
      if (nextZoom !== null) {
        setZoom(nextZoom);
        setFitMode('width');
      }
    }, [computeFitWidthZoom]);

    // Phones open the PDF fitted to the screen width instead of a fixed 115%.
    const autoFitDoneRef = useRef(false);
    useEffect(() => {
      if (autoFitDoneRef.current || pages.length === 0) return;
      if (typeof window === 'undefined' || window.innerWidth >= 768) return;
      autoFitDoneRef.current = true;
      requestAnimationFrame(() => fitToWidth());
    }, [pages.length, fitToWidth]);

    const fitToPage = useCallback(() => {
      const nextZoom = computeFitPageZoom();
      if (nextZoom !== null) {
        setZoom(nextZoom);
        setFitMode('page');
      }
    }, [computeFitPageZoom]);

    const applyManualZoom = useCallback((updater: number | ((z: number) => number)) => {
      setFitMode('none');
      setZoom((prev) => {
        const raw = typeof updater === 'function' ? updater(prev) : updater;
        return Math.max(0.45, Math.min(2.5, +raw.toFixed(2)));
      });
    }, []);

    // Keep PDF fitted automatically on window resize / sidebar toggle / layout switch when fitMode is active
    useEffect(() => {
      if (fitMode === 'none' || readerMode !== 'acrobat') return;
      const el = viewportScrollRef.current;
      if (!el) return;

      const recompute = () => {
        const nextZoom =
          fitMode === 'width' ? computeFitWidthZoom() : computeFitPageZoom();
        if (nextZoom !== null) {
          setZoom((prev) => (Math.abs(prev - nextZoom) > 0.01 ? nextZoom : prev));
        }
      };

      recompute();
      const obs = new ResizeObserver(recompute);
      obs.observe(el);
      return () => obs.disconnect();
    }, [computeFitPageZoom, computeFitWidthZoom, fitMode, readerMode]);

    const rotateActivePage = (delta: number) => {
      mutateActivePage((p) => ({
        ...p,
        rotationDelta: (p.rotationDelta + delta + 360) % 360,
      }));
    };

    const movePage = (fromIdx: number, toIdx: number) => {
      if (toIdx < 0 || toIdx >= pages.length || fromIdx === toIdx) return;
      commitPages((prev) => {
        const next = [...prev];
        const [item] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, item);
        return next;
      });
      setActivePageIdx(toIdx);
    };

    const duplicateActivePage = () => {
      if (!activePage) return;
      const copy: LogicalPdfPage = {
        ...activePage,
        id: `p-dup-${Date.now()}`,
        annotations: activePage.annotations.map((a, i) => ({
          ...a,
          id: `${a.id}-c${i}-${Date.now()}`,
        })),
        strokes: activePage.strokes.map((s, i) => ({
          ...s,
          id: `${s.id}-c${i}-${Date.now()}`,
          points: s.points.map((pt) => ({ ...pt })),
        })),
      };
      commitPages((prev) => [
        ...prev.slice(0, activePageIdx + 1),
        copy,
        ...prev.slice(activePageIdx + 1),
      ]);
      setActivePageIdx(activePageIdx + 1);
    };

    const insertBlankA4Page = async () => {
      try {
        const blankDoc = await PDFDocument.create();
        blankDoc.addPage([595.28, 841.89]);
        const bytes = await blankDoc.save();
        const proxy = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
        const newSourceIdx = sourcesRef.current.length;
        sourcesRef.current.push(bytes);
        pdfProxiesRef.current.push(proxy);
        setProxyVersion((v) => v + 1);

        const blankLogical: LogicalPdfPage = {
          id: `p-blank-${Date.now()}`,
          sourceIdx: newSourceIdx,
          sourcePageIndex: 0,
          rotationDelta: 0,
          annotations: [],
          strokes: [],
        };
        commitPages((prev) => [
          ...prev.slice(0, activePageIdx + 1),
          blankLogical,
          ...prev.slice(activePageIdx + 1),
        ]);
        setActivePageIdx(activePageIdx + 1);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao inserir página em branco: ${err.message}`
            : 'Falha ao criar página em branco.'
        );
      }
    };

    const deletePage = (idxToDelete: number) => {
      if (pages.length <= 1) return;
      commitPages((prev) => prev.filter((_, i) => i !== idxToDelete));
      setActivePageIdx((curr) =>
        curr >= idxToDelete ? Math.max(0, curr - 1) : curr
      );
      setSelectedAnnId(null);
    };

    const handleMergePdfFile = async (
      e: React.ChangeEvent<HTMLInputElement>
    ) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
        const proxy = await loadingTask.promise;
        const newSourceIdx = sourcesRef.current.length;
        sourcesRef.current.push(bytes);
        pdfProxiesRef.current.push(proxy);
        setProxyVersion((v) => v + 1);

        const appendedPages: LogicalPdfPage[] = Array.from(
          { length: proxy.numPages },
          (_, i) => ({
            id: `p-${newSourceIdx}-${i}-${Date.now()}`,
            sourceIdx: newSourceIdx,
            sourcePageIndex: i,
            rotationDelta: 0,
            annotations: [],
            strokes: [],
          })
        );
        commitPages((prev) => [...prev, ...appendedPages]);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao mesclar PDF: ${err.message}`
            : 'Não foi possível ler o PDF para mesclagem.'
        );
      }
    };

    // Callbacks passed to PdfPageSurface
    const handleSelectAnnotation = useCallback(
      (pageIdx: number, annId: string | null) => {
        setActivePageIdx(pageIdx);
        setSelectedAnnId(annId);
        if (!annId) setEditingAnnId(null);
        if (annId) setSelectionPopover(null);
      },
      []
    );

    const handleStartInlineEdit = useCallback(
      (pageIdx: number, annId: string) => {
        setActivePageIdx(pageIdx);
        setSelectedAnnId(annId);
        setEditingAnnId(annId);
      },
      []
    );

    const handleFinishInlineEdit = useCallback(() => {
      setEditingAnnId(null);
    }, []);

    const handleUpdateTextAnnotation = useCallback(
      (pageIdx: number, annId: string, text: string) => {
        mutatePageAt(pageIdx, (p) => ({
          ...p,
          annotations: p.annotations.map((a) =>
            a.id === annId ? { ...a, text } : a
          ),
        }));
      },
      [mutatePageAt]
    );

    const handleAddAnnotationAtClick = useCallback(
      (pageIdx: number, xPct: number, yPct: number) => {
        let newAnn: PdfAnnotation;
        if (tool === 'text') {
          newAnn = {
            id: `ann-${Date.now()}`,
            kind: 'text',
            xPct,
            yPct,
            wPct: 0.28,
            hPct: 0.05,
            text: 'Nova anotação',
            color: textColor,
            fontSize,
          };
        } else if (tool === 'highlight') {
          newAnn = {
            id: `ann-${Date.now()}`,
            kind: 'highlight',
            xPct,
            yPct,
            wPct: 0.26,
            hPct: 0.035,
            text: '',
            color: highlightColor,
            fontSize,
          };
        } else if (tool === 'redact') {
          newAnn = {
            id: `ann-${Date.now()}`,
            kind: 'redact',
            xPct,
            yPct,
            wPct: 0.28,
            hPct: 0.042,
            text: '',
            color: '#0f172a',
            fontSize,
          };
        } else {
          newAnn = {
            id: `ann-${Date.now()}`,
            kind: 'rect',
            xPct,
            yPct,
            wPct: 0.24,
            hPct: 0.12,
            text: '',
            color: rectColor,
            fontSize,
          };
        }

        mutatePageAt(pageIdx, (p) => ({
          ...p,
          annotations: [...p.annotations, newAnn],
        }));
        setActivePageIdx(pageIdx);
        setSelectedAnnId(newAnn.id);
        if (newAnn.kind === 'text') {
          setEditingAnnId(newAnn.id);
        }
        // Keep highlight tool active so user can highlight multiple lines smoothly
        if (tool !== 'highlight') {
          setTool('select');
        }
      },
      [fontSize, highlightColor, mutatePageAt, rectColor, textColor, tool]
    );

    const handleAddHighlightRect = useCallback(
      (
        pageIdx: number,
        rect: { xPct: number; yPct: number; wPct: number; hPct: number }
      ) => {
        const newAnn: PdfAnnotation = {
          id: `ann-hl-${Date.now()}`,
          kind: 'highlight',
          xPct: rect.xPct,
          yPct: rect.yPct,
          wPct: rect.wPct,
          hPct: rect.hPct,
          text: '',
          color: highlightColor,
          fontSize,
        };
        mutatePageAt(pageIdx, (p) => ({
          ...p,
          annotations: [...p.annotations, newAnn],
        }));
        setActivePageIdx(pageIdx);
        setSelectedAnnId(newAnn.id);
      },
      [fontSize, highlightColor, mutatePageAt]
    );

    const handleStartDragAnnotation = useCallback(
      (
        pageIdx: number,
        overlayEl: HTMLDivElement,
        mode: 'move' | 'resize',
        ann: PdfAnnotation,
        clientX: number,
        clientY: number
      ) => {
        dragAnnRef.current = {
          pageIdx,
          overlayEl,
          mode,
          annId: ann.id,
          startX: clientX,
          startY: clientY,
          origXPct: ann.xPct,
          origYPct: ann.yPct,
          origWPct: ann.wPct,
          origHPct: ann.hPct,
        };
      },
      []
    );

    const handleCommitStroke = useCallback(
      (pageIdx: number, stroke: PdfStroke) => {
        mutatePageAt(pageIdx, (p) => ({
          ...p,
          strokes: [...p.strokes, stroke],
        }));
      },
      [mutatePageAt]
    );

    const handleReplacePageStrokes = useCallback(
      (pageIdx: number, strokes: PdfStroke[], snapshotBefore?: PdfStroke[]) => {
        if (snapshotBefore) {
          setPages((prev) => {
            const snap = prev.map((p, idx) =>
              idx === pageIdx ? { ...p, strokes: snapshotBefore } : p
            );
            setHistoryPast((past) => [...past.slice(-29), clonePages(snap)]);
            setHistoryFuture([]);
            return prev.map((p, idx) =>
              idx === pageIdx ? { ...p, strokes } : p
            );
          });
          markDirty(true);
        } else {
          mutatePageAt(
            pageIdx,
            (p) => ({ ...p, strokes }),
            false
          );
        }
      },
      [markDirty, mutatePageAt]
    );

    const handleStartTouchPan = useCallback((clientX: number, clientY: number) => {
      const scrollEl = viewportScrollRef.current;
      if (!scrollEl) return;
      panDragRef.current = {
        startX: clientX,
        startY: clientY,
        origScrollLeft: scrollEl.scrollLeft,
        origScrollTop: scrollEl.scrollTop,
      };
    }, []);

    // Detect text selection on PDF Text Layer -> show Acrobat quick Highlight / Copy / Redact bar
    const handleTextSelectionFinished = useCallback(
      (pageIdx: number, overlayEl: HTMLDivElement) => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          setSelectionPopover(null);
          return;
        }
        const selectedText = sel.toString().trim();
        if (!selectedText) {
          setSelectionPopover(null);
          return;
        }
        const range = sel.getRangeAt(0);
        if (!overlayEl.contains(range.commonAncestorContainer)) {
          return;
        }
        const pageRect = overlayEl.getBoundingClientRect();
        if (pageRect.width <= 0 || pageRect.height <= 0) return;

        const clientRects = Array.from(range.getClientRects()).filter(
          (r) => r.width > 1 && r.height > 1
        );
        if (clientRects.length === 0) {
          setSelectionPopover(null);
          return;
        }

        const relRects = mergeSelectionRects(
          clientRects.map((r) => ({
            xPct: Math.max(0, Math.min(0.99, (r.left - pageRect.left) / pageRect.width)),
            yPct: Math.max(0, Math.min(0.99, (r.top - pageRect.top) / pageRect.height)),
            wPct: Math.min(1, r.width / pageRect.width),
            hPct: Math.min(0.15, (r.height * 1.05) / pageRect.height),
          }))
        );

        const firstRect = range.getBoundingClientRect();
        const x = Math.max(
          16,
          Math.min(window.innerWidth - 310, firstRect.left + firstRect.width / 2 - 140)
        );
        const y = Math.max(64, firstRect.top - 48);

        setCopiedSelection(false);
        setSelectionPopover({
          pageIdx,
          text: selectedText,
          x,
          y,
          rects: relRects,
        });
      },
      []
    );

    const applyHighlightOrRedactToSelection = (
      kind: 'highlight' | 'redact',
      color: string
    ) => {
      if (!selectionPopover || selectionPopover.rects.length === 0) return;
      const now = Date.now();
      const newAnns: PdfAnnotation[] = selectionPopover.rects.map((r, i) => ({
        id: `ann-sel-${now}-${i}`,
        kind,
        xPct: r.xPct,
        yPct: r.yPct,
        wPct: r.wPct,
        hPct: r.hPct,
        text: '',
        color,
        fontSize: 12,
      }));
      mutatePageAt(selectionPopover.pageIdx, (p) => ({
        ...p,
        annotations: [...p.annotations, ...newAnns],
      }));
      window.getSelection()?.removeAllRanges();
      setSelectionPopover(null);
    };

    const undoLastStroke = () => {
      mutateActivePage((p) => ({
        ...p,
        strokes: p.strokes.slice(0, -1),
      }));
    };

    const clearPageStrokes = () => {
      mutateActivePage((p) => ({ ...p, strokes: [] }));
    };

    const selectedAnnotation = useMemo(
      () => activePage?.annotations.find((a) => a.id === selectedAnnId) ?? null,
      [activePage, selectedAnnId]
    );

    const updateSelectedAnnotation = (patch: Partial<PdfAnnotation>) => {
      if (!selectedAnnId) return;
      mutateActivePage(
        (p) => ({
          ...p,
          annotations: p.annotations.map((a) =>
            a.id === selectedAnnId ? { ...a, ...patch } : a
          ),
        }),
        false
      );
    };

    const deleteAnnotation = (id: string) => {
      mutateActivePage((p) => ({
        ...p,
        annotations: p.annotations.filter((a) => a.id !== id),
      }));
      if (selectedAnnId === id) setSelectedAnnId(null);
    };

    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-2 bg-slate-100 dark:bg-slate-950 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-red-600" />
          <span>Renderizando documento PDF...</span>
        </div>
      );
    }

    const editorMode = readerMode === 'acrobat';
    const pdfMenus: MenuBarMenu[] = [
      {
        label: 'Arquivo',
        items: [
          { label: 'Imprimir', shortcut: 'Ctrl+P', onSelect: () => void handlePrintPdf() },
          'separator',
          { label: 'Baixar página atual como imagem (.png)', disabled: !editorMode, onSelect: () => void handleExportActivePagePng() },
          { label: 'Baixar todas as páginas como imagens (.zip)', disabled: !editorMode, onSelect: () => void handleExportAllPagesZip() },
          { label: 'Baixar o texto (.txt)', disabled: !editorMode, onSelect: () => void handleExportAllText() },
          'separator',
          { label: 'Juntar com outro PDF…', disabled: !editorMode, onSelect: () => mergeInputRef.current?.click() },
          { label: 'Reduzir tamanho do arquivo', disabled: !editorMode, onSelect: () => void handleOptimizePdf() },
        ],
      },
      {
        label: 'Editar',
        items: [
          { label: 'Desfazer', shortcut: 'Ctrl+Z', disabled: !editorMode, onSelect: handleUndo },
          { label: 'Refazer', shortcut: 'Ctrl+Y', disabled: !editorMode, onSelect: handleRedo },
          'separator',
          { label: 'Localizar no PDF', shortcut: 'Ctrl+F', disabled: !editorMode, onSelect: () => { setMobileToolbarOpen(true); requestAnimationFrame(() => searchInputRef.current?.focus()); } },
        ],
      },
      {
        label: 'Ver',
        items: [
          { label: 'Editor', checked: editorMode, onSelect: () => void switchReaderMode('acrobat') },
          { label: 'Leitor do navegador', checked: !editorMode, onSelect: () => void switchReaderMode('browser') },
          'separator',
          { label: 'Painel de páginas', checked: sidebarOpen, disabled: !editorMode, onSelect: () => setSidebarOpen((v) => !v) },
          { label: 'Rolagem contínua', checked: layoutMode === 'continuous', disabled: !editorMode, onSelect: () => setLayoutMode('continuous') },
          { label: 'Uma página por vez', checked: layoutMode === 'single', disabled: !editorMode, onSelect: () => setLayoutMode('single') },
          { label: 'Duas páginas lado a lado', checked: layoutMode === 'two-page', disabled: !editorMode, onSelect: () => setLayoutMode('two-page') },
          'separator',
          { label: 'Ajustar à largura', disabled: !editorMode, onSelect: fitToWidth },
          { label: 'Ajustar à página', disabled: !editorMode, onSelect: fitToPage },
          { label: 'Tamanho real (100%)', disabled: !editorMode, onSelect: () => applyManualZoom(1) },
          { label: 'Aumentar zoom', shortcut: 'Ctrl++', disabled: !editorMode, onSelect: () => applyManualZoom((z) => z + 0.1) },
          { label: 'Diminuir zoom', shortcut: 'Ctrl+-', disabled: !editorMode, onSelect: () => applyManualZoom((z) => z - 0.1) },
        ],
      },
      {
        label: 'Inserir',
        items: [
          { label: 'Texto', disabled: !editorMode, checked: tool === 'text', onSelect: () => setTool('text') },
          { label: 'Destaque (marca-texto)', disabled: !editorMode, checked: tool === 'highlight', onSelect: () => setTool('highlight') },
          { label: 'Desenho à mão livre', disabled: !editorMode, checked: tool === 'draw', onSelect: () => setTool('draw') },
          { label: 'Retângulo', disabled: !editorMode, checked: tool === 'rect', onSelect: () => setTool('rect') },
          { label: 'Tarja (ocultar conteúdo)', disabled: !editorMode, checked: tool === 'redact', onSelect: () => setTool('redact') },
          'separator',
          { label: 'Assinatura…', disabled: !editorMode, onSelect: () => setShowSignModal(true) },
          { label: 'Data de hoje', disabled: !editorMode, onSelect: applyDateStamp },
        ],
      },
      {
        label: 'Páginas',
        items: [
          { label: 'Girar para a direita', disabled: !editorMode, onSelect: () => rotateActivePage(90) },
          { label: 'Girar para a esquerda', disabled: !editorMode, onSelect: () => rotateActivePage(-90) },
          { label: 'Duplicar página atual', disabled: !editorMode, onSelect: duplicateActivePage },
          { label: 'Excluir página atual', disabled: !editorMode, onSelect: () => deletePage(activePageIdx) },
          'separator',
          { label: 'Extrair páginas…', disabled: !editorMode, onSelect: () => void handleExtractPages() },
          { label: 'Dividir em partes…', disabled: !editorMode, onSelect: () => void handleSplitEveryNPages() },
        ],
      },
      {
        label: 'Ferramentas',
        items: [
          { label: 'Reconhecer texto (OCR)…', disabled: !editorMode, onSelect: () => setShowOcrDrawer(true) },
          { label: 'Selecionar texto', disabled: !editorMode, checked: tool === 'select', onSelect: () => setTool('select') },
          { label: 'Mão (arrastar a página)', disabled: !editorMode, checked: tool === 'hand', onSelect: () => setTool('hand') },
        ],
      },
    ];

    return (
      <div className="flex flex-col h-full bg-slate-200 dark:bg-slate-950">
        <div className="flex items-center gap-2 px-3 pt-1 bg-white dark:bg-slate-900 shrink-0">
          <MenuBar
            menus={pdfMenus}
            ariaLabel="Menu do PDF"
            trailing={
              <button
                type="button"
                onClick={() => setMobileToolbarOpen((v) => !v)}
                aria-expanded={mobileToolbarOpen}
                aria-label={mobileToolbarOpen ? 'Ocultar barra de ferramentas' : 'Mostrar barra de ferramentas'}
                className={`md:hidden ml-auto shrink-0 w-9 h-8 inline-flex items-center justify-center rounded-md border ${mobileToolbarOpen ? 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/60 dark:text-blue-200 dark:border-blue-800' : 'text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'}`}
              >
                <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              </button>
            }
          />
        </div>
        {/* PDF toolbar */}
        <div className={`${mobileToolbarOpen ? 'flex' : 'hidden'} md:flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0`}>
          {/* Left: Mode Switcher (Acrobat vs Native Browser) + Sidebar Toggle */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              role="tablist"
              aria-label="Modo de leitura PDF"
            >
              <button
                type="button"
                role="tab"
                aria-selected={readerMode === 'acrobat'}
                onClick={() => void switchReaderMode('acrobat')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  readerMode === 'acrobat'
                    ? 'bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
                title="Editor de PDF: rolagem contínua, seleção de texto, marca-texto, anotações e edição de páginas"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Editor</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={readerMode === 'browser'}
                onClick={() => void switchReaderMode('browser')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  readerMode === 'browser'
                    ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
                title="Leitor nativo do navegador (Chrome/Edge/Firefox PDF viewer)"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Navegador</span>
              </button>
            </div>

            {readerMode === 'acrobat' && (
              <>
                <button
                  type="button"
                  onClick={() => setSidebarOpen((v) => !v)}
                  className={`p-1.5 rounded-md transition-colors ${
                    sidebarOpen
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title={sidebarOpen ? 'Ocultar painel lateral' : 'Mostrar miniaturas e sumário'}
                >
                  <PanelLeft className="w-4 h-4" />
                </button>

                <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={historyPast.length === 0}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
                  title="Desfazer (Ctrl+Z)"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={historyFuture.length === 0}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
                  title="Refazer (Ctrl+Y)"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>

                <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

                {/* Acrobat Cursor Tools: Select Text / Hand Pan / Annotate */}
                <button
                  type="button"
                  onClick={() => setTool('select')}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tool === 'select'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Selecionar texto do PDF (para copiar ou destacar) e mover anotações"
                >
                  <MousePointer2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Selecionar</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTool('hand');
                    setSelectionPopover(null);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tool === 'hand'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Ferramenta mão: arraste para navegar pelo documento"
                >
                  <Hand className="w-3.5 h-3.5" />
                  <span className="hidden 2xl:inline">Mão</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTool((prev) => (prev === 'highlight' ? 'select' : 'highlight'));
                    setSelectionPopover(null);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tool === 'highlight'
                      ? 'bg-amber-400 text-slate-950 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Arraste sobre o texto para destacar (sem cobrir as letras)"
                >
                  <Highlighter className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Destacar</span>
                </button>

                {tool === 'highlight' && (
                  <div className="inline-flex items-center gap-1.5 ml-0.5 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs">
                    {HIGHLIGHT_SWATCHES.map((sw) => (
                      <button
                        key={sw.color}
                        type="button"
                        onClick={() => setHighlightColor(sw.color)}
                        style={{ backgroundColor: sw.color }}
                        className={`w-3.5 h-3.5 rounded-full shrink-0 border border-black/15 ${
                          highlightColor.toLowerCase() === sw.color
                            ? 'ring-2 ring-offset-1 ring-amber-600 dark:ring-amber-400'
                            : ''
                        }`}
                        title={`Marca-texto ${sw.label}`}
                        aria-label={`Cor do destaque ${sw.label}`}
                      />
                    ))}
                    <input
                      type="color"
                      value={highlightColor}
                      onChange={(e) => setHighlightColor(e.target.value)}
                      className="w-5 h-5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                      title="Cor personalizada do destaque"
                    />
                    <span className="hidden 2xl:inline text-[11px] text-amber-800 dark:text-amber-200 whitespace-nowrap">
                      Arraste na página
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setTool((prev) => (prev === 'text' ? 'select' : 'text'));
                    setSelectionPopover(null);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    tool === 'text'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Inserir anotação de texto clicando sobre a página"
                >
                  <Type className="w-3.5 h-3.5" />
                  <span>Texto</span>
                </button>

                {tool === 'text' && (
                  <div className="inline-flex items-center gap-1.5 ml-0.5 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 text-xs">
                    {['#1d4ed8', '#0f172a', '#dc2626', '#059669'].map((sw) => (
                      <button
                        key={sw}
                        type="button"
                        onClick={() => setTextColor(sw)}
                        style={{ backgroundColor: sw }}
                        className={`w-3.5 h-3.5 rounded-full shrink-0 ${
                          textColor.toLowerCase() === sw
                            ? 'ring-2 ring-offset-1 ring-blue-600 dark:ring-blue-400'
                            : ''
                        }`}
                        aria-label={`Cor do texto ${sw}`}
                      />
                    ))}
                    <input
                      type="color"
                      value={textColor}
                      onChange={(e) => setTextColor(e.target.value)}
                      className="w-5 h-5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                      title="Cor personalizada do texto"
                    />
                    <input
                      type="number"
                      min={8}
                      max={48}
                      value={fontSize}
                      onChange={(e) => setFontSize(Number(e.target.value) || 14)}
                      className="w-12 px-1 py-0.5 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 tabular-nums"
                      title="Tamanho da fonte (pt)"
                      aria-label="Tamanho da fonte"
                    />
                    <span className="hidden 2xl:inline text-[11px] text-blue-700 dark:text-blue-300 whitespace-nowrap">
                      Clique na página
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setTool('rect');
                    setSelectionPopover(null);
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    tool === 'rect'
                      ? 'bg-red-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Inserir retângulo de destaque"
                >
                  <Square className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTool('redact');
                    setSelectionPopover(null);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    tool === 'redact'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Tarjar conteúdo sensível permanentemente"
                >
                  <span className="w-3 h-3 rounded-xs bg-current inline-block" />
                  <span className="hidden xl:inline">Tarjar</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTool((prev) => (prev === 'draw' ? 'select' : 'draw'));
                    setSelectionPopover(null);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    tool === 'draw'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Desenhar no estilo Keep (caneta suave, marcador, marca-texto e borracha)"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Desenhar</span>
                </button>

                <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

                <button
                  type="button"
                  onClick={() => rotateActivePage(-90)}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Girar página atual 90° esquerda"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => rotateActivePage(90)}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Girar página atual 90° direita"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void insertBlankA4Page()}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Inserir página em branco A4"
                >
                  <FilePlus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={duplicateActivePage}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Duplicar página atual"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>

                <input
                  ref={mergeInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={(e) => void handleMergePdfFile(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => mergeInputRef.current?.click()}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Mesclar / anexar páginas de outro PDF"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowExtractPanel((v) => !v);
                    setShowWatermarkPanel(false);
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    showExtractPanel
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Extrair páginas para novo PDF"
                >
                  <Scissors className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowWatermarkPanel((v) => !v);
                    setShowExtractPanel(false);
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    watermark.enabled || addPageNumbers || showWatermarkPanel
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Marca d'água e numeração de páginas"
                >
                  <Stamp className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setShowSignModal(true)}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors ${
                    showSignModal
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Assinar ou aplicar carimbo rápido na página atual"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Assinar</span>
                </button>

                <button
                  type="button"
                  disabled={optimizingPdf}
                  onClick={() => void handleOptimizePdf()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  title="Comprimir / otimizar tamanho do PDF no servidor"
                >
                  {optimizingPdf ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Minimize2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <span className="hidden xl:inline">Otimizar</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowTextDrawer((v) => !v);
                    setShowOcrDrawer(false);
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    showTextDrawer
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Painel de extração de texto (copiar / exportar .txt)"
                >
                  <FileText className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowOcrDrawer((v) => !v);
                    setShowTextDrawer(false);
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    showOcrDrawer
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="OCR para PDF escaneado (Tesseract)"
                >
                  <ScanText className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  disabled={exportingPng}
                  onClick={() => void handleExportActivePagePng()}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  title="Exportar página atual como imagem PNG (2x)"
                >
                  {exportingPng ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ImageDown className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  )}
                </button>

                {pages.length > 1 && (
                  <button
                    type="button"
                    disabled={Boolean(exportingZipProgress)}
                    onClick={() => void handleExportAllPagesZip()}
                    className="inline-flex items-center gap-1 px-1.5 py-1 text-xs rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                    title="Exportar todas as páginas como PNG em .ZIP"
                  >
                    {exportingZipProgress ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span className="font-mono text-[11px]">{exportingZipProgress}</span>
                      </>
                    ) : (
                      <FolderArchive className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  disabled={printing}
                  onClick={() => void handlePrintPdf()}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  title="Imprimir PDF"
                >
                  {printing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Printer className="w-3.5 h-3.5" />
                  )}
                </button>
              </>
            )}
          </div>

          {/* Right: Zoom -, Zoom %, Zoom +, Ajustar Largura, and Search (Acrobat mode) */}
          {readerMode === 'acrobat' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Top-bar Zoom - / % / + and Fit-to-Width */}
              <div className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => applyManualZoom((z) => z - 0.15)}
                  className="p-1 rounded-md text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 transition-colors"
                  title="Diminuir zoom (-)"
                  aria-label="Diminuir zoom"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <select
                  value={
                    ZOOM_PRESETS.includes(zoom) && fitMode === 'none'
                      ? String(zoom)
                      : 'custom'
                  }
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'fit-w') fitToWidth();
                    else if (v === 'fit-p') fitToPage();
                    else {
                      const num = Number(v);
                      if (Number.isFinite(num)) applyManualZoom(num);
                    }
                  }}
                  aria-label="Porcentagem de zoom"
                  className="px-1 py-0.5 rounded bg-transparent text-slate-800 dark:text-slate-100 text-[11px] tabular-nums focus:outline-none cursor-pointer"
                >
                  {(!ZOOM_PRESETS.includes(zoom) || fitMode !== 'none') && (
                    <option value="custom" className="bg-white dark:bg-slate-900">
                      {Math.round(zoom * 100)}%
                    </option>
                  )}
                  {ZOOM_PRESETS.map((z) => (
                    <option key={z} value={String(z)} className="bg-white dark:bg-slate-900">
                      {Math.round(z * 100)}%
                    </option>
                  ))}
                  <option value="fit-w" className="bg-white dark:bg-slate-900">
                    Ajustar largura
                  </option>
                  <option value="fit-p" className="bg-white dark:bg-slate-900">
                    Ajustar página
                  </option>
                </select>
                <button
                  type="button"
                  onClick={() => applyManualZoom((z) => z + 0.15)}
                  className="p-1 rounded-md text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 transition-colors"
                  title="Aumentar zoom (+)"
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />
                <button
                  type="button"
                  onClick={fitToWidth}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    fitMode === 'width'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
                  }`}
                  title="Ajustar PDF à largura da tela"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Ajustar largura</span>
                </button>
              </div>

              <div className="flex items-center gap-1">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSearchText();
                    }}
                    placeholder="Buscar (Ctrl+F)..."
                    className="w-32 sm:w-40 pl-7 pr-6 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchTerm('');
                        setSearchMatches([]);
                      }}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleSearchText()}
                  disabled={searching}
                  className="px-2 py-1 text-xs font-medium rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  {searching ? '...' : 'Ir'}
                </button>
                {searchMatches.length > 0 && (
                  <div className="inline-flex items-center gap-0.5 text-xs text-blue-600 dark:text-blue-400 font-medium tabular-nums">
                    <button
                      type="button"
                      onClick={() => jumpSearchMatch(-1)}
                      className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Ocorrência anterior"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span>
                      {activeMatchCursor + 1}/{searchMatches.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => jumpSearchMatch(1)}
                      className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Próxima ocorrência"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Leitor nativo do navegador ativo</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => void switchReaderMode('acrobat')}
                className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
              >
                Voltar para o editor (anotar / editar)
              </button>
            </div>
          )}
        </div>

        {/* Keep-style Drawing Sub-Toolbar (Acrobat Draw Mode) */}
        {readerMode === 'acrobat' && tool === 'draw' && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Sub-tools: Pen | Marker | Highlighter | Eraser */}
              <div className="inline-flex items-center p-0.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setDrawSubTool('pen')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
                    drawSubTool === 'pen'
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                  title="Caneta esferográfica suave com pressão"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Caneta</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawSubTool('marker')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
                    drawSubTool === 'marker'
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                  title="Marcador ponta média"
                >
                  <Pen className="w-3.5 h-3.5" />
                  <span>Marcador</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawSubTool('highlighter')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
                    drawSubTool === 'highlighter'
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                  title="Marca-texto livre (não cobre o texto — segure Shift para linha reta)"
                >
                  <Highlighter className="w-3.5 h-3.5" />
                  <span>Marca-texto</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawSubTool('eraser')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
                    drawSubTool === 'eraser'
                      ? 'bg-red-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                  title="Borracha (parcial ou por traço)"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>Borracha</span>
                </button>
              </div>

              {drawSubTool === 'eraser' ? (
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setEraserMode('partial')}
                    className={`px-2 py-0.5 rounded font-medium ${
                      eraserMode === 'partial'
                        ? 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Parcial
                  </button>
                  <button
                    type="button"
                    onClick={() => setEraserMode('stroke')}
                    className={`px-2 py-0.5 rounded font-medium ${
                      eraserMode === 'stroke'
                        ? 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Traço inteiro
                  </button>
                  <input
                    type="range"
                    min={8}
                    max={48}
                    step={2}
                    value={eraserSize}
                    onChange={(e) => setEraserSize(Number(e.target.value))}
                    className="w-16 accent-red-600"
                    title={`Tamanho da borracha: ${eraserSize}px`}
                  />
                </div>
              ) : (
                <>
                  {/* Color swatches + picker */}
                  <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    {PDF_DRAW_INK_SWATCHES.map((sw) => (
                      <button
                        key={sw.color}
                        type="button"
                        onClick={() => setActiveDrawColor(sw.color)}
                        style={{ backgroundColor: sw.color }}
                        className={`w-4 h-4 rounded-full border border-black/15 transition-transform ${
                          activeDrawColor.toLowerCase() === sw.color
                            ? 'ring-2 ring-offset-1 ring-blue-600 dark:ring-blue-400 scale-110'
                            : 'hover:scale-105'
                        }`}
                        title={sw.label}
                        aria-label={`Cor ${sw.label}`}
                      />
                    ))}
                    <input
                      type="color"
                      value={activeDrawColor}
                      onChange={(e) => setActiveDrawColor(e.target.value)}
                      className="w-5 h-5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                      title="Cor personalizada"
                    />
                  </div>

                  {/* Stroke thickness presets + fine slider */}
                  <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    {(drawSubTool === 'highlighter'
                      ? [10, 15, 22, 30]
                      : drawSubTool === 'marker'
                        ? [3, 5, 8, 12]
                        : [1.4, 2.2, 3.6, 5.5]
                    ).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setActiveDrawSize(preset)}
                        className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors ${
                          Math.abs(activeDrawSize - preset) < 0.25
                            ? 'bg-blue-100 dark:bg-blue-950/70 ring-1 ring-blue-500'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                        title={`Espessura ${preset}pt`}
                      >
                        <span
                          style={{
                            width: `${Math.max(3, Math.min(16, preset * (drawSubTool === 'highlighter' ? 0.5 : 1.4)))}px`,
                            height: `${Math.max(3, Math.min(16, preset * (drawSubTool === 'highlighter' ? 0.5 : 1.4)))}px`,
                            backgroundColor: activeDrawColor,
                          }}
                          className="rounded-full block"
                        />
                      </button>
                    ))}
                    <input
                      type="range"
                      min={drawSubTool === 'highlighter' ? 6 : 1}
                      max={drawSubTool === 'highlighter' ? 36 : 16}
                      step={drawSubTool === 'highlighter' ? 1 : 0.4}
                      value={activeDrawSize}
                      onChange={(e) => setActiveDrawSize(Number(e.target.value))}
                      className="w-16 accent-blue-600"
                      title={`Espessura: ${activeDrawSize}pt`}
                    />
                  </div>

                  {/* Stabilizer level */}
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    <span className="px-1.5 text-[11px] text-slate-400">Estab.:</span>
                    {PDF_STABILIZER_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setStabilizer(opt.value)}
                        className={`px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors ${
                          stabilizer === opt.value
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPalmRejection((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border font-medium transition-colors ${
                  palmRejection
                    ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
                title="Rejeição de palma: dedo move a página e apenas a caneta/mouse escreve"
              >
                <Hand className="w-3 h-3" />
                <span className="hidden xl:inline">
                  {palmRejection ? 'Só Caneta (Palma Off)' : 'Toque + Caneta'}
                </span>
              </button>

              {activePage && activePage.strokes.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={undoLastStroke}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                    title="Desfazer último traço nesta página"
                  >
                    <Undo2 className="w-3 h-3" />
                    <span className="hidden md:inline">Desfazer traço</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearPageStrokes}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    title="Limpar desenhos desta página"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span className="hidden md:inline">Limpar pág.</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {optimizeBanner && (
          <div className="flex items-center justify-between gap-2 px-4 py-1.5 bg-emerald-50 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 shrink-0">
            <span>{optimizeBanner}</span>
            <button
              type="button"
              onClick={() => setOptimizeBanner(null)}
              className="p-0.5 text-emerald-700 dark:text-emerald-300 hover:opacity-75"
              aria-label="Fechar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Native Browser PDF Reader View */}
        {readerMode === 'browser' ? (
          <div className="flex-1 relative bg-slate-700 dark:bg-slate-950 min-h-0">
            {refreshingBrowserPdf || !browserPdfUrl ? (
              <div className="flex flex-col items-center justify-center h-full gap-2 text-xs text-slate-200">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Carregando leitor nativo do navegador...</span>
              </div>
            ) : (
              <iframe
                key={browserPdfUrl}
                src={`${browserPdfUrl}#page=${activePageIdx + 1}&view=FitH`}
                title={`Leitor nativo — ${entry.name}`}
                className="w-full h-full border-0 bg-white"
              />
            )}
          </div>
        ) : (
          <>
            {/* Extract / Split Pages Bar */}
            {showExtractPanel && (
              <div className="flex flex-wrap items-center gap-2.5 px-4 py-2 bg-blue-50/80 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
                <div className="inline-flex items-center p-0.5 rounded-lg bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800">
                  <button
                    type="button"
                    onClick={() => setSplitMode('range')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      splitMode === 'range'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Extrair intervalo
                  </button>
                  <button
                    type="button"
                    onClick={() => setSplitMode('every_n')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      splitMode === 'every_n'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    Dividir em vários PDFs
                  </button>
                </div>

                {splitMode === 'range' ? (
                  <>
                    <input
                      type="text"
                      value={extractRange}
                      onChange={(e) => setExtractRange(e.target.value)}
                      placeholder={`Ex: 1-2, ${pages.length}`}
                      className="w-40 px-2.5 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
                    />
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      ({parsePageRangeInput(extractRange, pages.length).length} de{' '}
                      {pages.length} págs.)
                    </span>
                    <button
                      type="button"
                      disabled={extracting}
                      onClick={() => void handleExtractPages()}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50"
                    >
                      {extracting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Criar PDF extraído</span>
                    </button>
                  </>
                ) : (
                  <>
                    <span className="text-blue-900 dark:text-blue-200 font-medium">
                      Separar a cada:
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, pages.length)}
                      value={splitChunkSize}
                      onChange={(e) =>
                        setSplitChunkSize(
                          Math.max(1, Math.min(pages.length, Number(e.target.value) || 1))
                        )
                      }
                      className="w-16 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono text-center"
                    />
                    <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                      pág(s) → gera{' '}
                      <strong>
                        {Math.ceil(pages.length / Math.max(1, splitChunkSize))}
                      </strong>{' '}
                      arquivos PDF na pasta
                    </span>
                    <button
                      type="button"
                      disabled={extracting}
                      onClick={() => void handleSplitEveryNPages()}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50"
                    >
                      {extracting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>
                        Dividir em {Math.ceil(pages.length / Math.max(1, splitChunkSize))} PDFs
                      </span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setShowExtractPanel(false)}
                  className="ml-auto p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Watermark & Page Numbers Bar */}
            {showWatermarkPanel && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-amber-50/80 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-xs shrink-0">
                <label className="inline-flex items-center gap-1.5 font-medium text-amber-900 dark:text-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={watermark.enabled}
                    onChange={(e) => {
                      setWatermark((w) => ({ ...w, enabled: e.target.checked }));
                      markDirty(true);
                    }}
                    className="w-3.5 h-3.5 rounded accent-amber-600"
                  />
                  <span>Marca d&apos;água:</span>
                </label>
                <input
                  type="text"
                  value={watermark.text}
                  onChange={(e) => {
                    setWatermark((w) => ({ ...w, text: e.target.value }));
                    if (watermark.enabled) markDirty(true);
                  }}
                  placeholder="Ex: CONFIDENCIAL"
                  className="w-40 px-2 py-1 rounded border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span>Opac.:</span>
                  <input
                    type="range"
                    min={0.08}
                    max={0.6}
                    step={0.02}
                    value={watermark.opacity}
                    onChange={(e) => {
                      setWatermark((w) => ({
                        ...w,
                        opacity: Number(e.target.value),
                      }));
                      if (watermark.enabled) markDirty(true);
                    }}
                    className="w-20 accent-amber-600"
                  />
                  <span className="tabular-nums w-8">
                    {Math.round(watermark.opacity * 100)}%
                  </span>
                </label>
                <input
                  type="color"
                  value={watermark.color}
                  onChange={(e) => {
                    setWatermark((w) => ({ ...w, color: e.target.value }));
                    if (watermark.enabled) markDirty(true);
                  }}
                  className="w-6 h-6 rounded border border-amber-300 cursor-pointer"
                  title="Cor da marca d'água"
                />

                <div className="w-px h-4 bg-amber-300/60 dark:bg-amber-800 mx-1" />

                <label className="inline-flex items-center gap-1.5 font-medium text-amber-900 dark:text-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={addPageNumbers}
                    onChange={(e) => {
                      setAddPageNumbers(e.target.checked);
                      markDirty(true);
                    }}
                    className="w-3.5 h-3.5 rounded accent-amber-600"
                  />
                  <Hash className="w-3.5 h-3.5" />
                  <span>Numerar rodapé</span>
                </label>

                <button
                  type="button"
                  onClick={() => setShowWatermarkPanel(false)}
                  className="ml-auto p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Selected Annotation Inspector Bar */}
            {selectedAnnotation && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-1.5 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
                <span className="font-semibold text-blue-800 dark:text-blue-200">
                  {selectedAnnotation.kind === 'text'
                    ? 'Texto'
                    : selectedAnnotation.kind === 'highlight'
                      ? 'Destaque'
                      : selectedAnnotation.kind === 'redact'
                        ? 'Tarja'
                        : selectedAnnotation.kind === 'signature'
                          ? 'Assinatura'
                          : 'Retângulo'}
                </span>
                {selectedAnnotation.kind === 'text' && (
                  <>
                    <input
                      type="text"
                      value={selectedAnnotation.text}
                      onChange={(e) =>
                        updateSelectedAnnotation({ text: e.target.value })
                      }
                      className="w-56 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                    <label className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
                      <span>Tam.:</span>
                      <input
                        type="number"
                        min={8}
                        max={48}
                        value={selectedAnnotation.fontSize}
                        onChange={(e) => {
                          const val = Number(e.target.value) || 14;
                          setFontSize(val);
                          updateSelectedAnnotation({ fontSize: val });
                        }}
                        className="w-14 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 tabular-nums"
                      />
                    </label>
                  </>
                )}
                {selectedAnnotation.kind !== 'redact' &&
                  selectedAnnotation.kind !== 'signature' && (
                  <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                    <span>Cor:</span>
                    <input
                      type="color"
                      value={selectedAnnotation.color}
                      onChange={(e) => {
                        if (selectedAnnotation.kind === 'text')
                          setTextColor(e.target.value);
                        else if (selectedAnnotation.kind === 'highlight')
                          setHighlightColor(e.target.value);
                        else if (selectedAnnotation.kind === 'rect')
                          setRectColor(e.target.value);
                        updateSelectedAnnotation({ color: e.target.value });
                      }}
                      className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                    />
                  </label>
                )}
                <span className="text-slate-500 dark:text-slate-400 hidden md:inline">
                  Arraste para reposicionar ou redimensione pelo canto inferior direito.
                </span>
                <button
                  type="button"
                  onClick={() => deleteAnnotation(selectedAnnotation.id)}
                  className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remover</span>
                </button>
              </div>
            )}

            {/* Main Acrobat Workspace */}
            <div className="flex-1 flex min-h-0 overflow-hidden relative">
              {/* Left Collapsible Sidebar: Thumbnails + Bookmarks Outline */}
              {sidebarOpen ? (
                <aside className="w-44 sm:w-52 bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col shrink-0">
                  <div className="flex items-stretch border-b border-slate-200 dark:border-slate-800 text-xs font-medium shrink-0">
                    <button
                      type="button"
                      onClick={() => setSidebarTab('thumbs')}
                      className={`flex-1 flex items-center justify-center gap-1 py-2 border-b-2 transition-colors whitespace-nowrap ${
                        sidebarTab === 'thumbs'
                          ? 'border-red-600 text-slate-900 dark:text-white'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5 shrink-0" />
                      <span className="tabular-nums">Págs ({pages.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarTab('outline')}
                      className={`flex-1 flex items-center justify-center gap-1 py-2 border-b-2 transition-colors whitespace-nowrap ${
                        sidebarTab === 'outline'
                          ? 'border-red-600 text-slate-900 dark:text-white'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <ListTree className="w-3.5 h-3.5 shrink-0" />
                      <span>Índice</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarOpen(false)}
                      className="px-2 flex items-center justify-center text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 border-l border-slate-200/80 dark:border-slate-800 transition-colors shrink-0"
                      title="Recolher aba lateral"
                      aria-label="Recolher aba lateral"
                    >
                      <PanelLeftClose className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {sidebarTab === 'thumbs' ? (
                    <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
                      {pages.map((p, idx) => {
                        const active = idx === activePageIdx;
                        const matched = searchMatches.includes(idx);
                        return (
                          <div
                            key={`${p.id}-${proxyVersion}`}
                            draggable
                            onDragStart={() => setDraggedThumbIdx(idx)}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={() => {
                              if (
                                draggedThumbIdx !== null &&
                                draggedThumbIdx !== idx
                              ) {
                                movePage(draggedThumbIdx, idx);
                              }
                              setDraggedThumbIdx(null);
                            }}
                            onDragEnd={() => setDraggedThumbIdx(null)}
                            onClick={() => {
                              scrollToPage(idx);
                              setSelectedAnnId(null);
                            }}
                            className={`p-2 rounded-lg border cursor-pointer transition-colors ${
                              active
                                ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/50'
                                : matched
                                  ? 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30'
                                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <PdfPageThumbnail
                              proxy={pdfProxiesRef.current[p.sourceIdx]}
                              sourcePageIndex={p.sourcePageIndex}
                              rotationDelta={p.rotationDelta}
                            />
                            <div className="mt-1.5 flex items-center justify-between gap-1">
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                                {idx + 1}
                                {p.annotations.length + p.strokes.length > 0 && (
                                  <span className="ml-1 text-blue-600 dark:text-blue-400">
                                    •
                                  </span>
                                )}
                              </span>
                              <div
                                className="flex items-center gap-0.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => movePage(idx, idx - 1)}
                                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                                  title="Mover página para cima"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === pages.length - 1}
                                  onClick={() => movePage(idx, idx + 1)}
                                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                                  title="Mover página para baixo"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={pages.length <= 1}
                                  onClick={() => deletePage(idx)}
                                  className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30"
                                  title="Excluir página"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex-1 overflow-y-auto p-2.5">
                      {outlineItems.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 p-2 leading-relaxed">
                          Este PDF não possui marcadores/índice interno. Use a aba{' '}
                          <strong>Págs</strong> ou o campo de busca para navegar.
                        </p>
                      ) : (
                        <nav className="space-y-0.5">
                          {outlineItems.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              disabled={item.pageIndex === null}
                              onClick={() => {
                                if (item.pageIndex !== null) {
                                  scrollToPage(item.pageIndex);
                                }
                              }}
                              style={{ paddingLeft: `${item.level * 12 + 8}px` }}
                              className="w-full text-left py-1.5 pr-2 rounded-md text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-between gap-2 disabled:opacity-50"
                              title={item.title}
                            >
                              <span className="truncate">{item.title}</span>
                              {item.pageIndex !== null && (
                                <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                  {item.pageIndex + 1}
                                </span>
                              )}
                            </button>
                          ))}
                        </nav>
                      )}
                    </div>
                  )}
                </aside>
              ) : (
                <aside
                  className="w-8 bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col items-center py-1.5 gap-1 shrink-0"
                  aria-label="Aba lateral do PDF recolhida"
                >
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(true)}
                    className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                    title="Expandir aba lateral"
                    aria-label="Expandir aba lateral"
                  >
                    <PanelLeftOpen className="w-3.5 h-3.5" />
                  </button>
                  <div className="w-4 h-px bg-slate-200 dark:bg-slate-800 my-0.5" />
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarTab('thumbs');
                      setSidebarOpen(true);
                    }}
                    className={`w-6 py-1.5 rounded-md flex flex-col items-center gap-0.5 transition-colors ${
                      sidebarTab === 'thumbs'
                        ? 'text-slate-800 dark:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                    title={`Expandir miniaturas de páginas (${pages.length})`}
                    aria-label="Expandir miniaturas de páginas"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span className="text-[11px] font-semibold leading-none tabular-nums">
                      {pages.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarTab('outline');
                      setSidebarOpen(true);
                    }}
                    className={`p-1.5 rounded-md transition-colors ${
                      sidebarTab === 'outline'
                        ? 'text-slate-800 dark:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                    title="Expandir índice do PDF"
                    aria-label="Expandir índice do PDF"
                  >
                    <ListTree className="w-3.5 h-3.5" />
                  </button>
                </aside>
              )}

              {/* Center Acrobat Desk Viewport */}
              <div className="flex-1 flex flex-col min-w-0 relative bg-[#525659] dark:bg-slate-950">
                <div
                  ref={viewportScrollRef}
                  onScroll={handleViewportScroll}
                  tabIndex={0}
                  role="region"
                  aria-label="Páginas do PDF"
                  onPointerDown={(e) => {
                    if (tool !== 'hand' || !viewportScrollRef.current) return;
                    panDragRef.current = {
                      startX: e.clientX,
                      startY: e.clientY,
                      origScrollLeft: viewportScrollRef.current.scrollLeft,
                      origScrollTop: viewportScrollRef.current.scrollTop,
                    };
                  }}
                  onWheel={(e) => {
                    if (e.ctrlKey || e.metaKey) {
                      e.preventDefault();
                      applyManualZoom((z) => z + (e.deltaY < 0 ? 0.1 : -0.1));
                    }
                  }}
                  className={`flex-1 overflow-auto px-6 pt-6 pb-20 ${
                    tool === 'hand' ? 'cursor-grab active:cursor-grabbing' : ''
                  }`}
                >
                  {layoutMode === 'single' && activePage ? (
                    <div className="flex justify-center">
                      <PdfPageSurface
                        key={`${activePage.id}-${proxyVersion}`}
                        page={activePage}
                        pageIdx={activePageIdx}
                        totalPages={pages.length}
                        proxy={pdfProxiesRef.current[activePage.sourceIdx]}
                        zoom={zoom}
                        tool={tool}
                        searchTerm={searchTerm}
                        watermark={watermark}
                        addPageNumbers={addPageNumbers}
                        isActive
                        selectedAnnId={selectedAnnId}
                        editingAnnId={editingAnnId}
                        highlightColor={highlightColor}
                        drawSubTool={drawSubTool}
                        drawColor={activeDrawColor}
                        strokeWidth={activeDrawSize}
                        eraserSize={eraserSize}
                        eraserMode={eraserMode}
                        stabilizer={stabilizer}
                        palmRejection={palmRejection}
                        defaultPoints={basePagePoints}
                        registerNode={registerPageNode}
                        onActivatePage={setActivePageIdx}
                        onSelectAnnotation={handleSelectAnnotation}
                        onStartInlineEdit={handleStartInlineEdit}
                        onFinishInlineEdit={handleFinishInlineEdit}
                        onUpdateTextAnnotation={handleUpdateTextAnnotation}
                        onAddAnnotationAtClick={handleAddAnnotationAtClick}
                        onAddHighlightRect={handleAddHighlightRect}
                        onStartDragAnnotation={handleStartDragAnnotation}
                        onCommitStroke={handleCommitStroke}
                        onReplacePageStrokes={handleReplacePageStrokes}
                        onStartTouchPan={handleStartTouchPan}
                        onTextSelectionFinished={handleTextSelectionFinished}
                        onReportBaseSize={setBasePagePoints}
                      />
                    </div>
                  ) : (
                    <div
                      className={
                        layoutMode === 'two-page'
                          ? 'grid grid-cols-1 xl:grid-cols-2 gap-6 justify-items-center mx-auto w-fit'
                          : 'flex flex-col items-center gap-6'
                      }
                    >
                      {pages.map((p, idx) => (
                        <PdfPageSurface
                          key={`${p.id}-${proxyVersion}`}
                          page={p}
                          pageIdx={idx}
                          totalPages={pages.length}
                          proxy={pdfProxiesRef.current[p.sourceIdx]}
                          zoom={zoom}
                          tool={tool}
                          searchTerm={searchTerm}
                          watermark={watermark}
                          addPageNumbers={addPageNumbers}
                          isActive={idx === activePageIdx}
                          selectedAnnId={selectedAnnId}
                          editingAnnId={editingAnnId}
                          highlightColor={highlightColor}
                          drawSubTool={drawSubTool}
                          drawColor={activeDrawColor}
                          strokeWidth={activeDrawSize}
                          eraserSize={eraserSize}
                          eraserMode={eraserMode}
                          stabilizer={stabilizer}
                          palmRejection={palmRejection}
                          defaultPoints={basePagePoints}
                          registerNode={registerPageNode}
                          onActivatePage={setActivePageIdx}
                          onSelectAnnotation={handleSelectAnnotation}
                          onStartInlineEdit={handleStartInlineEdit}
                          onFinishInlineEdit={handleFinishInlineEdit}
                          onUpdateTextAnnotation={handleUpdateTextAnnotation}
                          onAddAnnotationAtClick={handleAddAnnotationAtClick}
                          onAddHighlightRect={handleAddHighlightRect}
                          onStartDragAnnotation={handleStartDragAnnotation}
                          onCommitStroke={handleCommitStroke}
                          onReplacePageStrokes={handleReplacePageStrokes}
                          onStartTouchPan={handleStartTouchPan}
                          onTextSelectionFinished={handleTextSelectionFinished}
                          onReportBaseSize={setBasePagePoints}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Floating Adobe Acrobat Bottom HUD */}
                <div className="pointer-events-none absolute bottom-4 inset-x-0 flex justify-center px-4 z-20">
                  <div className="pointer-events-auto flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/92 text-slate-100 border border-slate-700/80 shadow-xl backdrop-blur-md text-xs">
                    {/* Page navigation */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={activePageIdx <= 0}
                        onClick={() => scrollToPage(activePageIdx - 1)}
                        className="p-1 rounded-md hover:bg-slate-700/80 disabled:opacity-35"
                        title="Página anterior"
                        aria-label="Página anterior"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="text"
                        value={pageInput}
                        onChange={(e) => setPageInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const n = parseInt(pageInput, 10);
                            if (Number.isFinite(n) && n >= 1 && n <= pages.length) {
                              scrollToPage(n - 1);
                            } else {
                              setPageInput(String(activePageIdx + 1));
                            }
                          }
                        }}
                        onBlur={() => {
                          const n = parseInt(pageInput, 10);
                          if (Number.isFinite(n) && n >= 1 && n <= pages.length) {
                            scrollToPage(n - 1);
                          } else {
                            setPageInput(String(activePageIdx + 1));
                          }
                        }}
                        aria-label="Página atual"
                        className="w-10 text-center py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-100 tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-400"
                      />
                      <span className="text-white/70 tabular-nums">
                        / {pages.length}
                      </span>
                      <button
                        type="button"
                        disabled={activePageIdx >= pages.length - 1}
                        onClick={() => scrollToPage(activePageIdx + 1)}
                        className="p-1 rounded-md hover:bg-slate-700/80 disabled:opacity-35"
                        title="Próxima página"
                        aria-label="Próxima página"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="w-px h-4 bg-slate-700" />

                    {/* Layout switcher */}
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setLayoutMode('continuous')}
                        className={`p-1 rounded-md transition-colors ${
                          layoutMode === 'continuous'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:bg-slate-700/80'
                        }`}
                        title="Rolagem contínua (estilo Acrobat)"
                      >
                        <ScrollText className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayoutMode('single')}
                        className={`p-1 rounded-md transition-colors ${
                          layoutMode === 'single'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:bg-slate-700/80'
                        }`}
                        title="Uma página por vez"
                      >
                        <FileText className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayoutMode('two-page')}
                        className={`p-1 rounded-md transition-colors ${
                          layoutMode === 'two-page'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-300 hover:bg-slate-700/80'
                        }`}
                        title="Duas páginas lado a lado"
                      >
                        <Columns2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="w-px h-4 bg-slate-700" />

                    {/* Zoom controls */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => applyManualZoom((z) => z - 0.15)}
                        className="p-1 rounded-md hover:bg-slate-700/80"
                        title="Reduzir zoom"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <select
                        value={
                          ZOOM_PRESETS.includes(zoom) && fitMode === 'none'
                            ? String(zoom)
                            : 'custom'
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === 'fit-w') fitToWidth();
                          else if (v === 'fit-p') fitToPage();
                          else {
                            const num = Number(v);
                            if (Number.isFinite(num)) applyManualZoom(num);
                          }
                        }}
                        aria-label="Nível de zoom"
                        className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-100 text-[11px] tabular-nums"
                      >
                        {(!ZOOM_PRESETS.includes(zoom) || fitMode !== 'none') && (
                          <option value="custom">{Math.round(zoom * 100)}%</option>
                        )}
                        {ZOOM_PRESETS.map((z) => (
                          <option key={z} value={String(z)}>
                            {Math.round(z * 100)}%
                          </option>
                        ))}
                        <option value="fit-w">Ajustar largura</option>
                        <option value="fit-p">Ajustar página</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => applyManualZoom((z) => z + 0.15)}
                        className="p-1 rounded-md hover:bg-slate-700/80"
                        title="Aumentar zoom"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={fitToWidth}
                        className={`p-1 rounded-md transition-colors ${
                          fitMode === 'width'
                            ? 'bg-blue-600 text-white'
                            : 'hover:bg-slate-700/80'
                        }`}
                        title="Ajustar à largura"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <span className="hidden lg:inline text-[11px] text-white/70 border-l border-slate-700 pl-2 tabular-nums">
                      {describePaperSize(basePagePoints.width, basePagePoints.height)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Optional Right Text Extraction & Copy Drawer */}
              {showTextDrawer && (
                <aside className="w-72 sm:w-80 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col shrink-0">
                  <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Texto da Página {activePageIdx + 1}
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Selecione ou copie o texto extraído
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowTextDrawer(false)}
                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 px-3 py-2 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-900/50">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(pageExtractedText);
                        setCopiedText(true);
                        setTimeout(() => setCopiedText(false), 1800);
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      {copiedText ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedText ? 'Copiado!' : 'Copiar página'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingFullText}
                      onClick={() => void handleExportAllText()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                      title="Exportar texto de todas as páginas em arquivo .txt"
                    >
                      {exportingFullText ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileText className="w-3.5 h-3.5" />
                      )}
                      <span>.TXT</span>
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto p-3">
                    {loadingText ? (
                      <div className="flex items-center justify-center py-10 text-xs text-slate-400 gap-2">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Extraindo texto...</span>
                      </div>
                    ) : (
                      <pre className="text-xs font-sans whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-200 select-text">
                        {pageExtractedText}
                      </pre>
                    )}
                  </div>
                </aside>
              )}

              {/* Optional Right OCR Drawer (Tesseract.js) */}
              {showOcrDrawer && (
                <aside className="w-72 sm:w-80 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col shrink-0">
                  <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        OCR para PDF escaneado
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Reconhecimento local (Português / Inglês)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowOcrDrawer(false)}
                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50 dark:bg-slate-900/50 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs">
                      <button
                        type="button"
                        disabled={ocrRunning}
                        onClick={() => setOcrScope('current')}
                        className={`flex-1 py-1 px-2 rounded-md border font-medium transition-colors ${
                          ocrScope === 'current'
                            ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Página atual ({activePageIdx + 1})
                      </button>
                      <button
                        type="button"
                        disabled={ocrRunning}
                        onClick={() => setOcrScope('all')}
                        className={`flex-1 py-1 px-2 rounded-md border font-medium transition-colors ${
                          ocrScope === 'all'
                            ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Todas ({pages.length})
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={ocrRunning}
                        onClick={() => void runPdfOcr()}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                      >
                        {ocrRunning ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ScanText className="w-3.5 h-3.5" />
                        )}
                        <span>{ocrRunning ? 'Processando...' : 'Executar OCR'}</span>
                      </button>
                      {ocrRunning && (
                        <button
                          type="button"
                          onClick={() => {
                            ocrCancelledRef.current = true;
                            setOcrStatusText('Cancelando...');
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                        >
                          Cancelar
                        </button>
                      )}
                    </div>

                    {(ocrRunning || ocrProgress > 0) && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span className="truncate">{ocrStatusText}</span>
                          <span>{ocrProgress}%</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-emerald-600 transition-all duration-200"
                            style={{ width: `${ocrProgress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {ocrText.trim() && (
                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(ocrText);
                            setCopiedOcr(true);
                            setTimeout(() => setCopiedOcr(false), 1800);
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                        >
                          {copiedOcr ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedOcr ? 'Copiado!' : 'Copiar'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveOcrTxt()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white"
                          title="Salvar texto reconhecido em arquivo .txt"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Salvar .TXT</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 overflow-y-auto p-3">
                    {ocrError ? (
                      <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                        {ocrError}
                      </div>
                    ) : ocrText ? (
                      <pre className="text-xs font-sans whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-200 select-text">
                        {ocrText}
                      </pre>
                    ) : (
                      <p className="text-xs text-slate-400 dark:text-slate-500 text-center py-10">
                        Escolha o escopo acima e clique em &ldquo;Executar OCR&rdquo; para extrair texto de páginas digitalizadas.
                      </p>
                    )}
                  </div>
                </aside>
              )}
            </div>
          </>
        )}

        {/* Floating Quick Action Bar on Selected PDF Text (Acrobat Highlight / Copy / Redact) */}
        {selectionPopover && readerMode === 'acrobat' && (
          <div
            style={{
              left: `${selectionPopover.x}px`,
              top: `${selectionPopover.y}px`,
            }}
            onMouseDown={(e) => e.preventDefault()}
            className="fixed z-50 flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 text-slate-100 border border-slate-700 shadow-2xl text-xs"
          >
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(selectionPopover.text);
                setCopiedSelection(true);
                setTimeout(() => {
                  setCopiedSelection(false);
                  setSelectionPopover(null);
                  window.getSelection()?.removeAllRanges();
                }, 900);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 text-slate-100"
              title="Copiar texto selecionado (Ctrl+C)"
            >
              {copiedSelection ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedSelection ? 'Copiado' : 'Copiar'}</span>
            </button>

            <div className="w-px h-4 bg-slate-700 mx-0.5" />

            <span className="text-[11px] text-slate-400 px-0.5">Destacar:</span>
            {HIGHLIGHT_SWATCHES.map((sw) => (
              <button
                key={sw.color}
                type="button"
                onClick={() =>
                  applyHighlightOrRedactToSelection('highlight', sw.color)
                }
                style={{ backgroundColor: sw.color }}
                className="w-4 h-4 rounded-full border border-white/40 hover:scale-115 transition-transform"
                title={`Destacar em ${sw.label}`}
              />
            ))}

            <div className="w-px h-4 bg-slate-700 mx-0.5" />

            <button
              type="button"
              onClick={() =>
                applyHighlightOrRedactToSelection('redact', '#0f172a')
              }
              className="px-2 py-1 rounded hover:bg-slate-800 text-slate-200"
              title="Tarjar texto selecionado"
            >
              Tarjar
            </button>

            {onSendSelectionToKeep && (
              <>
                <div className="w-px h-4 bg-slate-700 mx-0.5" />
                <button
                  type="button"
                  onClick={() => {
                    const snippet = selectionPopover.text.trim();
                    const pageNum = selectionPopover.pageIdx + 1;
                    if (snippet) {
                      onSendSelectionToKeep({ text: snippet, pageNumber: pageNum });
                    }
                    setSelectionPopover(null);
                    window.getSelection()?.removeAllRanges();
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 font-medium transition-colors"
                  title="Enviar trecho selecionado para as notas Keep ao lado"
                >
                  <StickyNote className="w-3.5 h-3.5" />
                  <span>Nota Keep</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setSelectionPopover(null)}
              className="p-1 text-slate-400 hover:text-white"
              aria-label="Fechar barra de seleção"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Stamp & Signature Pad Modal */}
        {showSignModal && (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/55 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Assinar ou carimbar página"
          >
            <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Assinar e carimbar página {activePageIdx + 1}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Assinaturas podem ser arrastadas, redimensionadas e salvas para uso futuro
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSignModal(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Posição na página:
                  </span>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                    {(
                      [
                        ['bottom-right', 'Inferior dir.'],
                        ['bottom-left', 'Inferior esq.'],
                        ['center', 'Centro'],
                      ] as const
                    ).map(([pos, label]) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => setSignPlacement(pos)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                          signPlacement === pos
                            ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quick stamps + Date stamp */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Carimbos rápidos (clique para inserir)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: 'APROVADO', color: '#059669' },
                      { label: 'CONFIDENCIAL', color: '#dc2626' },
                      { label: 'REVISADO', color: '#2563eb' },
                      { label: 'RASCUNHO', color: '#d97706' },
                      { label: 'PAGO', color: '#0f766e' },
                    ].map((st) => (
                      <button
                        key={st.label}
                        type="button"
                        onClick={() => applyQuickStamp(st.label, st.color)}
                        style={{ borderColor: st.color, color: st.color }}
                        className="px-2.5 py-1 text-xs font-semibold tracking-wide rounded-lg border-2 hover:opacity-80 transition-opacity"
                      >
                        {st.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={applyDateStamp}
                      className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      Data e hora atual
                    </button>
                  </div>
                </div>

                {/* Saved Signatures Library */}
                {savedSignatures.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Assinaturas salvas ({savedSignatures.length})
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {savedSignatures.map((sig) => (
                        <div
                          key={sig.id}
                          className="group relative rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 hover:border-blue-500 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              insertSignatureAnnotation(sig.dataUrl, sig.name)
                            }
                            className="w-full text-left"
                            title={`Inserir "${sig.name}" na página`}
                          >
                            <div className="h-12 flex items-center justify-center bg-white rounded border border-slate-100 overflow-hidden p-1">
                              <img
                                src={sig.dataUrl}
                                alt={sig.name}
                                className="max-h-full max-w-full object-contain"
                              />
                            </div>
                            <p className="mt-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                              {sig.name}
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSavedSignature(sig.id)}
                            className="absolute top-1 right-1 p-1 rounded bg-white/90 dark:bg-slate-800/90 text-slate-400 hover:text-red-600 opacity-0 group-hover:opacity-100 transition-opacity"
                            title="Remover assinatura salva"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Drawn Signature Pad + Import PNG */}
                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Desenhar ou importar assinatura PNG
                    </span>
                    <div className="flex items-center gap-2">
                      {['#0f172a', '#1d4ed8', '#b91c1c'].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setSignColor(hex)}
                          style={{ backgroundColor: hex }}
                          className={`w-4 h-4 rounded-full border-2 ${
                            signColor === hex
                              ? 'border-blue-500 scale-115'
                              : 'border-white dark:border-slate-700'
                          }`}
                          aria-label={`Cor da tinta ${hex}`}
                        />
                      ))}
                      <input
                        ref={signFileInputRef}
                        type="file"
                        accept="image/png,image/webp,image/jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) void handleUploadSignaturePng(file);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => signFileInputRef.current?.click()}
                        className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Importar PNG
                      </button>
                      <button
                        type="button"
                        onClick={() => setSignStrokes([])}
                        className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline"
                      >
                        Limpar
                      </button>
                    </div>
                  </div>
                  <canvas
                    ref={signCanvasRef}
                    width={460}
                    height={140}
                    onPointerDown={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const x = ((e.clientX - rect.left) / rect.width) * e.currentTarget.width;
                      const y = ((e.clientY - rect.top) / rect.height) * e.currentTarget.height;
                      signDrawingRef.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setSignStrokes((prev) => [...prev, [{ x, y }]]);
                    }}
                    onPointerMove={(e) => {
                      if (!signDrawingRef.current) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const x = ((e.clientX - rect.left) / rect.width) * e.currentTarget.width;
                      const y = ((e.clientY - rect.top) / rect.height) * e.currentTarget.height;
                      setSignStrokes((prev) => {
                        if (prev.length === 0) return prev;
                        const last = prev[prev.length - 1];
                        return [...prev.slice(0, -1), [...last, { x, y }]];
                      });
                    }}
                    onPointerUp={() => {
                      signDrawingRef.current = false;
                    }}
                    className="w-full h-32 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 cursor-crosshair touch-none"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={saveSigToLibrary}
                        onChange={(e) => setSaveSigToLibrary(e.target.checked)}
                        className="rounded accent-blue-600"
                      />
                      <span>Salvar assinatura reutilizável</span>
                    </label>
                    {saveSigToLibrary && (
                      <input
                        type="text"
                        value={sigNameDraft}
                        onChange={(e) => setSigNameDraft(e.target.value)}
                        placeholder="Nome da assinatura"
                        className="h-7 px-2 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 w-44"
                      />
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowSignModal(false)}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={signStrokes.length === 0}
                    onClick={() => void applyDrawnSignature()}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white"
                  >
                    Inserir assinatura na página
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);
