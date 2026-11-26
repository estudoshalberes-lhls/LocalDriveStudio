import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Circle,
  Eraser,
  Grid,
  ImageDown,
  Loader2,
  Minus,
  MousePointer2,
  PenTool,
  Redo2,
  Save,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import { downloadBlobAsFile } from '../services/fileSystem';

type WhiteboardTool =
  | 'select'
  | 'pen'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'text';

type VectorShape =
  | {
      id: string;
      kind: 'pen';
      points: { x: number; y: number }[];
      stroke: string;
      strokeWidth: number;
    }
  | {
      id: string;
      kind: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      stroke: string;
      strokeWidth: number;
    }
  | {
      id: string;
      kind: 'arrow';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      stroke: string;
      strokeWidth: number;
    }
  | {
      id: string;
      kind: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      stroke: string;
      fill: string;
      strokeWidth: number;
    }
  | {
      id: string;
      kind: 'ellipse';
      x: number;
      y: number;
      w: number;
      h: number;
      stroke: string;
      fill: string;
      strokeWidth: number;
    }
  | {
      id: string;
      kind: 'text';
      x: number;
      y: number;
      text: string;
      stroke: string;
      fontSize: number;
    };

interface VectorWhiteboardModalProps {
  currentFolderLabel: string;
  canWriteDirect: boolean;
  onClose: () => void;
  onSaveFile: (
    fileName: string,
    data: Blob | Uint8Array,
    mimeType: string
  ) => Promise<void>;
}

const SWATCHES = [
  '#0f172a',
  '#2563eb',
  '#059669',
  '#dc2626',
  '#d97706',
  '#7c3aed',
  '#ffffff',
];

