import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  Info,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
} from '../services/fileSystem';
import { sanitizeFileMetadata } from '../services/privacySanitizer';
import type { LocalEntry } from '../types/files';
import { parseJpegExif, type ExifMetadata } from '../utils/exifTools';
import { formatBytes, formatDate } from '../utils/fileHelpers';
import { resolveRenderableImageBlob } from '../utils/heicHelper';
import {
  buildPhotoThumbnail,
  drawImageHistogram,
  formatAspectRatioLabel,
  revokePhotoThumbUrl,
  type PhotoThumbData,
} from '../utils/photoMedia';
import { FluidPhotoViewer } from './PhotoLibrary';

interface PhotoTriageMeta {
  rating: number; // 0-5
  color?: 'green' | 'amber' | 'red' | 'blue' | null;
}

interface PhotoGalleryLightboxModalProps {
  workspaceKey: string;
  images: LocalEntry[];
  initialPath?: string;
  canWriteDirect: boolean;
  onClose: () => void;
  onSaveCleanImage: (
    fileName: string,
    blob: Blob,
    parentPath?: string
  ) => Promise<void>;
  onNotify?: (toast: {
    type: 'success' | 'error' | 'info' | 'warning';
    title: string;
    description?: string;
  }) => void;
}

const TRIAGE_STORAGE_PREFIX = 'localdrive_photo_triage_v1::';

const COLOR_DOTS: Array<{
  id: 'green' | 'amber' | 'red' | 'blue';
  label: string;
  cls: string;
}> = [
  { id: 'green', label: 'Aprovada', cls: 'bg-emerald-500' },
  { id: 'amber', label: 'Revisar', cls: 'bg-amber-500' },
  { id: 'red', label: 'Descartar', cls: 'bg-red-500' },
  { id: 'blue', label: 'Destaque', cls: 'bg-blue-500' },
];

