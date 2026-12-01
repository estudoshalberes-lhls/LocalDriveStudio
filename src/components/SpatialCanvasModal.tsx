import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ExternalLink,
  FolderOpen,
  LayoutGrid,
  Maximize2,
  MousePointer2,
  Plus,
  Search,
  StickyNote,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { readEntryFile } from '../services/fileSystem';
import { loadSpatialBoard, saveSpatialBoard } from '../services/storage';
import type {
  LocalEntry,
  SpatialBoardCard,
  SpatialBoardEdge,
  SpatialBoardNote,
  SpatialBoardState,
} from '../types/files';
import { formatBytes, isImageExtension } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface SpatialCanvasModalProps {
  workspaceKey: string;
  rootName: string;
  currentPath: string;
  allEntries: LocalEntry[];
  canMutate: boolean;
  onClose: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onNavigateFolder: (folderPath: string) => void;
  onDeleteEntry?: (entry: LocalEntry) => void;
}

const NOTE_PALETTE: Record<
  SpatialBoardNote['color'],
  { label: string; cardClass: string; swatch: string }
> = {
  amber: {
    label: 'Amarelo',
    cardClass:
      'bg-amber-50/95 dark:bg-amber-950/85 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100',
    swatch: '#f59e0b',
  },
  blue: {
    label: 'Azul',
    cardClass:
      'bg-blue-50/95 dark:bg-blue-950/85 border-blue-300 dark:border-blue-700 text-blue-950 dark:text-blue-100',
    swatch: '#2563eb',
  },
  emerald: {
    label: 'Verde',
    cardClass:
      'bg-emerald-50/95 dark:bg-emerald-950/85 border-emerald-300 dark:border-emerald-700 text-emerald-950 dark:text-emerald-100',
    swatch: '#10b981',
  },
  rose: {
    label: 'Rosa',
    cardClass:
      'bg-rose-50/95 dark:bg-rose-950/85 border-rose-300 dark:border-rose-700 text-rose-950 dark:text-rose-100',
    swatch: '#f43f5e',
  },
  slate: {
    label: 'Neutro',
    cardClass:
      'bg-white/95 dark:bg-slate-900/95 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100',
    swatch: '#64748b',
  },
};

const DEFAULT_BOARD: SpatialBoardState = {
  cards: [],
  notes: [],
  edges: [],
  viewport: { x: 80, y: 60, zoom: 1 },
  updatedAt: 0,
};