const CANVAS_W = 1200;
const CANVAS_H = 760;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function VectorWhiteboardModal({
  currentFolderLabel,
  canWriteDirect,
  onClose,
  onSaveFile,
}: VectorWhiteboardModalProps) {
  const [tool, setTool] = useState<WhiteboardTool>('rect');
  const [strokeColor, setStrokeColor] = useState('#2563eb');
  const [fillColor, setFillColor] = useState<'transparent' | string>('transparent');
  const [strokeWidth, setStrokeWidth] = useState(2.5);
  const [showGrid, setShowGrid] = useState(true);
  const [snapGrid, setSnapGrid] = useState(false);
  const [darkBoard, setDarkBoard] = useState(false);
  const [fileNameInput, setFileNameInput] = useState(
    `diagrama_${new Date().toISOString().slice(0, 10)}`
  );

  const [shapes, setShapes] = useState<VectorShape[]>([]);
  const [historyPast, setHistoryPast] = useState<VectorShape[][]>([]);
  const [historyFuture, setHistoryFuture] = useState<VectorShape[][]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftShape, setDraftShape] = useState<VectorShape | null>(null);
  const [editingText, setEditingText] = useState<{
    x: number;
    y: number;
    value: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const svgRef = useRef<SVGSVGElement>(null);
  const dragMoveRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origShape: VectorShape;
  } | null>(null);

  const commitShapes = useCallback((updater: (prev: VectorShape[]) => VectorShape[]) => {
    setShapes((prev) => {
      setHistoryPast((past) => [...past.slice(-29), prev]);
      setHistoryFuture([]);
      return updater(prev);
    });
  }, []);

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setShapes((curr) => {
        setHistoryFuture((f) => [curr, ...f.slice(0, 29)]);
        return previous;
      });
      setSelectedId(null);
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setShapes((curr) => {
        setHistoryPast((p) => [...p.slice(-29), curr]);
        return next;
      });
      setSelectedId(null);
      return future.slice(1);
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editingText) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        commitShapes((prev) => prev.filter((s) => s.id !== selectedId));
        setSelectedId(null);
      } else if (e.key === 'Escape') {
        if (selectedId) setSelectedId(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commitShapes, editingText, handleRedo, handleUndo, onClose, selectedId]);

  const clientToSvgPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    let x = ((clientX - rect.left) / Math.max(1, rect.width)) * CANVAS_W;
    let y = ((clientY - rect.top) / Math.max(1, rect.height)) * CANVAS_H;
    if (snapGrid) {
      x = Math.round(x / 20) * 20;
      y = Math.round(y / 20) * 20;
    }
    return {
      x: Math.max(0, Math.min(CANVAS_W, x)),
      y: Math.max(0, Math.min(CANVAS_H, y)),
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (editingText) return;
    const pt = clientToSvgPoint(e.clientX, e.clientY);

    if (tool === 'select') {
      if (e.target === svgRef.current) setSelectedId(null);
      return;
    }

    if (tool === 'text') {
      setEditingText({ x: pt.x, y: pt.y, value: '' });
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const id = `shape-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (tool === 'pen') {
      setDraftShape({
        id,
        kind: 'pen',
        points: [pt],
        stroke: strokeColor,
        strokeWidth,
      });
    } else if (tool === 'line' || tool === 'arrow') {
      setDraftShape({
        id,
        kind: tool,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
        stroke: strokeColor,
        strokeWidth,
      });
    } else {
      setDraftShape({
        id,
        kind: tool,
        x: pt.x,
        y: pt.y,
        w: 0,
        h: 0,
        stroke: strokeColor,
        fill: fillColor,
        strokeWidth,
      });
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = clientToSvgPoint(e.clientX, e.clientY);

    if (dragMoveRef.current) {
      const drag = dragMoveRef.current;
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      const orig = drag.origShape;
      setShapes((prev) =>
        prev.map((s) => {
          if (s.id !== drag.id) return s;
          if (orig.kind === 'pen') {
            return {
              ...orig,
              points: orig.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
            };
          }
          if (orig.kind === 'line' || orig.kind === 'arrow') {
            return {
              ...orig,
              x1: orig.x1 + dx,
              y1: orig.y1 + dy,
              x2: orig.x2 + dx,
              y2: orig.y2 + dy,
            };
          }
          if (orig.kind === 'rect' || orig.kind === 'ellipse' || orig.kind === 'text') {
            return {
              ...orig,
              x: orig.x + dx,
              y: orig.y + dy,
            };
          }
          return s;
        })
      );
      return;
    }

    if (!draftShape) return;
    if (draftShape.kind === 'pen') {
      setDraftShape({
        ...draftShape,
        points: [...draftShape.points, pt],
      });
    } else if (draftShape.kind === 'line' || draftShape.kind === 'arrow') {
      setDraftShape({
        ...draftShape,
        x2: pt.x,
        y2: pt.y,
      });
    } else if (draftShape.kind === 'rect' || draftShape.kind === 'ellipse') {
      setDraftShape({
        ...draftShape,
        w: pt.x - draftShape.x,
        h: pt.y - draftShape.y,
      });
    }
  };

  const handleSvgPointerUp = () => {
    if (dragMoveRef.current) {
      dragMoveRef.current = null;
      return;
    }
    if (!draftShape) return;
    let valid = false;
    let normalized = draftShape;
    if (normalized.kind === 'pen') {
      valid = normalized.points.length >= 2;
    } else if (normalized.kind === 'line' || normalized.kind === 'arrow') {
      valid =
        Math.hypot(normalized.x2 - normalized.x1, normalized.y2 - normalized.y1) > 4;
    } else if (normalized.kind === 'rect' || normalized.kind === 'ellipse') {
      const x = normalized.w < 0 ? normalized.x + normalized.w : normalized.x;
      const y = normalized.h < 0 ? normalized.y + normalized.h : normalized.y;
      const w = Math.abs(normalized.w);
      const h = Math.abs(normalized.h);
      normalized = { ...normalized, x, y, w, h };
      valid = w > 4 && h > 4;
    }

    if (valid) {
      commitShapes((prev) => [...prev, normalized]);
      setSelectedId(normalized.id);
    }
    setDraftShape(null);
  };

  const commitTextBox = () => {
    if (!editingText) return;
    const text = editingText.value.trim();
    if (text) {
      const id = `shape-${Date.now()}`;
      commitShapes((prev) => [
        ...prev,
        {
          id,
          kind: 'text',
          x: editingText.x,
          y: editingText.y,
          text,
          stroke: strokeColor,
          fontSize: 20,
        },
      ]);
      setSelectedId(id);
    }
    setEditingText(null);
  };

  const buildCleanSvgMarkup = useMemo(() => {
    const bgHex = darkBoard ? '#0f172a' : '#ffffff';
    const elements = shapes
      .map((s) => {
        if (s.kind === 'pen') {
          const pts = s.points
            .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join(' ');
          return `  <polyline fill="none" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />`;
        }
        if (s.kind === 'line') {
          return `  <line x1="${s.x1.toFixed(1)}" y1="${s.y1.toFixed(1)}" x2="${s.x2.toFixed(1)}" y2="${s.y2.toFixed(1)}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" stroke-linecap="round" />`;
        }
        if (s.kind === 'arrow') {
          const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
          const headLen = 12 + s.strokeWidth * 1.5;
          const ax1 = s.x2 - headLen * Math.cos(angle - Math.PI / 6);
          const ay1 = s.y2 - headLen * Math.sin(angle - Math.PI / 6);
          const ax2 = s.x2 - headLen * Math.cos(angle + Math.PI / 6);
          const ay2 = s.y2 - headLen * Math.sin(angle + Math.PI / 6);
          return `  <g stroke="${s.stroke}" stroke-width="${s.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" fill="none">\n    <line x1="${s.x1.toFixed(1)}" y1="${s.y1.toFixed(1)}" x2="${s.x2.toFixed(1)}" y2="${s.y2.toFixed(1)}" />\n    <polyline points="${ax1.toFixed(1)},${ay1.toFixed(1)} ${s.x2.toFixed(1)},${s.y2.toFixed(1)} ${ax2.toFixed(1)},${ay2.toFixed(1)}" />\n  </g>`;
        }
        if (s.kind === 'rect') {
          return `  <rect x="${s.x.toFixed(1)}" y="${s.y.toFixed(1)}" width="${s.w.toFixed(1)}" height="${s.h.toFixed(1)}" rx="6" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" />`;
        }
        if (s.kind === 'ellipse') {
          return `  <ellipse cx="${(s.x + s.w / 2).toFixed(1)}" cy="${(s.y + s.h / 2).toFixed(1)}" rx="${(s.w / 2).toFixed(1)}" ry="${(s.h / 2).toFixed(1)}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" />`;
        }
        return `  <text x="${s.x.toFixed(1)}" y="${s.y.toFixed(1)}" fill="${s.stroke}" font-family="system-ui, sans-serif" font-size="${s.fontSize}" font-weight="600">${escapeXml(s.text)}</text>`;
      })
      .join('\n');

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CANVAS_W} ${CANVAS_H}" width="${CANVAS_W}" height="${CANVAS_H}">\n  <rect width="100%" height="100%" fill="${bgHex}" />\n${elements}\n</svg>\n`;
  }, [darkBoard, shapes]);

  const handleSaveSvg = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const cleanBase =
        fileNameInput.trim().replace(/\.svg$/i, '') || 'diagrama';
      const outName = `${cleanBase}.svg`;
      const blob = new Blob([buildCleanSvgMarkup], {
        type: 'image/svg+xml;charset=utf-8',
      });
      await onSaveFile(outName, blob, 'image/svg+xml;charset=utf-8');
    } catch {
      const cleanBase =
        fileNameInput.trim().replace(/\.svg$/i, '') || 'diagrama';
      downloadBlobAsFile(
        buildCleanSvgMarkup,
        `${cleanBase}.svg`,
        'image/svg+xml;charset=utf-8'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleExportPng = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const svgBlob = new Blob([buildCleanSvgMarkup], {
        type: 'image/svg+xml;charset=utf-8',
      });
      const url = URL.createObjectURL(svgBlob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Falha ao rasterizar SVG.'));
          el.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = CANVAS_W * 2;
        canvas.height = CANVAS_H * 2;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D indisponível.');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Falha PNG.'))),
            'image/png'
          );
        });
        const cleanBase =
          fileNameInput.trim().replace(/\.(svg|png)$/i, '') || 'diagrama';
        await onSaveFile(`${cleanBase}.png`, pngBlob, 'image/png');
      } finally {
        URL.revokeObjectURL(url);
      }
    } finally {
      setSaving(false);
    }
  };

  const renderShapeSvg = (s: VectorShape, isPreview = false) => {
    const isSel = !isPreview && s.id === selectedId;
    const commonPointer =
      !isPreview && tool === 'select'
        ? {
            style: { cursor: 'move' },
            onPointerDown: (e: React.PointerEvent<SVGElement>) => {
              e.stopPropagation();
              setSelectedId(s.id);
              const pt = clientToSvgPoint(e.clientX, e.clientY);
              dragMoveRef.current = {
                id: s.id,
                startX: pt.x,
                startY: pt.y,
                origShape: s,
              };
            },
          }
        : {};

    if (s.kind === 'pen') {
      return (
        <polyline
          key={s.id}
          {...commonPointer}
          fill="none"
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={isSel ? 0.78 : 1}
          points={s.points.map((p) => `${p.x},${p.y}`).join(' ')}
        />
      );
    }
    if (s.kind === 'line') {
      return (
        <line
          key={s.id}
          {...commonPointer}
          x1={s.x1}
          y1={s.y1}
          x2={s.x2}
          y2={s.y2}
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          strokeLinecap="round"
          strokeDasharray={isSel ? '6 4' : undefined}
        />
      );
    }
    if (s.kind === 'arrow') {
      const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
      const headLen = 12 + s.strokeWidth * 1.5;
      const ax1 = s.x2 - headLen * Math.cos(angle - Math.PI / 6);
      const ay1 = s.y2 - headLen * Math.sin(angle - Math.PI / 6);
      const ax2 = s.x2 - headLen * Math.cos(angle + Math.PI / 6);
      const ay2 = s.y2 - headLen * Math.sin(angle + Math.PI / 6);
      return (
        <g
          key={s.id}
          {...commonPointer}
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          opacity={isSel ? 0.78 : 1}
        >
          <line x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} />
          <polyline points={`${ax1},${ay1} ${s.x2},${s.y2} ${ax2},${ay2}`} />
        </g>
      );
    }
    if (s.kind === 'rect') {
      const x = s.w < 0 ? s.x + s.w : s.x;
      const y = s.h < 0 ? s.y + s.h : s.y;
      const w = Math.abs(s.w);
      const h = Math.abs(s.h);
      return (
        <rect
          key={s.id}
          {...commonPointer}
          x={x}
          y={y}
          width={w}
          height={h}
          rx={6}
          fill={s.fill}
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          strokeDasharray={isSel ? '6 4' : undefined}
        />
      );
    }
    if (s.kind === 'ellipse') {
      const x = s.w < 0 ? s.x + s.w : s.x;
      const y = s.h < 0 ? s.y + s.h : s.y;
      const w = Math.abs(s.w);
      const h = Math.abs(s.h);
      return (
        <ellipse
          key={s.id}
          {...commonPointer}
          cx={x + w / 2}
          cy={y + h / 2}
          rx={w / 2}
          ry={h / 2}
          fill={s.fill}
          stroke={s.stroke}
          strokeWidth={s.strokeWidth}
          strokeDasharray={isSel ? '6 4' : undefined}
        />
      );
    }
    return (
      <text
        key={s.id}
        {...commonPointer}
        x={s.x}
        y={s.y}
        fill={s.stroke}
        fontSize={s.fontSize}
        fontWeight={600}
        fontFamily="system-ui, sans-serif"
        textDecoration={isSel ? 'underline' : undefined}
      >
        {s.text}
      </text>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-100 dark:bg-slate-950"
      role="dialog"
      aria-modal="true"
      aria-label="Quadro Branco e Editor Vetorial SVG"
    >
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(
              [
                ['select', MousePointer2, 'Selecionar / Mover'],
                ['pen', PenTool, 'Caneta livre'],
                ['line', Minus, 'Linha'],
                ['arrow', ArrowUpRight, 'Seta'],
                ['rect', Square, 'Retângulo'],
                ['ellipse', Circle, 'Elipse'],
                ['text', Type, 'Texto'],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTool(id)}
                className={`p-1.5 rounded-md transition-colors ${
                  tool === id
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                }`}
                title={label}
                aria-label={label}
              >
                <Icon className="w-4 h-4" />
              </button>
            ))}
          </div>

          <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />

          {/* Stroke Colors */}
          <div className="flex items-center gap-1">
            {SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setStrokeColor(hex)}
                style={{ backgroundColor: hex }}
                className={`w-5 h-5 rounded-full border-2 transition-transform ${
                  strokeColor === hex
                    ? 'border-blue-500 scale-115'
                    : 'border-slate-300 dark:border-slate-600'
                }`}
                title={`Cor do traço ${hex}`}
              />
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 ml-1">
            <span>Preencher:</span>
            <input
              type="checkbox"
              checked={fillColor !== 'transparent'}
              onChange={(e) =>
                setFillColor(e.target.checked ? `${strokeColor}26` : 'transparent')
              }
              className="w-3.5 h-3.5 rounded accent-blue-600"
            />
          </label>

          <select
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            aria-label="Espessura do traço"
            className="h-8 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            <option value={1.5}>Fino (1.5px)</option>
            <option value={2.5}>Normal (2.5px)</option>
            <option value={4}>Médio (4px)</option>
            <option value={7}>Grosso (7px)</option>
          </select>

          <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />

          <button
            type="button"
            disabled={historyPast.length === 0}
            onClick={handleUndo}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            title="Desfazer (Ctrl+Z)"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={historyFuture.length === 0}
            onClick={handleRedo}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            title="Refazer (Ctrl+Y)"
          >
            <Redo2 className="w-4 h-4" />
          </button>

          {selectedId && (
            <button
              type="button"
              onClick={() => {
                commitShapes((prev) => prev.filter((s) => s.id !== selectedId));
                setSelectedId(null);
              }}
              className="p-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              title="Excluir elemento selecionado (Del)"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            className={`p-1.5 rounded-lg border text-xs ${
              showGrid
                ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500'
            }`}
            title="Mostrar grade"
          >
            <Grid className="w-4 h-4" />
          </button>

          <label className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={snapGrid}
              onChange={(e) => setSnapGrid(e.target.checked)}
              className="w-3.5 h-3.5 rounded accent-blue-600"
            />
            <span className="hidden md:inline">Alinhar</span>
          </label>

          <label className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={darkBoard}
              onChange={(e) => setDarkBoard(e.target.checked)}
              className="w-3.5 h-3.5 rounded accent-blue-600"
            />
            <span className="hidden md:inline">Fundo escuro</span>
          </label>

          <button
            type="button"
            disabled={shapes.length === 0}
            onClick={() => {
              commitShapes(() => []);
              setSelectedId(null);
            }}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 disabled:opacity-40"
            title="Limpar quadro"
          >
            <Eraser className="w-4 h-4" />
          </button>
        </div>

        {/* Save & Close */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={fileNameInput}
            onChange={(e) => setFileNameInput(e.target.value)}
            placeholder="nome_do_diagrama"
            className="w-40 h-8 px-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleExportPng()}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ImageDown className="w-3.5 h-3.5 text-amber-600" />
            <span>Salvar .PNG</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveSvg()}
            className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            title={
              canWriteDirect
                ? `Salvar .SVG direto em "${currentFolderLabel}"`
                : 'Baixar .SVG'
            }
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>Salvar .SVG</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Fechar quadro branco"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Canvas Viewport */}
      <div className="flex-1 overflow-auto p-4 sm:p-6 flex items-center justify-center">
        <div className="relative w-full max-w-[1200px] aspect-[1200/760] rounded-xl border border-slate-300 dark:border-slate-800 shadow-lg overflow-hidden">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
            onPointerDown={handleSvgPointerDown}
            onPointerMove={handleSvgPointerMove}
            onPointerUp={handleSvgPointerUp}
            className={`w-full h-full touch-none select-none ${
              darkBoard ? 'bg-slate-900' : 'bg-white'
            } ${tool === 'select' ? 'cursor-default' : tool === 'text' ? 'cursor-text' : 'cursor-crosshair'}`}
          >
            {showGrid && (
              <defs>
                <pattern
                  id="wb-grid"
                  width="20"
                  height="20"
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d="M 20 0 L 0 0 0 20"
                    fill="none"
                    stroke={darkBoard ? '#1e293b' : '#f1f5f9'}
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
            )}
            {showGrid && <rect width="100%" height="100%" fill="url(#wb-grid)" />}
            {shapes.map((s) => renderShapeSvg(s))}
            {draftShape && renderShapeSvg(draftShape, true)}
          </svg>

          {editingText && (
            <div
              style={{
                left: `${(editingText.x / CANVAS_W) * 100}%`,
                top: `${(editingText.y / CANVAS_H) * 100}%`,
              }}
              className="absolute -translate-y-1/2 z-20"
            >
              <input
                autoFocus
                type="text"
                value={editingText.value}
                onChange={(e) =>
                  setEditingText((prev) =>
                    prev ? { ...prev, value: e.target.value } : null
                  )
                }
                onBlur={commitTextBox}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitTextBox();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditingText(null);
                  }
                }}
                placeholder="Digite o texto e Enter..."
                className="px-2 py-1 text-sm font-semibold rounded border border-blue-500 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-lg focus:outline-none min-w-[180px]"
              />
            </div>
          )}
        </div>
      </div>

      {/* Footer status */}
      <footer className="px-5 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between shrink-0 tabular-nums">
        <span>
          Destino: {currentFolderLabel} · {shapes.length}{' '}
          {shapes.length === 1 ? 'elemento' : 'elementos'}
        </span>
        <span className="hidden sm:inline">
          Ctrl+Z / Ctrl+Y: desfazer/refazer · Del: apagar seleção
        </span>
      </footer>
    </div>
  );
}
