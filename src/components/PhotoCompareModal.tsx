import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Heart,
  Link2,
  Link2Off,
  Loader2,
  Maximize2,
  RotateCcw,
  Trash2,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { formatBytes, formatDate } from '../utils/fileHelpers';
import { resolveRenderableImageBlob } from '../utils/heicHelper';
import { revokePhotoThumbUrl } from '../utils/photoMedia';

interface PhotoCompareModalProps {
  entries: LocalEntry[];
  favorites: Set<string>;
  canWriteDirect: boolean;
  onToggleFavorite: (path: string) => void;
  onOpenFullViewer: (entry: LocalEntry, initialPanel?: 'none' | 'enhancer' | 'info') => void;
  onDeletePhoto?: (entry: LocalEntry) => Promise<void>;
  onClose: () => void;
}

interface LoadedCompareImage {
  url: string;
  width: number;
  height: number;
  loading: boolean;
  error?: string;
}

export function PhotoCompareModal({
  entries,
  favorites,
  canWriteDirect,
  onToggleFavorite,
  onOpenFullViewer,
  onDeletePhoto,
  onClose,
}: PhotoCompareModalProps) {
  const [items, setItems] = useState<LocalEntry[]>(() => entries.slice(0, 4));
  const [loadedMap, setLoadedMap] = useState<Record<string, LoadedCompareImage>>({});
  const [syncView, setSyncView] = useState(true);
  const [sharedZoom, setSharedZoom] = useState(1);
  const [sharedPan, setSharedPan] = useState({ x: 0, y: 0 });
  const [perZoom, setPerZoom] = useState<Record<string, number>>({});
  const [perPan, setPerPan] = useState<Record<string, { x: number; y: number }>>({});
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);

  const dragRef = useRef<{
    path: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Keep local items aligned if parent removes any deleted entries
  useEffect(() => {
    const valid = new Set(entries.map((e) => e.path));
    setItems((prev) => {
      const next = prev.filter((item) => valid.has(item.path));
      return next.length > 0 ? next : entries.slice(0, 4);
    });
  }, [entries]);

  // Close if fewer than 1 item left
  useEffect(() => {
    if (items.length === 0) onClose();
  }, [items.length, onClose]);

  // Decode high-resolution blobs for each compared photo
  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    for (const item of items) {
      setLoadedMap((prev) => {
        if (prev[item.path]?.url) return prev;
        return {
          ...prev,
          [item.path]: { url: '', width: 0, height: 0, loading: true },
        };
      });

      void resolveRenderableImageBlob(item)
        .then(async ({ blob }) => {
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          const dims = await new Promise<{ w: number; h: number }>((resolve) => {
            const img = new Image();
            img.onload = () =>
              resolve({ w: img.naturalWidth || img.width, h: img.naturalHeight || img.height });
            img.onerror = () => resolve({ w: 0, h: 0 });
            img.src = url;
          });
          if (cancelled) return;
          setLoadedMap((prev) => ({
            ...prev,
            [item.path]: {
              url,
              width: dims.w,
              height: dims.h,
              loading: false,
            },
          }));
        })
        .catch(() => {
          if (cancelled) return;
          setLoadedMap((prev) => ({
            ...prev,
            [item.path]: {
              url: '',
              width: 0,
              height: 0,
              loading: false,
              error: 'Não foi possível carregar esta foto.',
            },
          }));
        });
    }

    return () => {
      cancelled = true;
      for (const u of createdUrls) {
        revokePhotoThumbUrl(u);
      }
    };
  }, [items]);

  const resetAllViews = useCallback(() => {
    setSharedZoom(1);
    setSharedPan({ x: 0, y: 0 });
    setPerZoom({});
    setPerPan({});
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmDeletePath) {
          setConfirmDeletePath(null);
        } else {
          onClose();
        }
      } else if (e.key === '0') {
        e.preventDefault();
        resetAllViews();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setSharedZoom((z) => Math.min(6, +(z + 0.5).toFixed(2)));
      } else if (e.key === '-') {
        e.preventDefault();
        setSharedZoom((z) => {
          const next = Math.max(1, +(z - 0.5).toFixed(2));
          if (next <= 1) setSharedPan({ x: 0, y: 0 });
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeletePath, onClose, resetAllViews]);

  // Global drag handler for pan
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (syncView) {
        setSharedPan({ x: drag.origX + dx, y: drag.origY + dy });
      } else {
        setPerPan((prev) => ({
          ...prev,
          [drag.path]: { x: drag.origX + dx, y: drag.origY + dy },
        }));
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [syncView]);

  const handleWheelOnPane = useCallback(
    (path: string, deltaY: number) => {
      const step = deltaY < 0 ? 0.35 : -0.35;
      if (syncView) {
        setSharedZoom((prev) => {
          const next = Math.max(1, Math.min(6, +(prev + step).toFixed(2)));
          if (next <= 1) setSharedPan({ x: 0, y: 0 });
          return next;
        });
      } else {
        setPerZoom((prev) => {
          const cur = prev[path] ?? 1;
          const next = Math.max(1, Math.min(6, +(cur + step).toFixed(2)));
          if (next <= 1) {
            setPerPan((p) => ({ ...p, [path]: { x: 0, y: 0 } }));
          }
          return { ...prev, [path]: next };
        });
      }
    },
    [syncView]
  );

  // Identify highest resolution photo in comparison
  const bestPixels = items.reduce((max, item) => {
    const info = loadedMap[item.path];
    const px = info ? info.width * info.height : 0;
    return Math.max(max, px);
  }, 0);

  const gridClass =
    items.length <= 2
      ? 'grid-cols-1 md:grid-cols-2'
      : 'grid-cols-1 sm:grid-cols-2 grid-rows-2';

  return (
    <div
      className="fixed inset-0 z-[85] bg-[#050505] text-slate-100 flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Comparação lado a lado de fotos"
    >
      {/* Clean 3-zone darkroom top bar */}
      <header className="h-14 px-4 sm:px-6 border-b border-white/10 bg-black/85 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-white whitespace-nowrap shrink-0">
            Comparar fotos
          </h2>
          <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
            {items.length} selecionadas
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSyncView((v) => !v)}
            className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border whitespace-nowrap transition-colors ${
              syncView
                ? 'bg-blue-600/20 border-blue-500/60 text-blue-300'
                : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
            }`}
          >
            {syncView ? (
              <Link2 className="w-3.5 h-3.5" />
            ) : (
              <Link2Off className="w-3.5 h-3.5" />
            )}
            <span>{syncView ? 'Zoom sincronizado' : 'Zoom independente'}</span>
          </button>

          <div className="hidden sm:inline-flex items-center gap-1 bg-white/5 border border-white/10 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() =>
                setSharedZoom((z) => {
                  const next = Math.max(1, +(z - 0.5).toFixed(2));
                  if (next <= 1) setSharedPan({ x: 0, y: 0 });
                  return next;
                })
              }
              title="Diminuir zoom (-)"
              aria-label="Diminuir zoom"
              className="h-7 w-7 rounded-md hover:bg-white/10 flex items-center justify-center text-slate-300"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono tabular-nums px-1.5 text-slate-200 min-w-[44px] text-center">
              {Math.round(sharedZoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setSharedZoom((z) => Math.min(6, +(z + 0.5).toFixed(2)))}
              title="Aumentar zoom (+)"
              aria-label="Aumentar zoom"
              className="h-7 w-7 rounded-md hover:bg-white/10 flex items-center justify-center text-slate-300"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetAllViews}
              title="Ajustar todas (0)"
              aria-label="Resetar zoom"
              className="h-7 px-2 rounded-md hover:bg-white/10 text-[11px] text-slate-300 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Ajustar</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar comparação"
          className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <X className="w-4 h-4" />
          <span>Fechar</span>
        </button>
      </header>

      {/* Split Comparison Grid */}
      <div className={`flex-1 min-h-0 grid ${gridClass} gap-px bg-white/10`}>
        {items.map((entry) => {
          const info = loadedMap[entry.path];
          const isFav = favorites.has(entry.path);
          const zoom = syncView ? sharedZoom : (perZoom[entry.path] ?? 1);
          const pan = syncView ? sharedPan : (perPan[entry.path] ?? { x: 0, y: 0 });
          const pixels = info ? info.width * info.height : 0;
          const isHighestRes =
            items.length > 1 && bestPixels > 0 && pixels === bestPixels;
          const isConfirmingDel = confirmDeletePath === entry.path;

          return (
            <div
              key={entry.path}
              className="relative bg-[#09090b] flex flex-col min-h-0 overflow-hidden"
            >
              {/* Photo Viewport */}
              <div
                onWheel={(e) => {
                  e.preventDefault();
                  handleWheelOnPane(entry.path, e.deltaY);
                }}
                onDoubleClick={() => {
                  if (zoom > 1.05) {
                    resetAllViews();
                  } else if (syncView) {
                    setSharedZoom(2.2);
                  } else {
                    setPerZoom((prev) => ({ ...prev, [entry.path]: 2.2 }));
                  }
                }}
                onPointerDown={(e) => {
                  if (zoom <= 1.02 || e.button !== 0) return;
                  dragRef.current = {
                    path: entry.path,
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: pan.x,
                    origY: pan.y,
                  };
                }}
                className={`flex-1 min-h-0 relative overflow-hidden flex items-center justify-center p-3 ${
                  zoom > 1.02 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                }`}
              >
                {info?.loading || !info ? (
                  <div className="flex flex-col items-center gap-2 text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
                    <span className="text-xs">Carregando alta resolução...</span>
                  </div>
                ) : info.error ? (
                  <p className="text-xs text-rose-300">{info.error}</p>
                ) : (
                  <img
                    src={info.url}
                    alt={entry.name}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    style={{
                      transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                      transition: dragRef.current ? 'none' : 'transform 140ms ease-out',
                    }}
                    className="max-w-full max-h-full object-contain will-change-transform"
                  />
                )}
              </div>

              {/* Unboxed Metadata + Action Footer */}
              <div className="px-4 py-2.5 border-t border-white/10 bg-black/80 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <p
                      title={entry.name}
                      className="text-xs font-semibold text-white truncate"
                    >
                      {entry.name}
                    </p>
                    {isHighestRes && (
                      <span className="text-[11px] font-medium text-emerald-400 whitespace-nowrap shrink-0">
                        · Maior resolução
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 tabular-nums truncate mt-0.5">
                    {info && info.width > 0 ? `${info.width}×${info.height} · ` : ''}
                    {formatBytes(entry.size)} · {entry.extension.toUpperCase()} ·{' '}
                    {formatDate(entry.lastModified)}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {isConfirmingDel ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={deletingPath === entry.path}
                        onClick={async () => {
                          if (!onDeletePhoto) return;
                          setDeletingPath(entry.path);
                          try {
                            await onDeletePhoto(entry);
                            setConfirmDeletePath(null);
                            setItems((prev) =>
                              prev.filter((item) => item.path !== entry.path)
                            );
                          } finally {
                            setDeletingPath(null);
                          }
                        }}
                        className="h-7 px-2.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        {deletingPath === entry.path && (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        )}
                        <span>Confirmar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePath(null)}
                        className="h-7 px-2 rounded-md bg-white/10 hover:bg-white/15 text-[11px] text-slate-300"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(entry.path)}
                        title={isFav ? 'Remover dos favoritos' : 'Favoritar'}
                        aria-label={isFav ? 'Remover dos favoritos' : 'Favoritar'}
                        className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
                          isFav
                            ? 'text-rose-400 bg-rose-500/15'
                            : 'text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenFullViewer(entry, 'enhancer');
                        }}
                        title="Abrir no Estúdio de melhoria"
                        aria-label="Abrir no Estúdio de melhoria"
                        className="h-8 w-8 rounded-lg text-slate-300 hover:bg-white/10 flex items-center justify-center transition-colors"
                      >
                        <Wand2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenFullViewer(entry, 'none');
                        }}
                        title="Abrir em tela cheia"
                        aria-label="Abrir em tela cheia"
                        className="h-8 w-8 rounded-lg text-slate-300 hover:bg-white/10 flex items-center justify-center transition-colors"
                      >
                        <Maximize2 className="w-4 h-4" />
                      </button>
                      {onDeletePhoto && canWriteDirect && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePath(entry.path)}
                          title="Excluir esta foto"
                          aria-label="Excluir esta foto"
                          className="h-8 w-8 rounded-lg text-rose-400 hover:bg-rose-500/20 flex items-center justify-center transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