export function PhotoGalleryLightboxModal({
  workspaceKey,
  images,
  initialPath,
  canWriteDirect,
  onClose,
  onSaveCleanImage,
  onNotify,
}: PhotoGalleryLightboxModalProps) {
  const [triageMap, setTriageMap] = useState<Record<string, PhotoTriageMeta>>(
    () => {
      try {
        const raw = localStorage.getItem(
          `${TRIAGE_STORAGE_PREFIX}${workspaceKey}`
        );
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {};
      }
    }
  );
  const [minStarFilter, setMinStarFilter] = useState(0);

  const filteredImages = useMemo(() => {
    if (minStarFilter === 0) return images;
    return images.filter(
      (img) => (triageMap[img.path]?.rating ?? 0) >= minStarFilter
    );
  }, [images, minStarFilter, triageMap]);

  const [activeIdx, setActiveIdx] = useState(() => {
    if (!initialPath) return 0;
    const found = images.findIndex((i) => i.path === initialPath);
    return found >= 0 ? found : 0;
  });

  const safeIdx = Math.min(activeIdx, Math.max(0, filteredImages.length - 1));
  const current = filteredImages[safeIdx] ?? null;

  const [mainUrl, setMainUrl] = useState<string | null>(null);
  const [compareIdx, setCompareIdx] = useState<number | null>(null);
  const [compareUrl, setCompareUrl] = useState<string | null>(null);
  const [splitPos, setSplitPos] = useState(50);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDraggingPan, setIsDraggingPan] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showExif, setShowExif] = useState(true);
  const [exif, setExif] = useState<ExifMetadata | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [slideshow, setSlideshow] = useState(false);
  const [strippingExif, setStrippingExif] = useState(false);
  const [enhanceStudioOpen, setEnhanceStudioOpen] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, PhotoThumbData>>({});
  const thumbsRef = useRef<Record<string, PhotoThumbData>>({});
  const loadingThumbsRef = useRef<Set<string>>(new Set());

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const mainImgRef = useRef<HTMLImageElement | null>(null);
  const histogramCanvasRef = useRef<HTMLCanvasElement>(null);
  const activeThumbRef = useRef<HTMLButtonElement>(null);
  const draggingPanRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const persistTriage = useCallback(
    (next: Record<string, PhotoTriageMeta>) => {
      setTriageMap(next);
      try {
        localStorage.setItem(
          `${TRIAGE_STORAGE_PREFIX}${workspaceKey}`,
          JSON.stringify(next)
        );
      } catch {
        // Ignore storage error
      }
    },
    [workspaceKey]
  );

  const setRating = useCallback(
    (path: string, rating: number) => {
      const prev = triageMap[path] ?? { rating: 0 };
      const nextVal = prev.rating === rating ? 0 : rating;
      persistTriage({ ...triageMap, [path]: { ...prev, rating: nextVal } });
    },
    [persistTriage, triageMap]
  );

  const setColor = useCallback(
    (path: string, color: 'green' | 'amber' | 'red' | 'blue') => {
      const prev = triageMap[path] ?? { rating: 0 };
      const nextColor = prev.color === color ? null : color;
      persistTriage({ ...triageMap, [path]: { ...prev, color: nextColor } });
    },
    [persistTriage, triageMap]
  );

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const zoomTowardPoint = useCallback(
    (nextZoomRaw: number, clientX?: number, clientY?: number) => {
      const nextZoom = Math.max(1, Math.min(6, Math.round(nextZoomRaw * 100) / 100));
      if (nextZoom <= 1.001) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }
      if (clientX !== undefined && clientY !== undefined && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect();
        const cx = clientX - (rect.left + rect.width / 2);
        const cy = clientY - (rect.top + rect.height / 2);
        setZoom((prevZoom) => {
          const factor = nextZoom / Math.max(0.01, prevZoom);
          setPan((prevPan) => ({
            x: Math.round(cx - (cx - prevPan.x) * factor),
            y: Math.round(cy - (cy - prevPan.y) * factor),
          }));
          return nextZoom;
        });
      } else {
        setZoom(nextZoom);
      }
    },
    []
  );

  // Load main image (including HEIC) + EXIF
  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    let objUrl: string | null = null;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
    setExif(null);
    setDims(null);

    void (async () => {
      try {
        const { blob } = await resolveRenderableImageBlob(current);
        if (cancelled) return;
        objUrl = URL.createObjectURL(blob);
        setMainUrl(objUrl);

        if (
          current.extension.toLowerCase() === 'jpg' ||
          current.extension.toLowerCase() === 'jpeg'
        ) {
          const ab = await readEntryAsArrayBuffer(current);
          if (!cancelled) {
            setExif(parseJpegExif(ab));
          }
        }
      } catch {
        // Ignore load errors
      }
    })();

    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [current]);

  // Load compare image
  const compareEntry =
    compareIdx !== null && filteredImages[compareIdx]
      ? filteredImages[compareIdx]
      : null;

  useEffect(() => {
    if (!compareEntry) {
      setCompareUrl(null);
      return;
    }
    let cancelled = false;
    let objUrl: string | null = null;
    void (async () => {
      try {
        const { blob } = await resolveRenderableImageBlob(compareEntry);
        if (cancelled) return;
        objUrl = URL.createObjectURL(blob);
        setCompareUrl(objUrl);
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [compareEntry]);

  // Auto-center active thumbnail in bottom filmstrip
  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [safeIdx]);

  // Lazy load lightweight downscaled filmstrip thumbnails
  useEffect(() => {
    let cancelled = false;
    const windowItems = filteredImages.slice(
      Math.max(0, safeIdx - 10),
      Math.min(filteredImages.length, safeIdx + 14)
    );
    void (async () => {
      for (const item of windowItems) {
        if (
          cancelled ||
          thumbsRef.current[item.path] ||
          loadingThumbsRef.current.has(item.path)
        ) {
          continue;
        }
        loadingThumbsRef.current.add(item.path);
        try {
          const data = await buildPhotoThumbnail(item, 180);
          if (cancelled) {
            revokePhotoThumbUrl(data.url);
            return;
          }
          thumbsRef.current[item.path] = data;
          setThumbs((prev) => ({ ...prev, [item.path]: data }));
        } catch {
          // ignore
        } finally {
          loadingThumbsRef.current.delete(item.path);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filteredImages, safeIdx]);

  useEffect(() => {
    return () => {
      Object.values(thumbsRef.current).forEach((t) => {
        revokePhotoThumbUrl(t.url);
      });
      thumbsRef.current = {};
      loadingThumbsRef.current.clear();
    };
  }, []);

  // Draw histogram when sidebar opens or image loads
  useEffect(() => {
    if (!showExif || !mainImgRef.current || !histogramCanvasRef.current || !dims) {
      return;
    }
    drawImageHistogram(mainImgRef.current, histogramCanvasRef.current);
  }, [dims, mainUrl, showExif]);

  // Pointer drag for pan when zoomed
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingPanRef.current) return;
      const dx = e.clientX - draggingPanRef.current.startX;
      const dy = e.clientY - draggingPanRef.current.startY;
      setPan({
        x: draggingPanRef.current.origX + dx,
        y: draggingPanRef.current.origY + dy,
      });
    };
    const onUp = () => {
      draggingPanRef.current = null;
      setIsDraggingPan(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  // Keep fullscreen state synced
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Slideshow timer
  useEffect(() => {
    if (!slideshow || filteredImages.length <= 1) return;
    const t = window.setInterval(() => {
      setActiveIdx((i) => (i + 1) % filteredImages.length);
    }, 3500);
    return () => window.clearInterval(t);
  }, [slideshow, filteredImages.length]);

  // Keyboard navigation
  useEffect(() => {
    if (enhanceStudioOpen) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveIdx((i) =>
          filteredImages.length > 0 ? (i + 1) % filteredImages.length : 0
        );
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveIdx((i) =>
          filteredImages.length > 0
            ? (i - 1 + filteredImages.length) % filteredImages.length
            : 0
        );
      } else if (e.key === ' ') {
        e.preventDefault();
        setSlideshow((s) => !s);
      } else if (e.key === 'i' || e.key === 'I') {
        setShowExif((s) => !s);
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        setRotation((r) => (e.shiftKey ? (r + 270) % 360 : (r + 90) % 360));
      } else if (e.key === '0') {
        e.preventDefault();
        resetView();
      } else if (e.key === 'c' || e.key === 'C') {
        setCompareIdx((prev) =>
          prev !== null
            ? null
            : filteredImages.length > 1
              ? (safeIdx + 1) % filteredImages.length
              : null
        );
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomTowardPoint(zoom + 0.35);
      } else if (e.key === '-') {
        e.preventDefault();
        zoomTowardPoint(zoom - 0.35);
      } else if (/^[1-5]$/.test(e.key) && current) {
        setRating(current.path, Number(e.key));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    current,
    enhanceStudioOpen,
    filteredImages.length,
    onClose,
    resetView,
    safeIdx,
    setRating,
    zoom,
    zoomTowardPoint,
  ]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && rootRef.current) {
        await rootRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  };

  const handleDownloadOriginal = async () => {
    if (!current) return;
    try {
      const { blob } = await resolveRenderableImageBlob(current);
      downloadBlobAsFile(blob, current.name);
      onNotify?.({
        type: 'success',
        title: 'Foto baixada',
        description: current.name,
      });
    } catch {
      onNotify?.({
        type: 'error',
        title: 'Não foi possível baixar a imagem',
      });
    }
  };

  const handleStripExifCopy = async () => {
    if (!current) return;
    setStrippingExif(true);
    try {
      const res = await sanitizeFileMetadata(current, { stripAll: true });
      const dot = current.name.lastIndexOf('.');
      const cleanName =
        dot > 0
          ? `${current.name.slice(0, dot)}_sem_exif${current.name.slice(dot)}`
          : `${current.name}_sem_exif`;
      await onSaveCleanImage(cleanName, res.blob, current.parentPath);
      onNotify?.({
        type: 'success',
        title: 'Metadados EXIF/GPS removidos',
        description: canWriteDirect
          ? `"${cleanName}" salva na pasta original.`
          : `"${cleanName}" baixada com segurança.`,
      });
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Falha ao remover EXIF',
        description: err instanceof Error ? err.message : 'Erro inesperado.',
      });
    } finally {
      setStrippingExif(false);
    }
  };

  const currentTriage = current ? triageMap[current.path] : undefined;
  const aspectLabel = dims ? formatAspectRatioLabel(dims.w, dims.h) : '';
  const fallbackThumb = current ? thumbs[current.path]?.url : undefined;

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 bg-[#050505] text-slate-100 flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Galeria de fotos profissional"
    >
      {/* Top Toolbar */}
      <div className="h-14 px-4 border-b border-white/10 bg-black/85 backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Camera className="w-4 h-4 text-blue-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate">
              {current?.name || 'Galeria de Fotos'}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums truncate">
              {filteredImages.length > 0
                ? `${safeIdx + 1} / ${filteredImages.length}`
                : '0 fotos'}
              {current ? ` · ${formatBytes(current.size)}` : ''}
              {dims ? ` · ${dims.w}×${dims.h}px` : ''}
              {aspectLabel ? ` (${aspectLabel})` : ''}
            </div>
          </div>
        </div>

        {/* Center controls: Triage & Filter */}
        <div className="hidden md:flex items-center gap-2.5">
          {current && (
            <div
              className="flex items-center gap-0.5 px-2 py-1 rounded-lg bg-white/5 border border-white/10"
              title="Classificação por estrelas (teclas 1 a 5)"
            >
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setRating(current.path, star)}
                  className="p-0.5 text-slate-500 hover:text-amber-400 transition-colors"
                  aria-label={`${star} estrela(s)`}
                >
                  <Star
                    className={`w-3.5 h-3.5 ${
                      (currentTriage?.rating ?? 0) >= star
                        ? 'fill-amber-400 text-amber-400'
                        : ''
                    }`}
                  />
                </button>
              ))}
            </div>
          )}

          {current && (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/5 border border-white/10">
              {COLOR_DOTS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setColor(current.path, c.id)}
                  title={`Etiqueta: ${c.label}`}
                  className={`w-3.5 h-3.5 rounded-full ${c.cls} transition-transform ${
                    currentTriage?.color === c.id
                      ? 'ring-2 ring-white scale-110'
                      : 'opacity-50 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          )}

          <select
            value={minStarFilter}
            onChange={(e) => {
              setMinStarFilter(Number(e.target.value));
              setActiveIdx(0);
              setCompareIdx(null);
            }}
            className="h-8 px-2 rounded-lg bg-white/5 border border-white/10 text-xs text-slate-200 focus:outline-none"
            aria-label="Filtrar galeria por estrelas"
          >
            <option value={0} className="bg-slate-900">
              Todas ({images.length})
            </option>
            <option value={1} className="bg-slate-900">
              1+ estrelas
            </option>
            <option value={3} className="bg-slate-900">
              3+ estrelas
            </option>
            <option value={4} className="bg-slate-900">
              4+ estrelas
            </option>
            <option value={5} className="bg-slate-900">
              5 estrelas
            </option>
          </select>
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {current && (
            <button
              type="button"
              onClick={() => setEnhanceStudioOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white whitespace-nowrap transition-colors"
              title="Melhorar nitidez, iluminação, cores e resolução HD"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Melhorar qualidade</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSlideshow((s) => !s)}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              slideshow
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-white/10 hover:bg-white/15 text-slate-200'
            }`}
            title="Apresentação automática (Espaço)"
          >
            {slideshow ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span className="hidden xl:inline">
              {slideshow ? 'Pausar' : 'Slideshow'}
            </span>
          </button>

          {filteredImages.length > 1 && (
            <button
              type="button"
              onClick={() =>
                setCompareIdx((prev) =>
                  prev !== null ? null : (safeIdx + 1) % filteredImages.length
                )
              }
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                compareIdx !== null
                  ? 'bg-blue-600 text-white'
                  : 'bg-white/10 hover:bg-white/15 text-slate-200'
              }`}
              title="Comparar antes/depois com outra foto (C)"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Comparar</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => zoomTowardPoint(zoom - 0.35)}
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 flex items-center justify-center"
            title="Diminuir zoom (-)"
            aria-label="Diminuir zoom"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={resetView}
            title="Resetar zoom (0)"
            className="h-8 px-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-[11px] font-mono tabular-nums text-slate-300 min-w-[44px] text-center"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => zoomTowardPoint(zoom + 0.35)}
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 flex items-center justify-center"
            title="Aumentar zoom (+)"
            aria-label="Aumentar zoom"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 flex items-center justify-center"
            title="Girar 90° (R)"
            aria-label="Girar 90 graus"
          >
            <RotateCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadOriginal()}
            className="hidden sm:flex h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 items-center justify-center"
            title="Baixar original"
            aria-label="Baixar original"
          >
            <Download className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowExif((s) => !s)}
            className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
              showExif
                ? 'bg-white text-slate-950'
                : 'bg-white/10 hover:bg-white/15 text-slate-200'
            }`}
            title="Metadados EXIF e histograma (I)"
            aria-label="Metadados EXIF e histograma"
          >
            <Info className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="hidden sm:flex h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 items-center justify-center"
            title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-red-600 text-slate-200 flex items-center justify-center transition-colors ml-0.5"
            aria-label="Fechar galeria"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Viewport + EXIF Sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <div
          ref={stageRef}
          className={`flex-1 relative flex items-center justify-center overflow-hidden bg-[#050505] p-4 touch-none ${
            zoom > 1
              ? isDraggingPan
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-default'
          }`}
          onWheel={(e) => {
            if (compareIdx !== null) return;
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
            zoomTowardPoint(zoom * factor, e.clientX, e.clientY);
          }}
          onPointerDown={(e) => {
            if (zoom <= 1 || compareIdx !== null || e.button !== 0) return;
            setIsDraggingPan(true);
            draggingPanRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              origX: pan.x,
              origY: pan.y,
            };
          }}
          onDoubleClick={(e) => {
            if (compareIdx !== null) return;
            if (zoom > 1.05) resetView();
            else zoomTowardPoint(2.4, e.clientX, e.clientY);
          }}
        >
          {filteredImages.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveIdx(
                    (safeIdx - 1 + filteredImages.length) % filteredImages.length
                  );
                }}
                className="absolute left-3 z-20 w-11 h-11 rounded-full bg-black/60 hover:bg-black/85 border border-white/10 text-white flex items-center justify-center backdrop-blur-md transition-transform hover:scale-105"
                aria-label="Foto anterior"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveIdx((safeIdx + 1) % filteredImages.length);
                }}
                className="absolute right-3 z-20 w-11 h-11 rounded-full bg-black/60 hover:bg-black/85 border border-white/10 text-white flex items-center justify-center backdrop-blur-md transition-transform hover:scale-105"
                aria-label="Próxima foto"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </>
          )}

          {!current ? (
            <div className="text-sm text-slate-400">
              Nenhuma imagem corresponde ao filtro selecionado.
            </div>
          ) : compareIdx !== null && compareUrl && mainUrl ? (
            <div className="relative w-full h-full max-w-5xl max-h-full flex items-center justify-center overflow-hidden">
              <div className="relative inline-block max-w-full max-h-full overflow-hidden rounded-lg border border-white/10">
                {/* Right / After photo */}
                <img
                  src={compareUrl}
                  alt={compareEntry?.name || 'Depois'}
                  className="max-h-[70vh] max-w-[80vw] object-contain block"
                />
                {/* Left / Before photo clipped */}
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
                >
                  <img
                    src={mainUrl}
                    alt={current.name}
                    className="w-full h-full object-contain block"
                  />
                </div>
                {/* Divider line */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow-lg pointer-events-none"
                  style={{ left: `${splitPos}%` }}
                />
                <div className="absolute top-3 left-3 px-2 py-1 rounded bg-black/75 text-[11px] font-medium text-white">
                  A: {current.name}
                </div>
                <div className="absolute top-3 right-3 px-2 py-1 rounded bg-black/75 text-[11px] font-medium text-white">
                  B: {compareEntry?.name}
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={splitPos}
                  onChange={(e) => setSplitPos(Number(e.target.value))}
                  aria-label="Controle deslizante de comparação antes e depois"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize"
                />
              </div>
            </div>
          ) : mainUrl || fallbackThumb ? (
            <img
              ref={mainImgRef}
              src={mainUrl || fallbackThumb}
              alt={current.name}
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                if (mainUrl) {
                  setDims({ w: el.naturalWidth, h: el.naturalHeight });
                }
              }}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
              }}
              className={`max-w-full max-h-full object-contain will-change-transform ${
                isDraggingPan ? '' : 'transition-transform duration-150 ease-out'
              } ${!mainUrl ? 'opacity-75 blur-[1px]' : ''}`}
            />
          ) : (
            <Loader2 className="w-7 h-7 animate-spin text-blue-500" />
          )}

          {zoom > 1.05 && compareIdx === null && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/80 border border-white/15 text-[11px] text-white backdrop-blur-md">
              <span className="font-mono tabular-nums">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  resetView();
                }}
                className="text-blue-400 hover:text-blue-300 font-medium"
              >
                Ajustar
              </button>
            </div>
          )}
        </div>

        {/* EXIF & Privacy Side Panel */}
        {showExif && current && (
          <aside className="w-72 sm:w-80 border-l border-white/10 bg-slate-950 p-4 overflow-y-auto space-y-4 shrink-0">
            {/* Live RGB Histogram */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Histograma RGB</span>
                <span className="font-mono text-[10px]">Sombras · Altas</span>
              </div>
              <div className="rounded-lg bg-black border border-white/10 p-2">
                <canvas
                  ref={histogramCanvasRef}
                  width={256}
                  height={70}
                  className="w-full h-[70px] block"
                />
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-white mb-2">
                Detalhes da imagem
              </h3>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Arquivo</dt>
                  <dd className="text-slate-100 truncate font-medium">
                    {current.name}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Tamanho</dt>
                  <dd className="text-slate-200 tabular-nums">
                    {formatBytes(current.size)}
                  </dd>
                </div>
                {dims && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Resolução</dt>
                    <dd className="text-slate-200 tabular-nums">
                      {dims.w} × {dims.h} px
                      {aspectLabel ? ` · ${aspectLabel}` : ''}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Modificado</dt>
                  <dd className="text-slate-200 tabular-nums">
                    {formatDate(current.lastModified)}
                  </dd>
                </div>
              </dl>
            </div>

            {compareIdx !== null && (
              <div className="pt-3 border-t border-white/10 space-y-1.5">
                <label className="text-xs font-semibold text-slate-200">
                  Foto B (Comparação)
                </label>
                <select
                  value={compareIdx}
                  onChange={(e) => setCompareIdx(Number(e.target.value))}
                  className="w-full h-8 px-2 rounded-lg bg-slate-900 border border-white/10 text-xs text-slate-200"
                >
                  {filteredImages.map((img, i) => (
                    <option key={img.path} value={i}>
                      {i + 1}. {img.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="pt-3 border-t border-white/10">
              <h3 className="text-xs font-semibold text-white mb-2">
                Metadados EXIF / câmera
              </h3>
              {exif && exif.hasExif ? (
                <dl className="space-y-1.5 text-xs">
                  {(exif.make || exif.model) && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Câmera</dt>
                      <dd className="text-slate-100 text-right">
                        {[exif.make, exif.model].filter(Boolean).join(' ')}
                      </dd>
                    </div>
                  )}
                  {exif.dateTime && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Captura</dt>
                      <dd className="text-slate-200 tabular-nums">
                        {exif.dateTime}
                      </dd>
                    </div>
                  )}
                  {exif.fNumber && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Abertura</dt>
                      <dd className="text-slate-200 font-mono">{exif.fNumber}</dd>
                    </div>
                  )}
                  {exif.exposureTime && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Exposição</dt>
                      <dd className="text-slate-200 font-mono">
                        {exif.exposureTime}
                      </dd>
                    </div>
                  )}
                  {exif.iso !== undefined && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">ISO</dt>
                      <dd className="text-slate-200 font-mono">{exif.iso}</dd>
                    </div>
                  )}
                  {exif.focalLength && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-400">Lente</dt>
                      <dd className="text-slate-200 font-mono">
                        {exif.focalLength}
                      </dd>
                    </div>
                  )}
                  {exif.hasGps &&
                    exif.gpsLat !== undefined &&
                    exif.gpsLng !== undefined && (
                      <div className="mt-2 p-2.5 rounded-lg bg-amber-950/50 border border-amber-800/70 text-amber-200 flex items-start gap-2">
                        <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                        <div className="text-[11px] tabular-nums">
                          GPS embutido: {exif.gpsLat}, {exif.gpsLng}
                        </div>
                      </div>
                    )}
                </dl>
              ) : (
                <p className="text-xs text-slate-400">
                  Nenhum cabeçalho EXIF/GPS detectado nesta imagem.
                </p>
              )}

              <button
                type="button"
                disabled={strippingExif}
                onClick={() => void handleStripExifCopy()}
                className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-medium transition-colors"
              >
                {strippingExif ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>Remover EXIF/GPS (Salvar cópia limpa)</span>
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Filmstrip Thumbnails */}
      <div className="h-[76px] px-4 border-t border-white/10 bg-black/85 backdrop-blur-md flex items-center gap-2 overflow-x-auto shrink-0">
        {filteredImages.map((img, i) => {
          const active = i === safeIdx;
          const tri = triageMap[img.path];
          const thumb = thumbs[img.path];
          return (
            <button
              key={img.path}
              ref={active ? activeThumbRef : undefined}
              type="button"
              onClick={() => setActiveIdx(i)}
              className={`relative w-13 h-13 rounded-lg overflow-hidden shrink-0 border-2 transition-all duration-150 ${
                active
                  ? 'border-blue-500 scale-105 opacity-100 shadow-md'
                  : 'border-transparent opacity-55 hover:opacity-95'
              }`}
              title={img.name}
            >
              {thumb?.url ? (
                <img
                  src={thumb.url}
                  alt={img.name}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-slate-900 flex items-center justify-center text-[10px] font-mono text-slate-400 uppercase">
                  {img.extension}
                </div>
              )}
              {tri?.rating ? (
                <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-[10px] font-mono text-amber-400">
                  ★{tri.rating}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {enhanceStudioOpen && filteredImages.length > 0 && (
        <FluidPhotoViewer
          images={filteredImages}
          initialIndex={safeIdx}
          thumbsMap={thumbs}
          favorites={new Set()}
          canWriteDirect={canWriteDirect}
          onToggleFavorite={() => {}}
          onSaveEnhanced={async (entry, blob, _mode, suggestedName) => {
            await onSaveCleanImage(suggestedName, blob, entry.parentPath);
          }}
          onClose={() => setEnhanceStudioOpen(false)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
