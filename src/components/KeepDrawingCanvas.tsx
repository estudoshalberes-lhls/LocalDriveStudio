import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Grid3X3,
  Hand,
  Highlighter,
  Maximize2,
  Minimize2,
  MoreVertical,
  Pen,
  PenTool,
  Plus,
  Redo2,
  RotateCcw,
  Scan,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  KeepDrawingPage,
  KeepDrawingPaperPattern,
  KeepDrawingStroke,
  KeepDrawingToolKind,
} from '../types/files';
import {
  createStabilizerState,
  exportKeepDrawingPagePng,
  filterInkPoint,
  getStrokesBounds,
  isPointNearStroke,
  polishStrokePoints,
  renderInkStroke,
  renderKeepDrawingPage,
  renderKeepDrawingThumbnail,
  splitStrokeByEraser,
  strokeIntersectsRect,
  type InkStabilizerLevel,
  type StabilizerState,
} from '../utils/inkEngine';
import { downloadBlobAsFile } from '../services/fileSystem';

export const DEFAULT_DRAWING_WIDTH = 2200;
export const DEFAULT_DRAWING_HEIGHT = 2800;

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
const MAX_CANVAS_BACKING_DIM = 8192;

export function createBlankDrawingPage(
  paper: KeepDrawingPaperPattern = 'ruled',
  width = DEFAULT_DRAWING_WIDTH,
  height = DEFAULT_DRAWING_HEIGHT
): KeepDrawingPage {
  return {
    id: `draw-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    paper,
    width,
    height,
    strokes: [],
  };
}

type ActiveTool =
  | 'pan'
  | 'select'
  | 'eraser'
  | 'pen'
  | 'marker'
  | 'highlighter';
type EraserMode = 'partial' | 'stroke';
type OpenMenu =
  | null
  | 'eraser'
  | 'pen'
  | 'marker'
  | 'highlighter'
  | 'grid'
  | 'more';

const PEN_COLORS = [
  '#111827', // Ink Black
  '#1a73e8', // Google Blue (matches "Hífen ->" in Keep)
  '#0f4c81', // Deep Navy
  '#dc2626', // Crimson Red
  '#059669', // Emerald Green
  '#7c3aed', // Royal Violet
  '#d97706', // Warm Amber
  '#db2777', // Magenta
  '#0284c7', // Sky Blue
  '#374151', // Graphite Gray
  '#78350f', // Sepia Brown
  '#0d9488', // Teal
  '#ea580c', // Orange
  '#4f46e5', // Indigo
  '#65a30d', // Olive Green
  '#6b7280', // Medium Gray
];

const HIGHLIGHTER_COLORS = [
  '#fde047', // Classic Yellow
  '#86efac', // Mint Green
  '#7dd3fc', // Sky Cyan
  '#f9a8d4', // Soft Pink
  '#fdba74', // Peach Orange
  '#c4b5fd', // Lavender
  '#fca5a5', // Coral Red
  '#d1d5db', // Light Gray
];

const PEN_SIZES = [1.8, 2.6, 3.6, 5.0, 6.8, 9.0];
const MARKER_SIZES = [4.0, 6.5, 9.5, 13.0, 17.0, 22.0];
const HIGHLIGHTER_SIZES = [14, 20, 26, 34];
const ERASER_SIZES = [10, 18, 28, 42];

const PAPER_OPTIONS: {
  id: KeepDrawingPaperPattern;
  label: string;
  desc: string;
}[] = [
  { id: 'ruled', label: 'Pautado', desc: 'Linhas horizontais de caderno' },
  { id: 'grid', label: 'Quadriculado', desc: 'Grade para gráficos e cálculos' },
  { id: 'dots', label: 'Pontilhado', desc: 'Pontos sutis para mapas mentais' },
  { id: 'none', label: 'Em branco', desc: 'Folha lisa sem marcações' },
];

const STABILIZER_OPTIONS: {
  id: InkStabilizerLevel;
  label: string;
  desc: string;
}[] = [
  { id: 'low', label: 'Natural', desc: 'Resposta imediata com leve suavização' },
  { id: 'medium', label: 'Fluido', desc: 'Corrige tremores mantendo a caligrafia' },
  { id: 'high', label: 'Caligrafia', desc: 'Traço ultra-contínuo sem tremidos' },
];

const PAPER_SIZE_PRESETS: {
  id: string;
  label: string;
  desc: string;
  width: number;
  height: number;
}[] = [
  {
    id: 'standard',
    label: 'Padrão Amplo',
    desc: '2200 × 2800 px (~82 linhas)',
    width: 2200,
    height: 2800,
  },
  {
    id: 'tall',
    label: 'Caderno Longo',
    desc: '2200 × 4200 px (~123 linhas)',
    width: 2200,
    height: 4200,
  },
  {
    id: 'wide',
    label: 'Lousa Larga',
    desc: '3200 × 2600 px (mapas e diagramas)',
    width: 3200,
    height: 2600,
  },
];

interface KeepDrawingCanvasProps {
  pages: KeepDrawingPage[];
  noteTitle?: string;
  initialPageIndex?: number;
  startFullscreen?: boolean;
  onChangePages: (nextPages: KeepDrawingPage[]) => void;
  onClose: (finalPages: KeepDrawingPage[]) => void;
}

export const KeepDrawingCanvas = memo(function KeepDrawingCanvas({
  pages: initialPages,
  noteTitle,
  initialPageIndex = 0,
  startFullscreen = false,
  onChangePages,
  onClose,
}: KeepDrawingCanvasProps) {
  const [pages, setPages] = useState<KeepDrawingPage[]>(() =>
    initialPages.length > 0 ? initialPages : [createBlankDrawingPage('ruled')]
  );
  const [pageIdx, setPageIdx] = useState(() =>
    Math.max(0, Math.min(initialPageIndex, Math.max(0, initialPages.length - 1)))
  );
  const [isFullscreen, setIsFullscreen] = useState(startFullscreen);

  // Tool states
  const [activeTool, setActiveTool] = useState<ActiveTool>('pen');
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [penColor, setPenColor] = useState('#111827');
  const [penSize, setPenSize] = useState(2.6);
  const [markerColor, setMarkerColor] = useState('#1a73e8');
  const [markerSize, setMarkerSize] = useState(6.5);
  const [highlighterColor, setHighlighterColor] = useState('#fde047');
  const [highlighterSize, setHighlighterSize] = useState(22);
  const [eraserMode, setEraserMode] = useState<EraserMode>('partial');
  const [eraserSize, setEraserSize] = useState(18);
  const [stabilizer, setStabilizer] = useState<InkStabilizerLevel>('medium');
  const [palmRejection, setPalmRejection] = useState(false);
  const [penDetected, setPenDetected] = useState(false);
  const [zoom, setZoom] = useState(1);

  // Undo / Redo per page (stores snapshots of stroke arrays)
  const historyRef = useRef<
    Map<string, { undo: KeepDrawingStroke[][]; redo: KeepDrawingStroke[][] }>
  >(new Map());
  const [historyVersion, setHistoryVersion] = useState(0);

  // Selection state (lasso/box selection to move, recolor or delete strokes)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const selectionRectRef = useRef<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const draggingSelectionRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    initialStrokes: KeepDrawingStroke[];
  } | null>(null);

  // Panning via Hand tool, Spacebar, middle click, or finger touch when Palm Rejection is active
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const panningRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const pendingScrollAnchorRef = useRef<{
    canvasX: number;
    canvasY: number;
    viewportOffsetX: number;
    viewportOffsetY: number;
  } | null>(null);

  // DOM refs for ultra-fast, zero-React-render-overhead drawing & cursor
  const scrollWrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  // Mutable live stroke refs (zero React re-renders during active writing!)
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const isTempHardwareEraserRef = useRef(false);
  const activeStrokeRef = useRef<KeepDrawingStroke | null>(null);
  const stabilizerStateRef = useRef<StabilizerState>(createStabilizerState());
  const eraserHistoryPushedRef = useRef(false);
  const rafLiveIdRef = useRef<number | null>(null);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  const currentPage = pages[pageIdx] ?? pages[0];
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const pageIdxRef = useRef(pageIdx);
  pageIdxRef.current = pageIdx;

  // Helper to get/init per-page undo/redo stacks
  const getPageHistory = useCallback((pageId: string) => {
    let entry = historyRef.current.get(pageId);
    if (!entry) {
      entry = { undo: [], redo: [] };
      historyRef.current.set(pageId, entry);
    }
    return entry;
  }, []);

  const canUndo = useMemo(() => {
    void historyVersion;
    return currentPage ? getPageHistory(currentPage.id).undo.length > 0 : false;
  }, [currentPage, getPageHistory, historyVersion]);

  const canRedo = useMemo(() => {
    void historyVersion;
    return currentPage ? getPageHistory(currentPage.id).redo.length > 0 : false;
  }, [currentPage, getPageHistory, historyVersion]);

  const commitPages = useCallback(
    (updater: (prev: KeepDrawingPage[]) => KeepDrawingPage[]) => {
      setPages((prev) => {
        const next = updater(prev);
        pagesRef.current = next;
        onChangePages(next);
        return next;
      });
    },
    [onChangePages]
  );

  const pushUndoSnapshot = useCallback(
    (pageId: string, strokesSnapshot: KeepDrawingStroke[]) => {
      const h = getPageHistory(pageId);
      h.undo.push(strokesSnapshot.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) })));
      if (h.undo.length > 60) h.undo.shift();
      h.redo = [];
      setHistoryVersion((v) => v + 1);
    },
    [getPageHistory]
  );

  // Apply zoom while keeping a specific viewport/cursor point anchored on the same paper spot
  const applyZoom = useCallback(
    (
      targetZoomOrUpdater: number | ((prevZoom: number) => number),
      anchorClientX?: number,
      anchorClientY?: number
    ) => {
      const wrap = scrollWrapRef.current;
      const stage = stageRef.current;
      setZoom((prevZoom) => {
        const rawNext =
          typeof targetZoomOrUpdater === 'function'
            ? targetZoomOrUpdater(prevZoom)
            : targetZoomOrUpdater;
        const clamped = Number(
          Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, rawNext)).toFixed(2)
        );
        if (clamped === prevZoom) return prevZoom;

        if (wrap && stage) {
          const wrapRect = wrap.getBoundingClientRect();
          const stageRect = stage.getBoundingClientRect();
          const clientX =
            typeof anchorClientX === 'number'
              ? anchorClientX
              : wrapRect.left + wrap.clientWidth * 0.5;
          const clientY =
            typeof anchorClientY === 'number'
              ? anchorClientY
              : wrapRect.top + wrap.clientHeight * 0.5;

          pendingScrollAnchorRef.current = {
            canvasX: (clientX - stageRect.left) / prevZoom,
            canvasY: (clientY - stageRect.top) / prevZoom,
            viewportOffsetX: clientX - wrapRect.left,
            viewportOffsetY: clientY - wrapRect.top,
          };
        }
        return clamped;
      });
    },
    []
  );

  const handleFitZoom = useCallback(() => {
    const wrap = scrollWrapRef.current;
    const page = currentPageRef.current;
    if (!wrap || !page) return;
    const availW = Math.max(260, wrap.clientWidth - 36);
    const idealZoom = Math.min(1, Math.max(MIN_ZOOM, availW / page.width));
    pendingScrollAnchorRef.current = null;
    setZoom(Number(idealZoom.toFixed(2)));
    wrap.scrollTo({ left: 0, top: 0 });
  }, []);

  // Auto-fit zoom cleanly to container width on mount / fullscreen toggle
  useEffect(() => {
    const wrap = scrollWrapRef.current;
    if (!wrap || !currentPage) return;
    const availW = Math.max(260, wrap.clientWidth - 36);
    const idealZoom = Math.min(1, Math.max(MIN_ZOOM, availW / currentPage.width));
    setZoom(Number(idealZoom.toFixed(2)));
    // Only run on mount or fullscreen switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFullscreen]);

  // Restore scroll position after zoom so the corner/point under cursor stays put
  useLayoutEffect(() => {
    const anchor = pendingScrollAnchorRef.current;
    const wrap = scrollWrapRef.current;
    const stage = stageRef.current;
    if (!anchor || !wrap || !stage) return;
    pendingScrollAnchorRef.current = null;

    const wrapRect = wrap.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const stageLeftInContent = stageRect.left - wrapRect.left + wrap.scrollLeft;
    const stageTopInContent = stageRect.top - wrapRect.top + wrap.scrollTop;

    wrap.scrollLeft = Math.max(
      0,
      stageLeftInContent + anchor.canvasX * zoom - anchor.viewportOffsetX
    );
    wrap.scrollTop = Math.max(
      0,
      stageTopInContent + anchor.canvasY * zoom - anchor.viewportOffsetY
    );
  }, [zoom]);

  // Close open toolbar dropdowns on outside click
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [openMenu]);

  const computeCanvasBackingDims = useCallback(
    (page: KeepDrawingPage) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const displayW = Math.round(page.width * zoom);
      const displayH = Math.round(page.height * zoom);
      const scaleFit = Math.min(
        1,
        MAX_CANVAS_BACKING_DIM / Math.max(1, displayW * dpr),
        MAX_CANVAS_BACKING_DIM / Math.max(1, displayH * dpr)
      );
      const backingScale = dpr * scaleFit;
      const pixelW = Math.max(1, Math.round(displayW * backingScale));
      const pixelH = Math.max(1, Math.round(displayH * backingScale));
      return {
        pixelW,
        pixelH,
        scaleX: pixelW / Math.max(1, page.width),
        scaleY: pixelH / Math.max(1, page.height),
      };
    },
    [zoom]
  );

  // Redraw static base canvas (paper + all committed strokes + selection box)
  const redrawBaseCanvas = useCallback(() => {
    const canvas = baseCanvasRef.current;
    const page = currentPageRef.current;
    if (!canvas || !page) return;

    const { pixelW, pixelH, scaleX, scaleY } = computeCanvasBackingDims(page);

    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    renderKeepDrawingPage(ctx, page, selectedIds);

    // Render bounding box around selected strokes
    if (selectedIds.size > 0) {
      const selectedStrokes = page.strokes.filter((s) => selectedIds.has(s.id));
      const bounds = getStrokesBounds(selectedStrokes);
      if (bounds) {
        ctx.save();
        ctx.strokeStyle = '#2563eb';
        ctx.fillStyle = 'rgba(37, 99, 235, 0.06)';
        ctx.lineWidth = 1.5 / zoom;
        ctx.setLineDash([6 / zoom, 4 / zoom]);
        const pad = 8;
        ctx.fillRect(
          bounds.minX - pad,
          bounds.minY - pad,
          bounds.maxX - bounds.minX + pad * 2,
          bounds.maxY - bounds.minY + pad * 2
        );
        ctx.strokeRect(
          bounds.minX - pad,
          bounds.minY - pad,
          bounds.maxX - bounds.minX + pad * 2,
          bounds.maxY - bounds.minY + pad * 2
        );
        ctx.restore();
      }
    }
  }, [zoom, selectedIds, computeCanvasBackingDims]);

  // Sync live overlay canvas dimensions
  const syncLiveCanvasSize = useCallback(() => {
    const canvas = liveCanvasRef.current;
    const page = currentPageRef.current;
    if (!canvas || !page) return;
    const { pixelW, pixelH } = computeCanvasBackingDims(page);
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
  }, [computeCanvasBackingDims]);

  const redrawLiveCanvas = useCallback(() => {
    rafLiveIdRef.current = null;
    const canvas = liveCanvasRef.current;
    const page = currentPageRef.current;
    if (!canvas || !page) return;

    const { scaleX, scaleY } = computeCanvasBackingDims(page);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    if (activeStrokeRef.current) {
      renderInkStroke(ctx, activeStrokeRef.current);
    }

    if (selectionRectRef.current) {
      const r = selectionRectRef.current;
      ctx.save();
      ctx.strokeStyle = '#1a73e8';
      ctx.fillStyle = 'rgba(26, 115, 232, 0.08)';
      ctx.lineWidth = 1.5 / zoom;
      ctx.setLineDash([5 / zoom, 4 / zoom]);
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.restore();
    }
  }, [zoom, computeCanvasBackingDims]);

  const scheduleLiveRedraw = useCallback(() => {
    if (rafLiveIdRef.current === null) {
      rafLiveIdRef.current = window.requestAnimationFrame(redrawLiveCanvas);
    }
  }, [redrawLiveCanvas]);

  useEffect(() => {
    redrawBaseCanvas();
    syncLiveCanvasSize();
  }, [pages, pageIdx, zoom, selectedIds, redrawBaseCanvas, syncLiveCanvasSize]);

  useEffect(() => {
    return () => {
      if (rafLiveIdRef.current !== null) {
        window.cancelAnimationFrame(rafLiveIdRef.current);
      }
    };
  }, []);

  // Undo & Redo handlers
  const handleUndo = useCallback(() => {
    const page = currentPageRef.current;
    if (!page) return;
    const h = getPageHistory(page.id);
    if (h.undo.length === 0) return;
    const previousStrokes = h.undo.pop()!;
    h.redo.push(page.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) })));
    setHistoryVersion((v) => v + 1);
    setSelectedIds(new Set());
    commitPages((prev) =>
      prev.map((p, idx) =>
        idx === pageIdxRef.current ? { ...p, strokes: previousStrokes } : p
      )
    );
  }, [commitPages, getPageHistory]);

  const handleRedo = useCallback(() => {
    const page = currentPageRef.current;
    if (!page) return;
    const h = getPageHistory(page.id);
    if (h.redo.length === 0) return;
    const nextStrokes = h.redo.pop()!;
    h.undo.push(page.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) })));
    setHistoryVersion((v) => v + 1);
    setSelectedIds(new Set());
    commitPages((prev) =>
      prev.map((p, idx) =>
        idx === pageIdxRef.current ? { ...p, strokes: nextStrokes } : p
      )
    );
  }, [commitPages, getPageHistory]);

  const handleDeleteSelectedStrokes = useCallback(() => {
    const page = currentPageRef.current;
    if (!page || selectedIds.size === 0) return;
    pushUndoSnapshot(page.id, page.strokes);
    commitPages((prev) =>
      prev.map((p, idx) =>
        idx === pageIdxRef.current
          ? { ...p, strokes: p.strokes.filter((s) => !selectedIds.has(s.id)) }
          : p
      )
    );
    setSelectedIds(new Set());
  }, [commitPages, pushUndoSnapshot, selectedIds]);

  const handleRecolorSelectedStrokes = useCallback(
    (nextColor: string) => {
      const page = currentPageRef.current;
      if (!page || selectedIds.size === 0) return;
      pushUndoSnapshot(page.id, page.strokes);
      commitPages((prev) =>
        prev.map((p, idx) =>
          idx === pageIdxRef.current
            ? {
                ...p,
                strokes: p.strokes.map((s) =>
                  selectedIds.has(s.id) ? { ...s, color: nextColor } : s
                ),
              }
            : p
        )
      );
    },
    [commitPages, pushUndoSnapshot, selectedIds]
  );

  // Keyboard shortcuts (Ctrl+Z, Ctrl+Y, Delete selected, Space/H pan, V select, P pen, E eraser, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const lowerKey = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && lowerKey === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && lowerKey === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.size > 0) {
          e.preventDefault();
          handleDeleteSelectedStrokes();
        }
      } else if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpacePressed(true);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && lowerKey === 'h') {
        setActiveTool('pan');
        setOpenMenu(null);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && lowerKey === 'v') {
        setActiveTool('select');
        setOpenMenu(null);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && lowerKey === 'p') {
        setActiveTool('pen');
        setOpenMenu(null);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && lowerKey === 'e') {
        setActiveTool('eraser');
        setOpenMenu(null);
      } else if (e.key === 'Escape') {
        if (openMenu) {
          setOpenMenu(null);
        } else if (selectedIds.size > 0) {
          setSelectedIds(new Set());
        } else if (isFullscreen) {
          setIsFullscreen(false);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    handleUndo,
    handleRedo,
    handleDeleteSelectedStrokes,
    selectedIds,
    openMenu,
    isFullscreen,
  ]);

  // Convert client coordinates -> logical canvas coordinates
  const clientToCanvas = useCallback(
    (clientX: number, clientY: number) => {
      const stage = stageRef.current;
      if (!stage) return { x: 0, y: 0 };
      const rect = stage.getBoundingClientRect();
      return {
        x: (clientX - rect.left) / zoom,
        y: (clientY - rect.top) / zoom,
      };
    },
    [zoom]
  );

  // Zero-lag precision custom cursor updater (mutates DOM directly, never triggers React renders!)
  const updateCustomCursor = useCallback(
    (clientX: number, clientY: number, visible: boolean) => {
      const el = cursorRef.current;
      const stage = stageRef.current;
      if (!el || !stage) return;
      if (
        !visible ||
        activeTool === 'select' ||
        activeTool === 'pan' ||
        spacePressed ||
        isPanning
      ) {
        el.style.opacity = '0';
        return;
      }
      const rect = stage.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      if (
        localX < 0 ||
        localY < 0 ||
        localX > rect.width ||
        localY > rect.height
      ) {
        el.style.opacity = '0';
        return;
      }
      el.style.opacity = '1';
      el.style.transform = `translate3d(${localX}px, ${localY}px, 0)`;
    },
    [activeTool, spacePressed, isPanning]
  );

  // Apply eraser at logical (x, y)
  const applyEraserAt = useCallback(
    (x: number, y: number) => {
      const page = currentPageRef.current;
      if (!page || page.strokes.length === 0) return;

      const radius = eraserSize * 0.5;
      let changed = false;
      const nextStrokes: KeepDrawingStroke[] = [];

      for (const st of page.strokes) {
        if (eraserMode === 'stroke') {
          if (isPointNearStroke(st, x, y, radius)) {
            changed = true;
          } else {
            nextStrokes.push(st);
          }
        } else {
          const splitResult = splitStrokeByEraser(st, x, y, radius);
          if (splitResult !== null) {
            changed = true;
            for (const piece of splitResult) {
              nextStrokes.push(piece);
            }
          } else {
            nextStrokes.push(st);
          }
        }
      }

      if (changed) {
        if (!eraserHistoryPushedRef.current) {
          pushUndoSnapshot(page.id, page.strokes);
          eraserHistoryPushedRef.current = true;
        }
        commitPages((prev) =>
          prev.map((p, idx) =>
            idx === pageIdxRef.current ? { ...p, strokes: nextStrokes } : p
          )
        );
      }
    },
    [commitPages, eraserMode, eraserSize, pushUndoSnapshot]
  );

  // Pointer Event Handlers (Full Drawing Tablet / Stylus Support + getCoalescedEvents!)
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      // Detect real stylus/drawing tablet
      if (e.pointerType === 'pen') {
        setPenDetected(true);
      }

      // Smooth canvas panning when:
      // 1) Hand/Pan tool is selected
      // 2) Spacebar is held or Middle mouse button is pressed
      // 3) Palm Rejection is active and user drags with finger touch (so stylus writes & finger pans!)
      const shouldPan =
        activeTool === 'pan' ||
        e.button === 1 ||
        spacePressed ||
        (palmRejection && e.pointerType === 'touch');

      if (shouldPan) {
        e.preventDefault();
        setOpenMenu(null);
        const wrap = scrollWrapRef.current;
        if (wrap) {
          panningRef.current = {
            pointerId: e.pointerId,
            startClientX: e.clientX,
            startClientY: e.clientY,
            scrollLeft: wrap.scrollLeft,
            scrollTop: wrap.scrollTop,
          };
          setIsPanning(true);
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        return;
      }

      if (e.button !== 0 && e.button !== 5) return;

      e.preventDefault();
      setOpenMenu(null);
      e.currentTarget.setPointerCapture(e.pointerId);
      activePointerIdRef.current = e.pointerId;

      const pt = clientToCanvas(e.clientX, e.clientY);
      updateCustomCursor(e.clientX, e.clientY, true);

      // Hardware stylus eraser button (Wacom / XP-Pen / Surface Pen back end or barrel eraser)
      const isHardwareEraser =
        e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);
      isTempHardwareEraserRef.current = isHardwareEraser;

      const effectiveTool: ActiveTool = isHardwareEraser ? 'eraser' : activeTool;

      if (effectiveTool === 'select') {
        const page = currentPageRef.current;
        if (!page) return;

        // Check if clicking inside current selection bounds -> drag selected strokes
        if (selectedIds.size > 0) {
          const selectedStrokes = page.strokes.filter((s) =>
            selectedIds.has(s.id)
          );
          const bounds = getStrokesBounds(selectedStrokes);
          if (
            bounds &&
            pt.x >= bounds.minX - 10 &&
            pt.x <= bounds.maxX + 10 &&
            pt.y >= bounds.minY - 10 &&
            pt.y <= bounds.maxY + 10
          ) {
            draggingSelectionRef.current = {
              startX: pt.x,
              startY: pt.y,
              lastX: pt.x,
              lastY: pt.y,
              initialStrokes: page.strokes.map((s) => ({
                ...s,
                points: s.points.map((p) => ({ ...p })),
              })),
            };
            isDrawingRef.current = true;
            return;
          }
        }

        // Otherwise start marquee selection box
        setSelectedIds(new Set());
        selectionRectRef.current = { x: pt.x, y: pt.y, w: 0, h: 0 };
        isDrawingRef.current = true;
        scheduleLiveRedraw();
        return;
      }

      if (effectiveTool === 'eraser') {
        isDrawingRef.current = true;
        eraserHistoryPushedRef.current = false;
        applyEraserAt(pt.x, pt.y);
        return;
      }

      // Drawing tool: pen | marker | highlighter
      const toolKind: KeepDrawingToolKind = effectiveTool;
      const strokeColor =
        toolKind === 'pen'
          ? penColor
          : toolKind === 'marker'
            ? markerColor
            : highlighterColor;
      const strokeSize =
        toolKind === 'pen'
          ? penSize
          : toolKind === 'marker'
            ? markerSize
            : highlighterSize;
      const strokeOpacity = toolKind === 'highlighter' ? 0.38 : 1;

      const pressure =
        e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.55;

      stabilizerStateRef.current = createStabilizerState();
      const firstPt = filterInkPoint(
        stabilizerStateRef.current,
        pt.x,
        pt.y,
        pressure,
        e.timeStamp,
        stabilizer
      );

      activeStrokeRef.current = {
        id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tool: toolKind,
        color: strokeColor,
        size: strokeSize,
        opacity: strokeOpacity,
        points: firstPt ? [firstPt] : [{ x: pt.x, y: pt.y, p: pressure }],
      };
      isDrawingRef.current = true;
      scheduleLiveRedraw();
    },
    [
      palmRejection,
      spacePressed,
      clientToCanvas,
      updateCustomCursor,
      activeTool,
      selectedIds,
      scheduleLiveRedraw,
      applyEraserAt,
      penColor,
      markerColor,
      highlighterColor,
      penSize,
      markerSize,
      highlighterSize,
      stabilizer,
    ]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      updateCustomCursor(e.clientX, e.clientY, true);

      if (panningRef.current && panningRef.current.pointerId === e.pointerId) {
        const wrap = scrollWrapRef.current;
        if (wrap) {
          const dx = e.clientX - panningRef.current.startClientX;
          const dy = e.clientY - panningRef.current.startClientY;
          wrap.scrollLeft = panningRef.current.scrollLeft - dx;
          wrap.scrollTop = panningRef.current.scrollTop - dy;
        }
        return;
      }

      if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
        return;
      }
      if (palmRejection && e.pointerType === 'touch') return;

      const effectiveTool: ActiveTool = isTempHardwareEraserRef.current
        ? 'eraser'
        : activeTool;

      if (effectiveTool === 'select') {
        const pt = clientToCanvas(e.clientX, e.clientY);
        if (draggingSelectionRef.current) {
          const dx = pt.x - draggingSelectionRef.current.lastX;
          const dy = pt.y - draggingSelectionRef.current.lastY;
          draggingSelectionRef.current.lastX = pt.x;
          draggingSelectionRef.current.lastY = pt.y;
          if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
            setPages((prev) => {
              const next = prev.map((p, idx) =>
                idx === pageIdxRef.current
                  ? {
                      ...p,
                      strokes: p.strokes.map((s) =>
                        selectedIds.has(s.id)
                          ? {
                              ...s,
                              points: s.points.map((sp) => ({
                                ...sp,
                                x: sp.x + dx,
                                y: sp.y + dy,
                              })),
                            }
                          : s
                      ),
                    }
                  : p
              );
              pagesRef.current = next;
              return next;
            });
          }
          return;
        }

        if (selectionRectRef.current) {
          selectionRectRef.current = {
            ...selectionRectRef.current,
            w: pt.x - selectionRectRef.current.x,
            h: pt.y - selectionRectRef.current.y,
          };
          scheduleLiveRedraw();
        }
        return;
      }

      // Read ALL coalesced high-frequency events from the drawing tablet (Wacom / XP-Pen / Huion / Apple Pencil)
      const nativeEvent = e.nativeEvent as PointerEvent;
      const samples: PointerEvent[] =
        typeof nativeEvent.getCoalescedEvents === 'function'
          ? nativeEvent.getCoalescedEvents()
          : [];
      const eventsToProcess = samples.length > 0 ? samples : [nativeEvent];

      if (effectiveTool === 'eraser') {
        for (const ev of eventsToProcess) {
          const pt = clientToCanvas(ev.clientX, ev.clientY);
          applyEraserAt(pt.x, pt.y);
        }
        return;
      }

      const stroke = activeStrokeRef.current;
      if (!stroke) return;

      let addedAny = false;
      for (const ev of eventsToProcess) {
        const pt = clientToCanvas(ev.clientX, ev.clientY);
        // Shift key constrains highlighter/pen to a crisp straight horizontal/diagonal line
        let targetX = pt.x;
        let targetY = pt.y;
        if (ev.shiftKey && stroke.points.length > 0) {
          const origin = stroke.points[0];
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
          stroke.points.push(filtered);
          addedAny = true;
        }
      }

      if (addedAny) {
        scheduleLiveRedraw();
      }
    },
    [
      updateCustomCursor,
      palmRejection,
      activeTool,
      clientToCanvas,
      selectedIds,
      scheduleLiveRedraw,
      applyEraserAt,
      stabilizer,
    ]
  );

  const finishActiveInteraction = useCallback(
    (e?: React.PointerEvent<HTMLCanvasElement>) => {
      if (panningRef.current) {
        panningRef.current = null;
        setIsPanning(false);
        return;
      }
      if (!isDrawingRef.current) return;

      isDrawingRef.current = false;
      activePointerIdRef.current = null;
      const wasHardwareEraser = isTempHardwareEraserRef.current;
      isTempHardwareEraserRef.current = false;
      const effectiveTool: ActiveTool = wasHardwareEraser ? 'eraser' : activeTool;
      if (effectiveTool === 'pan') return;

      if (effectiveTool === 'select') {
        if (draggingSelectionRef.current) {
          const { startX, startY, lastX, lastY, initialStrokes } =
            draggingSelectionRef.current;
          draggingSelectionRef.current = null;
          if (Math.hypot(lastX - startX, lastY - startY) > 1) {
            const page = currentPageRef.current;
            if (page) {
              pushUndoSnapshot(page.id, initialStrokes);
              onChangePages(pagesRef.current);
            }
          }
        } else if (selectionRectRef.current) {
          const rect = selectionRectRef.current;
          selectionRectRef.current = null;
          const page = currentPageRef.current;
          if (page) {
            const hits = new Set<string>();
            if (Math.abs(rect.w) < 4 && Math.abs(rect.h) < 4) {
              // Tap-to-select a single stroke
              for (let i = page.strokes.length - 1; i >= 0; i--) {
                if (isPointNearStroke(page.strokes[i], rect.x, rect.y, 8)) {
                  hits.add(page.strokes[i].id);
                  break;
                }
              }
            } else {
              for (const st of page.strokes) {
                if (strokeIntersectsRect(st, rect)) {
                  hits.add(st.id);
                }
              }
            }
            setSelectedIds(hits);
          }
          scheduleLiveRedraw();
        }
        return;
      }

      if (effectiveTool === 'eraser') {
        eraserHistoryPushedRef.current = false;
        return;
      }

      const rawStroke = activeStrokeRef.current;
      activeStrokeRef.current = null;

      if (rawStroke && rawStroke.points.length > 0) {
        // Add final exact landing point if user ended slightly ahead of stabilizer tail
        if (e) {
          const endPt = clientToCanvas(e.clientX, e.clientY);
          const last = rawStroke.points[rawStroke.points.length - 1];
          if (Math.hypot(endPt.x - last.x, endPt.y - last.y) > 0.8) {
            rawStroke.points.push({
              x: endPt.x,
              y: endPt.y,
              p: Math.max(0.2, last.p * 0.85),
            });
          }
        }

        // Apply gentle post-stroke curve polishing (straightens micro-jitter & crookedness while preserving cursive loops)
        const polishedStroke: KeepDrawingStroke = {
          ...rawStroke,
          points: polishStrokePoints(rawStroke.points, stabilizer),
        };

        const page = currentPageRef.current;
        if (page) {
          pushUndoSnapshot(page.id, page.strokes);
          commitPages((prev) =>
            prev.map((p, idx) =>
              idx === pageIdxRef.current
                ? { ...p, strokes: [...p.strokes, polishedStroke] }
                : p
            )
          );
        }
      }

      // Clear live overlay canvas
      scheduleLiveRedraw();
    },
    [
      activeTool,
      clientToCanvas,
      commitPages,
      onChangePages,
      pushUndoSnapshot,
      scheduleLiveRedraw,
      stabilizer,
    ]
  );

  // Page Management (Exact Google Keep bottom pill: Trash | < | Desenho 1/2 | > | +)
  const handleAddPage = useCallback(() => {
    const currentPaper = currentPageRef.current?.paper ?? 'ruled';
    const nextPage = createBlankDrawingPage(currentPaper);
    setSelectedIds(new Set());
    commitPages((prev) => [...prev, nextPage]);
    setPageIdx(pagesRef.current.length - 1);
  }, [commitPages]);

  const handleDeleteCurrentPage = useCallback(() => {
    setSelectedIds(new Set());
    if (pagesRef.current.length <= 1) {
      // If only 1 page, clear its strokes cleanly
      const page = currentPageRef.current;
      if (page && page.strokes.length > 0) {
        pushUndoSnapshot(page.id, page.strokes);
        commitPages((prev) =>
          prev.map((p, idx) => (idx === 0 ? { ...p, strokes: [] } : p))
        );
      }
      return;
    }
    const targetIdx = pageIdxRef.current;
    commitPages((prev) => prev.filter((_, idx) => idx !== targetIdx));
    setPageIdx(Math.max(0, targetIdx - 1));
  }, [commitPages, pushUndoSnapshot]);

  const handleClearCurrentPage = useCallback(() => {
    const page = currentPageRef.current;
    if (!page || page.strokes.length === 0) return;
    pushUndoSnapshot(page.id, page.strokes);
    setSelectedIds(new Set());
    setOpenMenu(null);
    commitPages((prev) =>
      prev.map((p, idx) =>
        idx === pageIdxRef.current ? { ...p, strokes: [] } : p
      )
    );
  }, [commitPages, pushUndoSnapshot]);

  const handleChangePaper = useCallback(
    (paper: KeepDrawingPaperPattern) => {
      setOpenMenu(null);
      commitPages((prev) =>
        prev.map((p, idx) => (idx === pageIdxRef.current ? { ...p, paper } : p))
      );
    },
    [commitPages]
  );

  const handleResizePage = useCallback(
    (width: number, height: number) => {
      setOpenMenu(null);
      commitPages((prev) =>
        prev.map((p, idx) =>
          idx === pageIdxRef.current
            ? {
                ...p,
                width: Math.max(800, Math.min(4800, Math.round(width))),
                height: Math.max(800, Math.min(6400, Math.round(height))),
              }
            : p
        )
      );
    },
    [commitPages]
  );

  const handleExpandPage = useCallback(
    (addWidth: number, addHeight: number) => {
      commitPages((prev) =>
        prev.map((p, idx) =>
          idx === pageIdxRef.current
            ? {
                ...p,
                width: Math.min(4800, Math.round(p.width + addWidth)),
                height: Math.min(6400, Math.round(p.height + addHeight)),
              }
            : p
        )
      );
    },
    [commitPages]
  );

  const handleExportCurrentPagePng = useCallback(async () => {
    const page = currentPageRef.current;
    if (!page) return;
    setOpenMenu(null);
    const blob = await exportKeepDrawingPagePng(page, 2);
    const safeTitle = (noteTitle || 'desenho-keep')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    downloadBlobAsFile(
      blob,
      `${safeTitle || 'desenho-keep'}-pag-${pageIdxRef.current + 1}.png`
    );
  }, [noteTitle]);

  // Ctrl+Wheel cursor-anchored zoom inside drawing viewport
  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      applyZoom((z) => z * factor, e.clientX, e.clientY);
    },
    [applyZoom]
  );

  // Cursor size & appearance in screen pixels
  const activeCursorDiameter = useMemo(() => {
    if (activeTool === 'eraser') return Math.max(10, eraserSize * zoom);
    if (activeTool === 'pen') return Math.max(6, penSize * zoom);
    if (activeTool === 'marker') return Math.max(8, markerSize * zoom);
    if (activeTool === 'highlighter') return Math.max(12, highlighterSize * zoom);
    return 10;
  }, [activeTool, eraserSize, penSize, markerSize, highlighterSize, zoom]);

  const activeCursorColor =
    activeTool === 'pen'
      ? penColor
      : activeTool === 'marker'
        ? markerColor
        : activeTool === 'highlighter'
          ? highlighterColor
          : '#64748b';

  const containerClass = isFullscreen
    ? 'fixed inset-0 z-70 flex flex-col bg-slate-100 dark:bg-slate-950 select-none'
    : 'flex-1 flex flex-col min-h-0 h-full bg-slate-100 dark:bg-slate-950 select-none relative';

  return (
    <div className={containerClass}>
      {/* Exact Google Keep Drawing Top Toolbar */}
      <div
        ref={toolbarRef}
        className="h-12 px-2.5 sm:px-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-1.5 shrink-0 z-30"
      >
        {/* Left Tools: Back | Select | Eraser | Pen | Marker | Highlighter | Paper Grid */}
        <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
          <button
            type="button"
            onClick={() => onClose(pagesRef.current)}
            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
            title="Voltar e salvar desenho na nota"
            aria-label="Voltar para a nota"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5 shrink-0" />

          {/* Hand / Pan Paper Tool */}
          <button
            type="button"
            onClick={() => {
              setActiveTool('pan');
              setOpenMenu(null);
            }}
            className={`p-2 rounded-lg transition-colors shrink-0 ${
              activeTool === 'pan'
                ? 'bg-blue-100/90 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title="Mover papel / navegar com zoom (atalho H ou segure Espaço)"
            aria-label="Mover papel"
          >
            <Hand className="w-4 h-4" />
          </button>

          {/* Selection / Lasso Tool (matches dashed square icon on left of screenshot) */}
          <button
            type="button"
            onClick={() => {
              setActiveTool('select');
              setOpenMenu(null);
            }}
            className={`p-2 rounded-lg transition-colors shrink-0 ${
              activeTool === 'select'
                ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-950 dark:text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title="Selecionar e mover escrita (atalho V)"
            aria-label="Ferramenta de seleção"
          >
            <svg
              viewBox="0 0 20 20"
              fill="none"
              className="w-4 h-4"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect
                x="3"
                y="3"
                width="12"
                height="12"
                rx="1.5"
                strokeDasharray="2.5 2.5"
              />
              <path d="M12.5 12.5L17 17M12.5 12.5L12.5 16M12.5 12.5L16 12.5" />
            </svg>
          </button>

          {/* Eraser + Dropdown */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => {
                if (activeTool === 'eraser') {
                  setOpenMenu((m) => (m === 'eraser' ? null : 'eraser'));
                } else {
                  setActiveTool('eraser');
                  setOpenMenu(null);
                  setSelectedIds(new Set());
                }
              }}
              className={`inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg transition-colors ${
                activeTool === 'eraser'
                  ? 'bg-slate-200/85 dark:bg-slate-800 text-slate-950 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Borracha (clique novamente para opções)"
            >
              <Eraser className="w-4 h-4" />
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>

            {openMenu === 'eraser' && (
              <div className="absolute left-0 top-11 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3 space-y-3 z-40">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Modo da borracha
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEraserMode('partial')}
                    className={`px-2 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      eraserMode === 'partial'
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Precisão
                  </button>
                  <button
                    type="button"
                    onClick={() => setEraserMode('stroke')}
                    className={`px-2 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      eraserMode === 'stroke'
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Traço inteiro
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Tamanho
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    {ERASER_SIZES.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setEraserSize(sz)}
                        className={`flex-1 h-8 rounded-lg flex items-center justify-center border transition-colors ${
                          eraserSize === sz
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50'
                            : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className="rounded-full bg-slate-700 dark:bg-slate-200"
                          style={{
                            width: `${Math.min(20, Math.max(6, sz * 0.45))}px`,
                            height: `${Math.min(20, Math.max(6, sz * 0.45))}px`,
                          }}
                        />
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleClearCurrentPage}
                  className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/70 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Limpar página inteira</span>
                </button>
              </div>
            )}
          </div>

          {/* Fine Pen + Dropdown (Main handwriting nib) */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => {
                if (activeTool === 'pen') {
                  setOpenMenu((m) => (m === 'pen' ? null : 'pen'));
                } else {
                  setActiveTool('pen');
                  setOpenMenu(null);
                  setSelectedIds(new Set());
                }
              }}
              className={`inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg transition-colors relative ${
                activeTool === 'pen'
                  ? 'bg-slate-200/85 dark:bg-slate-800 text-slate-950 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Caneta fina para escrita com mesa digitalizadora (clique novamente para cor, ponta e estabilizador)"
            >
              <PenTool className="w-4 h-4" />
              <span
                className="w-2.5 h-2.5 rounded-full border border-white dark:border-slate-900 -ml-1 mt-2.5 shrink-0"
                style={{ backgroundColor: penColor }}
              />
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>

            {openMenu === 'pen' && (
              <div className="absolute left-0 top-11 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3 space-y-3 z-40">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Cor da caneta
                  </div>
                  <div className="grid grid-cols-8 gap-1.5">
                    {PEN_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setPenColor(c)}
                        className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform hover:scale-110 ${
                          penColor === c
                            ? 'ring-2 ring-offset-1 ring-blue-500 dark:ring-offset-slate-900'
                            : 'border border-black/10'
                        }`}
                        style={{ backgroundColor: c }}
                        aria-label={`Cor ${c}`}
                      >
                        {penColor === c && (
                          <Check className="w-3 h-3 text-white drop-shadow" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Espessura da ponta
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    {PEN_SIZES.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setPenSize(sz)}
                        className={`flex-1 h-8 rounded-lg flex items-center justify-center border transition-colors ${
                          penSize === sz
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50'
                            : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        title={`${sz}px`}
                      >
                        <span
                          className="rounded-full"
                          style={{
                            width: `${Math.max(3, sz * 1.9)}px`,
                            height: `${Math.max(3, sz * 1.9)}px`,
                            backgroundColor: penColor,
                          }}
                        />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Estabilizador de escrita (correção)
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {STABILIZER_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setStabilizer(opt.id)}
                        className={`px-1.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors ${
                          stabilizer === opt.id
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                        title={opt.desc}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Marker / Brush + Dropdown */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => {
                if (activeTool === 'marker') {
                  setOpenMenu((m) => (m === 'marker' ? null : 'marker'));
                } else {
                  setActiveTool('marker');
                  setOpenMenu(null);
                  setSelectedIds(new Set());
                }
              }}
              className={`inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg transition-colors ${
                activeTool === 'marker'
                  ? 'bg-slate-200/85 dark:bg-slate-800 text-slate-950 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Pincel marcador (clique novamente para cor e espessura)"
            >
              <Pen className="w-4 h-4" />
              <span
                className="w-2.5 h-2.5 rounded-full border border-white dark:border-slate-900 -ml-1 mt-2.5 shrink-0"
                style={{ backgroundColor: markerColor }}
              />
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>

            {openMenu === 'marker' && (
              <div className="absolute left-0 top-11 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3 space-y-3 z-40">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Cor do marcador
                  </div>
                  <div className="grid grid-cols-8 gap-1.5">
                    {PEN_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setMarkerColor(c)}
                        className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform hover:scale-110 ${
                          markerColor === c
                            ? 'ring-2 ring-offset-1 ring-blue-500 dark:ring-offset-slate-900'
                            : 'border border-black/10'
                        }`}
                        style={{ backgroundColor: c }}
                      >
                        {markerColor === c && (
                          <Check className="w-3 h-3 text-white drop-shadow" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Espessura
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    {MARKER_SIZES.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setMarkerSize(sz)}
                        className={`flex-1 h-8 rounded-lg flex items-center justify-center border transition-colors ${
                          markerSize === sz
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50'
                            : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className="rounded-full"
                          style={{
                            width: `${Math.min(20, Math.max(5, sz * 0.9))}px`,
                            height: `${Math.min(20, Math.max(5, sz * 0.9))}px`,
                            backgroundColor: markerColor,
                          }}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Highlighter + Dropdown */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => {
                if (activeTool === 'highlighter') {
                  setOpenMenu((m) =>
                    m === 'highlighter' ? null : 'highlighter'
                  );
                } else {
                  setActiveTool('highlighter');
                  setOpenMenu(null);
                  setSelectedIds(new Set());
                }
              }}
              className={`inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg transition-colors ${
                activeTool === 'highlighter'
                  ? 'bg-slate-200/85 dark:bg-slate-800 text-slate-950 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Marca-texto translúcido (segure Shift para linha reta)"
            >
              <Highlighter className="w-4 h-4" />
              <span
                className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-slate-700 -ml-1 mt-2.5 shrink-0"
                style={{ backgroundColor: highlighterColor }}
              />
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>

            {openMenu === 'highlighter' && (
              <div className="absolute left-0 top-11 w-60 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3 space-y-3 z-40">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Cor do marca-texto
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {HIGHLIGHTER_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setHighlighterColor(c)}
                        className={`h-7 rounded-lg flex items-center justify-center transition-transform hover:scale-105 ${
                          highlighterColor === c
                            ? 'ring-2 ring-offset-1 ring-blue-500 dark:ring-offset-slate-900'
                            : 'border border-black/10'
                        }`}
                        style={{ backgroundColor: c }}
                      >
                        {highlighterColor === c && (
                          <Check className="w-3.5 h-3.5 text-slate-900" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Largura
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    {HIGHLIGHTER_SIZES.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setHighlighterSize(sz)}
                        className={`flex-1 h-8 rounded-lg flex items-center justify-center border transition-colors ${
                          highlighterSize === sz
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50'
                            : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className="rounded-sm"
                          style={{
                            width: '18px',
                            height: `${Math.min(18, Math.max(5, sz * 0.45))}px`,
                            backgroundColor: highlighterColor,
                          }}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Paper / Grid Background Selector (matches Grid icon in screenshot) */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() =>
                setOpenMenu((m) => (m === 'grid' ? null : 'grid'))
              }
              className={`inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg transition-colors ${
                openMenu === 'grid'
                  ? 'bg-slate-200/85 dark:bg-slate-800 text-slate-950 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Tipo de folha (Pautado, Quadriculado, Pontilhado, Em branco)"
            >
              <Grid3X3 className="w-4 h-4" />
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>

            {openMenu === 'grid' && (
              <div className="absolute left-0 top-11 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1.5 z-40">
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Padrão da folha
                </div>
                {PAPER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleChangePaper(opt.id)}
                    className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 ${
                      currentPage?.paper === opt.id
                        ? 'text-blue-700 dark:text-blue-400 font-semibold'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <div>
                      <div>{opt.label}</div>
                      <div className="text-[10px] font-normal text-slate-400">
                        {opt.desc}
                      </div>
                    </div>
                    {currentPage?.paper === opt.id && (
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </button>
                ))}

                <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />
                <div className="px-3 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  <span>Tamanho do papel</span>
                  {currentPage && (
                    <span className="font-mono normal-case text-slate-500 dark:text-slate-400">
                      {currentPage.width}×{currentPage.height}
                    </span>
                  )}
                </div>

                {PAPER_SIZE_PRESETS.map((preset) => {
                  const isCurrent =
                    currentPage?.width === preset.width &&
                    currentPage?.height === preset.height;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleResizePage(preset.width, preset.height)}
                      className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-xs hover:bg-slate-100 dark:hover:bg-slate-800 ${
                        isCurrent
                          ? 'text-blue-700 dark:text-blue-400 font-semibold'
                          : 'text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <div>
                        <div>{preset.label}</div>
                        <div className="text-[10px] font-normal text-slate-400">
                          {preset.desc}
                        </div>
                      </div>
                      {isCurrent && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}

                <div className="px-3 pt-2 pb-1 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleExpandPage(0, 700)}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="Adicionar mais linhas na parte inferior sem apagar anotações"
                  >
                    + Altura (+700)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExpandPage(600, 0)}
                    className="px-2 py-1.5 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="Expandir largura à direita sem apagar anotações"
                  >
                    + Largura (+600)
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Controls: Undo | Redo | Fullscreen | More */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {penDetected && (
            <span
              className="hidden xl:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-[10px] font-medium mr-1"
              title="Mesa digitalizadora / caneta stylus detectada com pressão ativa"
            >
              <PenTool className="w-2.5 h-2.5" />
              Caneta ativa
            </span>
          )}

          <button
            type="button"
            disabled={!canUndo}
            onClick={handleUndo}
            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
            title="Desfazer (Ctrl+Z)"
            aria-label="Desfazer"
          >
            <Undo2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={!canRedo}
            onClick={handleRedo}
            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:hover:bg-transparent transition-colors"
            title="Refazer (Ctrl+Y)"
            aria-label="Refazer"
          >
            <Redo2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((f) => !f)}
            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title={
              isFullscreen
                ? 'Acoplar de volta ao painel lateral'
                : 'Expandir folha em tela cheia'
            }
            aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() =>
                setOpenMenu((m) => (m === 'more' ? null : 'more'))
              }
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="Mais opções"
              aria-label="Mais opções"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {openMenu === 'more' && (
              <div className="absolute right-0 top-11 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1.5 z-40 text-xs">
                {/* Zoom row */}
                <div className="px-3 py-2 flex items-center justify-between border-b border-slate-100 dark:border-slate-800">
                  <span className="text-slate-600 dark:text-slate-300 font-medium">
                    Zoom da folha
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => applyZoom((z) => z * 0.85)}
                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Diminuir zoom"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => applyZoom(1)}
                      className="px-1.5 py-0.5 rounded font-mono text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 tabular-nums"
                      title="Resetar para 100%"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => applyZoom((z) => z * 1.18)}
                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Aumentar zoom"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleFitZoom}
                      className="px-1.5 py-0.5 rounded text-[10px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50"
                      title="Ajustar largura da folha à tela"
                    >
                      Ajustar
                    </button>
                  </div>
                </div>

                {/* Palm rejection toggle */}
                <label className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer">
                  <div>
                    <div className="font-medium text-slate-700 dark:text-slate-200">
                      Somente caneta (Palm Rejection)
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Ignora toque da mão na tela ao usar mesa/stylus
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={palmRejection}
                    onChange={(e) => setPalmRejection(e.target.checked)}
                    className="w-3.5 h-3.5 accent-blue-600 rounded shrink-0"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => void handleExportCurrentPagePng()}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>Exportar página atual (.png)</span>
                </button>

                <button
                  type="button"
                  onClick={handleClearCurrentPage}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar página atual</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Floating action bar when strokes are selected */}
      {selectedIds.size > 0 && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg text-xs">
          <span className="font-medium text-slate-700 dark:text-slate-200">
            {selectedIds.size} {selectedIds.size === 1 ? 'traço' : 'traços'} · arraste para mover
          </span>
          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700" />
          {['#111827', '#1a73e8', '#dc2626', '#059669', '#7c3aed'].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => handleRecolorSelectedStrokes(c)}
              className="w-4 h-4 rounded-full border border-black/15 hover:scale-110 transition-transform"
              style={{ backgroundColor: c }}
              title="Alterar cor da seleção"
            />
          ))}
          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700" />
          <button
            type="button"
            onClick={handleDeleteSelectedStrokes}
            className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline font-medium"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Apagar</span>
          </button>
        </div>
      )}

      {/* Scrollable High-DPI Paper Viewport (min-w-full w-max avoids flexbox left-clip when zoomed!) */}
      <div
        ref={scrollWrapRef}
        onWheel={handleWheel}
        className="flex-1 overflow-auto bg-slate-100/90 dark:bg-slate-950"
      >
        <div className="min-w-full min-h-full w-max flex flex-col items-center justify-start p-4 sm:p-8 pb-20 gap-3">
          {currentPage && (
            <div
              ref={stageRef}
              style={{
                width: `${Math.round(currentPage.width * zoom)}px`,
                height: `${Math.round(currentPage.height * zoom)}px`,
              }}
              className={`relative shrink-0 bg-white shadow-sm border border-slate-200/90 dark:border-slate-800 overflow-hidden ${
                isPanning
                  ? 'cursor-grabbing'
                  : activeTool === 'pan' || spacePressed
                    ? 'cursor-grab'
                    : activeTool === 'select'
                      ? 'cursor-default'
                      : 'cursor-none'
              }`}
            >
              {/* Committed strokes + ruled paper layer */}
              <canvas
                ref={baseCanvasRef}
                className="absolute inset-0 w-full h-full block pointer-events-none"
              />

              {/* Live active ink stroke + pointer capture layer */}
              <canvas
                ref={liveCanvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={(e) => finishActiveInteraction(e)}
                onPointerCancel={() => finishActiveInteraction()}
                onPointerLeave={() => {
                  if (cursorRef.current) cursorRef.current.style.opacity = '0';
                }}
                onContextMenu={(e) => e.preventDefault()}
                style={{ touchAction: 'none' }}
                className="absolute inset-0 w-full h-full block"
              />

              {/* Zero-Lag Precision Stylus Cursor Overlay (direct GPU transform, no browser lag!) */}
              <div
                ref={cursorRef}
                style={{ opacity: 0 }}
                className="pointer-events-none absolute top-0 left-0 z-20 will-change-transform"
              >
                {activeTool === 'eraser' ? (
                  <div
                    style={{
                      width: `${activeCursorDiameter}px`,
                      height: `${activeCursorDiameter}px`,
                      transform: 'translate(-50%, -50%)',
                    }}
                    className="rounded-full border-[1.5px] border-dashed border-slate-700 bg-white/40 shadow-[0_0_0_1px_rgba(255,255,255,0.9)]"
                  />
                ) : activeTool === 'highlighter' ? (
                  <div
                    style={{
                      width: `${activeCursorDiameter}px`,
                      height: `${Math.max(8, activeCursorDiameter * 0.45)}px`,
                      backgroundColor: activeCursorColor,
                      opacity: 0.48,
                      transform: 'translate(-50%, -50%) rotate(-18deg)',
                    }}
                    className="rounded-sm border border-slate-700/50"
                  />
                ) : (
                  /* Crisp precision pen/marker nib reticle: outer ring + exact 2px pinpoint center */
                  <div
                    style={{
                      width: `${Math.max(10, activeCursorDiameter + 4)}px`,
                      height: `${Math.max(10, activeCursorDiameter + 4)}px`,
                      transform: 'translate(-50%, -50%)',
                    }}
                    className="rounded-full border border-slate-900/75 shadow-[0_0_0_1px_rgba(255,255,255,0.9)] flex items-center justify-center"
                  >
                    <div
                      style={{
                        width: `${Math.max(2, Math.min(activeCursorDiameter, 6))}px`,
                        height: `${Math.max(2, Math.min(activeCursorDiameter, 6))}px`,
                        backgroundColor: activeCursorColor,
                      }}
                      className="rounded-full"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {currentPage && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExpandPage(0, 700)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400 shadow-xs transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Mais linhas embaixo (+700px)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExpandPage(600, 0)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400 shadow-xs transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Mais largura (+600px)</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Floating Multi-Page & Zoom Bar */}
      <div className="pointer-events-none absolute bottom-3.5 inset-x-0 flex flex-wrap items-center justify-center gap-2 z-30 px-3">
        <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200/90 dark:border-slate-700 shadow-lg px-1.5 py-1 text-xs text-slate-700 dark:text-slate-200">
          <button
            type="button"
            onClick={handleDeleteCurrentPage}
            className="w-7 h-7 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 transition-colors"
            title={
              pages.length > 1
                ? 'Excluir esta página de desenho'
                : 'Limpar esta página de desenho'
            }
            aria-label="Excluir página de desenho"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <div className="inline-flex items-center rounded-lg border border-slate-200/90 dark:border-slate-700 overflow-hidden bg-slate-50/70 dark:bg-slate-950/60">
            <button
              type="button"
              disabled={pageIdx <= 0}
              onClick={() => {
                setSelectedIds(new Set());
                setPageIdx((i) => Math.max(0, i - 1));
              }}
              className="px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 transition-colors"
              title="Página anterior"
              aria-label="Página anterior"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            <span className="px-2.5 py-1 text-[11px] font-medium tabular-nums select-none border-x border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900">
              Desenho {pageIdx + 1}/{pages.length}
            </span>

            <button
              type="button"
              disabled={pageIdx >= pages.length - 1}
              onClick={() => {
                setSelectedIds(new Set());
                setPageIdx((i) => Math.min(pages.length - 1, i + 1));
              }}
              className="px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30 transition-colors"
              title="Próxima página"
              aria-label="Próxima página"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleAddPage}
            className="w-7 h-7 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white transition-colors"
            title="Adicionar nova página de desenho"
            aria-label="Nova página de desenho"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Always-accessible Zoom & Pan Quick Bar */}
        <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200/90 dark:border-slate-700 shadow-lg px-1.5 py-1 text-xs text-slate-700 dark:text-slate-200">
          <button
            type="button"
            onClick={() => setActiveTool((t) => (t === 'pan' ? 'pen' : 'pan'))}
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
              activeTool === 'pan'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title={
              activeTool === 'pan'
                ? 'Voltar para a caneta (ou use H)'
                : 'Mover papel com zoom (H)'
            }
            aria-label="Alternar ferramenta mover papel"
          >
            <Hand className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />

          <button
            type="button"
            onClick={() => applyZoom((z) => z * 0.85)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Diminuir zoom"
            aria-label="Diminuir zoom"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => applyZoom(1)}
            className="px-1.5 py-1 rounded-md font-mono text-[11px] font-medium tabular-nums hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Zoom 100%"
          >
            {Math.round(zoom * 100)}%
          </button>

          <button
            type="button"
            onClick={() => applyZoom((z) => z * 1.18)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Aumentar zoom"
            aria-label="Aumentar zoom"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleFitZoom}
            className="w-7 h-7 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Ajustar folha inteira na largura da tela"
            aria-label="Ajustar folha na tela"
          >
            <Scan className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
});

/**
 * Crisp memoized preview thumbnail of a Keep note's handwritten drawing pages
 * for rendering directly inside Keep cards and inline note editors.
 */
export const KeepDrawingThumbnail = memo(function KeepDrawingThumbnail({
  pages,
  onClick,
  compact = false,
}: {
  pages: KeepDrawingPage[];
  onClick?: (e: React.MouseEvent) => void;
  compact?: boolean;
}) {
  const firstPage = pages[0];
  const strokeSig = firstPage
    ? `${firstPage.id}:${firstPage.paper}:${firstPage.strokes.length}:${firstPage.strokes[firstPage.strokes.length - 1]?.id ?? ''}`
    : '';

  const dataUrl = useMemo(() => {
    void strokeSig;
    if (!firstPage) return '';
    return renderKeepDrawingThumbnail(firstPage, compact ? 420 : 560);
  }, [firstPage, strokeSig, compact]);

  if (!firstPage || !dataUrl) return null;

  return (
    <div
      onClick={onClick}
      className="relative group/draw rounded-lg overflow-hidden border border-black/10 dark:border-white/15 bg-white cursor-pointer"
      title="Clique para abrir e continuar escrevendo com a mesa digitalizadora"
    >
      <img
        src={dataUrl}
        alt="Anotação manuscrita"
        className={`w-full object-cover object-top block ${
          compact ? 'max-h-36' : 'max-h-48'
        }`}
        draggable={false}
      />
      <div className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900/75 text-white text-[10px] font-medium backdrop-blur-xs">
        <PenTool className="w-2.5 h-2.5 text-amber-300" />
        <span className="tabular-nums">
          {pages.length > 1 ? `1/${pages.length} págs` : 'Desenho'}
        </span>
      </div>
    </div>
  );
});