export function SpatialCanvasModal({
  workspaceKey,
  rootName,
  currentPath,
  allEntries,
  canMutate,
  onClose,
  onOpenEntry,
  onNavigateFolder,
  onDeleteEntry,
}: SpatialCanvasModalProps) {
  const [board, setBoard] = useState<SpatialBoardState>(DEFAULT_BOARD);
  const [hydrated, setHydrated] = useState(false);
  const [tool, setTool] = useState<'move' | 'connect'>('move');
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(true);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerOnlyCurrentFolder, setPickerOnlyCurrentFolder] = useState(true);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

  const canvasRef = useRef<HTMLDivElement>(null);
  const thumbUrlsRef = useRef<Record<string, string>>({});
  thumbUrlsRef.current = thumbUrls;

  const dragRef = useRef<
    | {
        mode: 'pan';
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
      }
    | {
        mode: 'card' | 'note';
        id: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
      }
    | null
  >(null);

  const entriesByPath = useMemo(() => {
    const map = new Map<string, LocalEntry>();
    for (const e of allEntries) map.set(e.path, e);
    return map;
  }, [allEntries]);

  useEffect(() => {
    let cancelled = false;
    setHydrated(false);
    void loadSpatialBoard(workspaceKey).then((loaded) => {
      if (cancelled) return;
      setBoard(loaded ?? DEFAULT_BOARD);
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceKey]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      void saveSpatialBoard(workspaceKey, board);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [board, hydrated, workspaceKey]);

  // Load real image thumbnails for image cards on the board
  useEffect(() => {
    let cancelled = false;
    const loadMissing = async () => {
      for (const card of board.cards) {
        if (thumbUrlsRef.current[card.entryPath]) continue;
        if (!isImageExtension(card.extension)) continue;
        const entry = entriesByPath.get(card.entryPath);
        if (!entry || entry.kind !== 'file') continue;
        try {
          const file = await readEntryFile(entry);
          if (cancelled) return;
          const url = URL.createObjectURL(file);
          setThumbUrls((prev) => {
            if (prev[card.entryPath]) {
              URL.revokeObjectURL(url);
              return prev;
            }
            return { ...prev, [card.entryPath]: url };
          });
        } catch {
          // Fallback to icon when entry unavailable
        }
      }
    };
    void loadMissing();
    return () => {
      cancelled = true;
    };
  }, [board.cards, entriesByPath]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(thumbUrlsRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (connectFromId) {
          setConnectFromId(null);
          setTool('move');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [connectFromId, onClose]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;

      if (drag.mode === 'pan') {
        setBoard((prev) => ({
          ...prev,
          viewport: {
            ...prev.viewport,
            x: drag.origX + dx,
            y: drag.origY + dy,
          },
        }));
      } else if (drag.mode === 'card') {
        setBoard((prev) => {
          const z = prev.viewport.zoom || 1;
          return {
            ...prev,
            cards: prev.cards.map((c) =>
              c.id === drag.id
                ? { ...c, x: drag.origX + dx / z, y: drag.origY + dy / z }
                : c
            ),
          };
        });
      } else {
        setBoard((prev) => {
          const z = prev.viewport.zoom || 1;
          return {
            ...prev,
            notes: prev.notes.map((n) =>
              n.id === drag.id
                ? { ...n, x: drag.origX + dx / z, y: drag.origY + dy / z }
                : n
            ),
          };
        });
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const boardCardPathSet = useMemo(
    () => new Set(board.cards.map((c) => c.entryPath)),
    [board.cards]
  );

  const pickerEntries = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return allEntries
      .filter((e) => {
        if (pickerOnlyCurrentFolder && e.parentPath !== currentPath) return false;
        if (q && !e.name.toLowerCase().includes(q) && !e.path.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .slice(0, 120);
  }, [allEntries, currentPath, pickerOnlyCurrentFolder, pickerQuery]);

  const addEntryToBoard = useCallback(
    (entry: LocalEntry) => {
      setBoard((prev) => {
        if (prev.cards.some((c) => c.entryPath === entry.path)) return prev;
        const idx = prev.cards.length;
        const col = idx % 4;
        const row = Math.floor(idx / 4);
        const card: SpatialBoardCard = {
          id: `card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          entryPath: entry.path,
          entryName: entry.name,
          parentPath: entry.parentPath,
          kind: entry.kind,
          extension: entry.extension,
          x: 60 + col * 270,
          y: 60 + row * 210,
          width: 236,
        };
        return { ...prev, cards: [...prev.cards, card] };
      });
    },
    []
  );

  const addCurrentFolderBatch = () => {
    const candidates = pickerEntries.filter((e) => !boardCardPathSet.has(e.path)).slice(0, 16);
    if (candidates.length === 0) return;
    setBoard((prev) => {
      const nextCards = [...prev.cards];
      for (const entry of candidates) {
        if (nextCards.some((c) => c.entryPath === entry.path)) continue;
        const idx = nextCards.length;
        const col = idx % 4;
        const row = Math.floor(idx / 4);
        nextCards.push({
          id: `card-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          entryPath: entry.path,
          entryName: entry.name,
          parentPath: entry.parentPath,
          kind: entry.kind,
          extension: entry.extension,
          x: 60 + col * 270,
          y: 60 + row * 210,
          width: 236,
        });
      }
      return { ...prev, cards: nextCards };
    });
  };

  const addNoteToBoard = () => {
    setBoard((prev) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      const cx = rect
        ? (rect.width / 2 - prev.viewport.x) / prev.viewport.zoom - 115
        : 120;
      const cy = rect
        ? (rect.height / 2 - prev.viewport.y) / prev.viewport.zoom - 75
        : 120;
      const note: SpatialBoardNote = {
        id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: 'Bloco / etapa',
        text: 'Escreva observações, tarefas ou etapas do projeto...',
        x: Math.round(cx),
        y: Math.round(cy),
        width: 230,
        height: 148,
        color: 'amber',
      };
      return { ...prev, notes: [...prev.notes, note] };
    });
  };

  const handleConnectClick = (nodeId: string) => {
    if (tool !== 'connect') return;
    if (!connectFromId) {
      setConnectFromId(nodeId);
      return;
    }
    if (connectFromId === nodeId) {
      setConnectFromId(null);
      return;
    }
    setBoard((prev) => {
      const exists = prev.edges.some(
        (ed) =>
          (ed.fromId === connectFromId && ed.toId === nodeId) ||
          (ed.fromId === nodeId && ed.toId === connectFromId)
      );
      if (exists) return prev;
      const edge: SpatialBoardEdge = {
        id: `edge-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        fromId: connectFromId,
        toId: nodeId,
      };
      return { ...prev, edges: [...prev.edges, edge] };
    });
    setConnectFromId(null);
    setTool('move');
  };

  const nodeGeometryMap = useMemo(() => {
    const map = new Map<string, { cx: number; cy: number }>();
    for (const c of board.cards) {
      map.set(c.id, { cx: c.x + c.width / 2, cy: c.y + 72 });
    }
    for (const n of board.notes) {
      map.set(n.id, { cx: n.x + n.width / 2, cy: n.y + n.height / 2 });
    }
    return map;
  }, [board.cards, board.notes]);

  const handleFitView = () => {
    const pts: { x: number; y: number }[] = [
      ...board.cards.map((c) => ({ x: c.x, y: c.y })),
      ...board.notes.map((n) => ({ x: n.x, y: n.y })),
    ];
    if (pts.length === 0) {
      setBoard((prev) => ({ ...prev, viewport: { x: 80, y: 60, zoom: 1 } }));
      return;
    }
    const minX = Math.min(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    setBoard((prev) => ({
      ...prev,
      viewport: { x: 64 - minX * 0.9, y: 64 - minY * 0.9, zoom: 0.9 },
    }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-100 dark:bg-slate-950"
      role="dialog"
      aria-modal="true"
      aria-label="Mesa infinita visual de projetos"
    >
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-indigo-600/10 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <LayoutGrid className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Mesa Infinita Visual — {rootName}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {board.cards.length} arquivos · {board.notes.length} notas ·{' '}
              {board.edges.length} conexões (salvo automaticamente)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => {
                setTool('move');
                setConnectFromId(null);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tool === 'move'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <MousePointer2 className="w-3.5 h-3.5" />
              <span>Mover / pan</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTool((t) => (t === 'connect' ? 'move' : 'connect'));
                setConnectFromId(null);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tool === 'connect'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
              title="Clique em dois cartões ou notas para ligá-los com uma seta"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>{connectFromId ? 'Escolha destino...' : 'Conectar'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={addNoteToBoard}
            className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <StickyNote className="w-3.5 h-3.5 text-amber-500" />
            <span>Nova nota</span>
          </button>

          <button
            type="button"
            onClick={() => setPickerOpen((o) => !o)}
            className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              pickerOpen
                ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Arquivos do HD</span>
          </button>

          <div className="flex items-center gap-1 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 px-1 h-8">
            <button
              type="button"
              onClick={() =>
                setBoard((prev) => ({
                  ...prev,
                  viewport: {
                    ...prev.viewport,
                    zoom: Math.max(0.35, Number((prev.viewport.zoom - 0.15).toFixed(2))),
                  },
                }))
              }
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              title="Reduzir zoom"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="w-11 text-center text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-200">
              {Math.round(board.viewport.zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() =>
                setBoard((prev) => ({
                  ...prev,
                  viewport: {
                    ...prev.viewport,
                    zoom: Math.min(2, Number((prev.viewport.zoom + 0.15).toFixed(2))),
                  },
                }))
              }
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              title="Ampliar zoom"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitView}
              className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              title="Centralizar itens"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            title="Fechar mesa (Esc)"
            aria-label="Fechar mesa"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Collapsible HD File Picker Sidebar */}
        {pickerOpen && (
          <aside className="w-72 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col shrink-0">
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Buscar arquivo para colocar na mesa..."
                  className="w-full h-8 pl-8 pr-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pickerOnlyCurrentFolder}
                    onChange={(e) => setPickerOnlyCurrentFolder(e.target.checked)}
                    className="w-3.5 h-3.5 rounded accent-blue-600"
                  />
                  <span>Só pasta atual</span>
                </label>
                <button
                  type="button"
                  onClick={addCurrentFolderBatch}
                  className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                >
                  Adicionar visíveis
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {pickerEntries.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                  Nenhum arquivo corresponde à busca.
                </p>
              ) : (
                pickerEntries.map((item) => {
                  const alreadyOnBoard = boardCardPathSet.has(item.path);
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => addEntryToBoard(item)}
                      disabled={alreadyOnBoard}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 disabled:opacity-50 transition-colors"
                    >
                      <FileTypeIcon
                        category={item.category}
                        extension={item.extension}
                        className="w-4 h-4 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          {item.name}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate tabular-nums">
                          {item.kind === 'directory'
                            ? 'Pasta'
                            : formatBytes(item.size)}
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 shrink-0">
                        {alreadyOnBoard ? 'Na mesa' : '+'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {/* Infinite Pan & Zoom Canvas */}
        <div
          ref={canvasRef}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.1 : -0.1;
            setBoard((prev) => ({
              ...prev,
              viewport: {
                ...prev.viewport,
                zoom: Math.max(
                  0.35,
                  Math.min(2, Number((prev.viewport.zoom + delta).toFixed(2)))
                ),
              },
            }));
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const target = e.target as HTMLElement;
            if (target.closest('[data-board-item="true"]')) return;
            dragRef.current = {
              mode: 'pan',
              startClientX: e.clientX,
              startClientY: e.clientY,
              origX: board.viewport.x,
              origY: board.viewport.y,
            };
          }}
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(148,163,184,0.32) 1px, transparent 1px)',
            backgroundSize: `${24 * board.viewport.zoom}px ${24 * board.viewport.zoom}px`,
            backgroundPosition: `${board.viewport.x}px ${board.viewport.y}px`,
          }}
          className={`relative flex-1 overflow-hidden select-none ${
            tool === 'connect' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
          }`}
        >
          {board.cards.length === 0 && board.notes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
              <div className="max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 p-6 shadow-sm backdrop-blur-xs">
                <LayoutGrid className="w-8 h-8 text-indigo-600 dark:text-indigo-400 mx-auto mb-3" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Monte sua mesa infinita visual
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Escolha arquivos reais na barra à esquerda, crie notas de
                  etapa e conecte referências com setas. Arraste o fundo para
                  mover a mesa e use os botões de zoom quando precisar de espaço.
                </p>
              </div>
            </div>
          )}

          {/* Transformed World Layer */}
          <div
            style={{
              transform: `translate(${board.viewport.x}px, ${board.viewport.y}px) scale(${board.viewport.zoom})`,
              transformOrigin: '0 0',
            }}
            className="absolute inset-0 pointer-events-none"
          >
            {/* Dynamic SVG Connection Arrows */}
            <svg
              className="overflow-visible absolute top-0 left-0 w-1 h-1 pointer-events-auto"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="spatial-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#3b82f6" />
                </marker>
              </defs>
              {board.edges.map((edge) => {
                const from = nodeGeometryMap.get(edge.fromId);
                const to = nodeGeometryMap.get(edge.toId);
                if (!from || !to) return null;
                const midX = (from.cx + to.cx) / 2;
                const pathD = `M ${from.cx} ${from.cy} C ${midX} ${from.cy}, ${midX} ${to.cy}, ${to.cx} ${to.cy}`;
                return (
                  <g
                    key={edge.id}
                    className="cursor-pointer group"
                    onClick={(e) => {
                      e.stopPropagation();
                      setBoard((prev) => ({
                        ...prev,
                        edges: prev.edges.filter((ed) => ed.id !== edge.id),
                      }));
                    }}
                  >
                    <path d={pathD} fill="none" stroke="transparent" strokeWidth={14} />
                    <path
                      d={pathD}
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth={2.5}
                      strokeOpacity={0.75}
                      markerEnd="url(#spatial-arrow)"
                      className="group-hover:stroke-red-500 transition-colors"
                    />
                  </g>
                );
              })}
            </svg>

            {/* Sticky Notes */}
            {board.notes.map((note) => {
              const palette = NOTE_PALETTE[note.color] ?? NOTE_PALETTE.amber;
              const isConnectingSource = connectFromId === note.id;
              return (
                <div
                  key={note.id}
                  data-board-item="true"
                  onPointerDown={(e) => {
                    if (tool === 'connect') {
                      e.stopPropagation();
                      handleConnectClick(note.id);
                      return;
                    }
                    const target = e.target as HTMLElement;
                    if (
                      target.tagName === 'INPUT' ||
                      target.tagName === 'TEXTAREA' ||
                      target.closest('button')
                    ) {
                      return;
                    }
                    e.stopPropagation();
                    dragRef.current = {
                      mode: 'note',
                      id: note.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: note.x,
                      origY: note.y,
                    };
                  }}
                  style={{
                    left: note.x,
                    top: note.y,
                    width: note.width,
                    minHeight: note.height,
                  }}
                  className={`pointer-events-auto absolute rounded-2xl border p-3 shadow-md flex flex-col gap-2 cursor-move ${palette.cardClass} ${
                    isConnectingSource ? 'ring-2 ring-blue-600' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <input
                      type="text"
                      value={note.title}
                      onChange={(e) =>
                        setBoard((prev) => ({
                          ...prev,
                          notes: prev.notes.map((n) =>
                            n.id === note.id ? { ...n, title: e.target.value } : n
                          ),
                        }))
                      }
                      className="flex-1 min-w-0 bg-transparent text-xs font-semibold focus:outline-none"
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      {(Object.keys(NOTE_PALETTE) as SpatialBoardNote['color'][]).map(
                        (clr) => (
                          <button
                            key={clr}
                            type="button"
                            onClick={() =>
                              setBoard((prev) => ({
                                ...prev,
                                notes: prev.notes.map((n) =>
                                  n.id === note.id ? { ...n, color: clr } : n
                                ),
                              }))
                            }
                            style={{ backgroundColor: NOTE_PALETTE[clr].swatch }}
                            className={`w-2.5 h-2.5 rounded-full ${
                              note.color === clr ? 'ring-2 ring-slate-900 dark:ring-white' : ''
                            }`}
                            title={NOTE_PALETTE[clr].label}
                            aria-label={`Cor ${NOTE_PALETTE[clr].label}`}
                          />
                        )
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setBoard((prev) => ({
                            ...prev,
                            notes: prev.notes.filter((n) => n.id !== note.id),
                            edges: prev.edges.filter(
                              (ed) => ed.fromId !== note.id && ed.toId !== note.id
                            ),
                          }))
                        }
                        className="p-0.5 rounded opacity-70 hover:opacity-100 hover:text-red-600"
                        title="Remover nota"
                        aria-label="Remover nota"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    value={note.text}
                    onChange={(e) =>
                      setBoard((prev) => ({
                        ...prev,
                        notes: prev.notes.map((n) =>
                          n.id === note.id ? { ...n, text: e.target.value } : n
                        ),
                      }))
                    }
                    rows={4}
                    className="w-full flex-1 bg-transparent text-xs resize-none leading-relaxed focus:outline-none select-text"
                  />
                </div>
              );
            })}

            {/* Real File Cards */}
            {board.cards.map((card) => {
              const liveEntry = entriesByPath.get(card.entryPath);
              const thumb = thumbUrls[card.entryPath];
              const isConnectingSource = connectFromId === card.id;

              return (
                <div
                  key={card.id}
                  data-board-item="true"
                  onDoubleClick={() => {
                    if (liveEntry) {
                      onClose();
                      onOpenEntry(liveEntry);
                    }
                  }}
                  onPointerDown={(e) => {
                    if (tool === 'connect') {
                      e.stopPropagation();
                      handleConnectClick(card.id);
                      return;
                    }
                    const target = e.target as HTMLElement;
                    if (
                      target.tagName === 'INPUT' ||
                      target.closest('button')
                    ) {
                      return;
                    }
                    e.stopPropagation();
                    dragRef.current = {
                      mode: 'card',
                      id: card.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: card.x,
                      origY: card.y,
                    };
                  }}
                  style={{ left: card.x, top: card.y, width: card.width }}
                  className={`pointer-events-auto absolute rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg overflow-hidden cursor-move ${
                    isConnectingSource ? 'ring-2 ring-blue-600' : ''
                  }`}
                >
                  {thumb ? (
                    <div className="h-28 w-full bg-slate-100 dark:bg-slate-950 overflow-hidden border-b border-slate-200 dark:border-slate-800">
                      <img
                        src={thumb}
                        alt={card.entryName}
                        draggable={false}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : null}

                  <div className="p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileTypeIcon
                          category={liveEntry?.category ?? 'other'}
                          extension={card.extension}
                          className="w-4 h-4 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {card.entryName}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate tabular-nums">
                            {card.parentPath || rootName}
                            {liveEntry && liveEntry.kind === 'file'
                              ? ` · ${formatBytes(liveEntry.size)}`
                              : ''}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setBoard((prev) => ({
                            ...prev,
                            cards: prev.cards.filter((c) => c.id !== card.id),
                            edges: prev.edges.filter(
                              (ed) => ed.fromId !== card.id && ed.toId !== card.id
                            ),
                          }))
                        }
                        className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        title="Remover da mesa (mantém no HD)"
                        aria-label={`Remover ${card.entryName} da mesa`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <input
                      type="text"
                      value={card.note ?? ''}
                      onChange={(e) =>
                        setBoard((prev) => ({
                          ...prev,
                          cards: prev.cards.map((c) =>
                            c.id === card.id ? { ...c, note: e.target.value } : c
                          ),
                        }))
                      }
                      placeholder="Anotação rápida..."
                      className="w-full h-7 px-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500 select-text"
                    />

                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <div className="flex items-center gap-1">
                        {liveEntry ? (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenEntry(liveEntry);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Abrir</span>
                          </button>
                        ) : (
                          <span className="text-[10px] text-amber-600 dark:text-amber-400">
                            Não encontrado no HD
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateFolder(card.parentPath);
                          }}
                          className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                          title="Ir para pasta"
                        >
                          <FolderOpen className="w-3 h-3" />
                        </button>
                      </div>

                      {canMutate && liveEntry && onDeleteEntry && (
                        <button
                          type="button"
                          onClick={() => onDeleteEntry(liveEntry)}
                          className="p-1 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          title="Excluir arquivo do HD"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
