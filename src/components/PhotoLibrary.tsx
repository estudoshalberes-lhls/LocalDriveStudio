import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  Folder,
  FolderOpen,
  Grid2x2,
  Grid3x3,
  Heart,
  Image as ImageIcon,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
} from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { parseJpegExif, type ExifMetadata } from '../utils/exifTools';
import { formatBytes, formatDate } from '../utils/fileHelpers';
import { resolveRenderableImageBlob } from '../utils/heicHelper';
import {
  DEFAULT_IMAGE_ENHANCE,
  IMAGE_ENHANCE_PRESETS,
  exportEnhancedImageBlob,
  isEnhanceDefault,
  renderEnhancedImageToCanvas,
  type ImageEnhanceSettings,
} from '../utils/imageEnhancer';

export interface PhotoLibraryProps {
  open: boolean;
  onClose: () => void;
  workspaceKey: string;
  entries: LocalEntry[];
  pinnedFolderPath: string;
  dedicatedFolderName: string | null;
  folderOptions: Array<{ path: string; count: number }>;
  totalHdPhotoCount: number;
  rootName: string;
  canWriteDirect: boolean;
  onSelectPinnedFolder: (folderPath: string) => void;
  onPickDedicatedOsFolder?: () => void;
  onClearDedicatedOsFolder?: () => void;
  onSaveEnhancedImage: (
    entry: LocalEntry,
    blob: Blob,
    mode: 'copy' | 'overwrite',
    suggestedName: string
  ) => Promise<void>;
  onNotify?: (toast: {
    type: 'success' | 'error' | 'info' | 'warning';
    title: string;
    description?: string;
  }) => void;
}

const PHOTO_FAVS_PREFIX = 'localdrive_photo_favs_v1::';

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function formatMonthBucket(ts: number): { key: string; label: string } {
  const d = new Date(ts || Date.now());
  const y = d.getFullYear();
  const m = d.getMonth();
  return {
    key: `${y}-${String(m + 1).padStart(2, '0')}`,
    label: `${MONTH_NAMES_PT[m]} de ${y}`,
  };
}

function buildEnhancedCopyName(
  fileName: string,
  ext: 'jpg' | 'png' | 'webp',
  upscale: 1 | 1.5 | 2
): string {
  const base = fileName.replace(/\.[^.]+$/, '');
  const tag = upscale > 1 ? `HD_${upscale}x` : 'HD';
  return `${base}_${tag}.${ext}`;
}

/**
 * Generates a lightweight downscaled JPEG thumbnail URL so galleries with hundreds
 * of large photos scroll smoothly at 60fps without consuming gigabytes of RAM.
 */
async function buildThumbnailUrl(entry: LocalEntry): Promise<string> {
  const { blob } = await resolveRenderableImageBlob(entry);
  if (entry.extension.toLowerCase() === 'svg' || entry.extension.toLowerCase() === 'gif') {
    return URL.createObjectURL(blob);
  }
  const srcUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao decodificar miniatura'));
      el.src = srcUrl;
    });
    const maxEdge = 420;
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (Math.max(natW, natH) <= maxEdge) {
      return srcUrl;
    }
    const ratio = maxEdge / Math.max(natW, natH);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(natW * ratio));
    canvas.height = Math.max(1, Math.round(natH * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) return srcUrl;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const thumbBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82)
    );
    if (!thumbBlob) return srcUrl;
    URL.revokeObjectURL(srcUrl);
    return URL.createObjectURL(thumbBlob);
  } catch {
    return srcUrl;
  }
}

interface LazyPhotoTileProps {
  entry: LocalEntry;
  thumbUrl?: string;
  isFavorite: boolean;
  onRequestThumb: (entry: LocalEntry) => void;
  onOpen: (entry: LocalEntry) => void;
  onToggleFavorite: (path: string) => void;
}

function LazyPhotoTile({
  entry,
  thumbUrl,
  isFavorite,
  onRequestThumb,
  onOpen,
  onToggleFavorite,
}: LazyPhotoTileProps) {
  const tileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (thumbUrl) return;
    const el = tileRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entriesList) => {
        if (entriesList.some((e) => e.isIntersecting)) {
          onRequestThumb(entry);
          observer.disconnect();
        }
      },
      { rootMargin: '280px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [entry, onRequestThumb, thumbUrl]);

  return (
    <div
      ref={tileRef}
      className="group relative aspect-square rounded-xl overflow-hidden bg-slate-200/80 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-800 cursor-pointer focus-within:ring-2 focus-within:ring-blue-500 transition-transform duration-150 hover:scale-[1.015]"
    >
      <button
        type="button"
        onClick={() => onOpen(entry)}
        className="w-full h-full block text-left focus:outline-none"
        aria-label={`Abrir foto ${entry.name}`}
      >
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={entry.name}
            loading="lazy"
            decoding="async"
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-slate-600">
            <ImageIcon className="w-7 h-7 opacity-60" />
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2.5 pt-6 pb-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
          <p className="text-[11px] font-medium text-white truncate">{entry.name}</p>
          <p className="text-[10px] text-white/75 tabular-nums">
            {formatBytes(entry.size)}
          </p>
        </div>
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite(entry.path);
        }}
        aria-label={isFavorite ? `Desfavoritar ${entry.name}` : `Favoritar ${entry.name}`}
        className={`absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md transition-all ${
          isFavorite
            ? 'bg-rose-500/90 text-white opacity-100 shadow-sm'
            : 'bg-black/45 text-white/90 opacity-0 group-hover:opacity-100 hover:bg-black/70'
        }`}
      >
        <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fluid Full-Screen Photo Viewer + Built-in Quality Enhancer Studio
// ---------------------------------------------------------------------------

export interface FluidPhotoViewerProps {
  images: LocalEntry[];
  initialIndex: number;
  favorites: Set<string>;
  canWriteDirect: boolean;
  onToggleFavorite: (path: string) => void;
  onSaveEnhanced: (
    entry: LocalEntry,
    blob: Blob,
    mode: 'copy' | 'overwrite',
    suggestedName: string
  ) => Promise<void>;
  onClose: () => void;
  onNotify?: (toast: {
    type: 'success' | 'error' | 'info' | 'warning';
    title: string;
    description?: string;
  }) => void;
}

export function FluidPhotoViewer({
  images,
  initialIndex,
  favorites,
  canWriteDirect,
  onToggleFavorite,
  onSaveEnhanced,
  onClose,
  onNotify,
}: FluidPhotoViewerProps) {
  const [idx, setIdx] = useState(() =>
    Math.max(0, Math.min(initialIndex, Math.max(0, images.length - 1)))
  );
  const current = images[idx] ?? null;

  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [enhancedPreviewUrl, setEnhancedPreviewUrl] = useState<string | null>(null);
  const [loadingPhoto, setLoadingPhoto] = useState(true);
  const [processingEnhance, setProcessingEnhance] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [exif, setExif] = useState<ExifMetadata | null>(null);

  // Fluid view controls
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [slideshow, setSlideshow] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showInfo, setShowInfo] = useState(false);

  // Built-in Quality Enhancer state
  const [showEnhancer, setShowEnhancer] = useState(false);
  const [settings, setSettings] = useState<ImageEnhanceSettings>({
    ...DEFAULT_IMAGE_ENHANCE,
  });
  const [activePresetId, setActivePresetId] = useState<string>('original');
  const [exportFormat, setExportFormat] = useState<'jpg' | 'png' | 'webp'>('jpg');
  const [compareSplit, setCompareSplit] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [holdingOriginal, setHoldingOriginal] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const preloadCacheRef = useRef<Map<string, string>>(new Map());
  const draggingPanRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const draggingSplitRef = useRef(false);

  const isEnhanced = !isEnhanceDefault(settings);

  const goPrev = useCallback(() => {
    if (images.length <= 1) return;
    setIdx((prev) => (prev - 1 + images.length) % images.length);
  }, [images.length]);

  const goNext = useCallback(() => {
    if (images.length <= 1) return;
    setIdx((prev) => (prev + 1) % images.length);
  }, [images.length]);

  // Preload neighbor images for instantaneous zero-flicker navigation
  useEffect(() => {
    if (images.length <= 1) return;
    let cancelled = false;
    const neighborIndices = [
      (idx + 1) % images.length,
      (idx - 1 + images.length) % images.length,
    ];
    void (async () => {
      for (const nIdx of neighborIndices) {
        const entry = images[nIdx];
        if (!entry || preloadCacheRef.current.has(entry.path)) continue;
        try {
          const { blob } = await resolveRenderableImageBlob(entry);
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          preloadCacheRef.current.set(entry.path, url);
          // Bound cache to 8 neighbor images
          if (preloadCacheRef.current.size > 8) {
            const oldestKey = preloadCacheRef.current.keys().next().value;
            if (oldestKey && oldestKey !== current?.path) {
              const oldUrl = preloadCacheRef.current.get(oldestKey);
              if (oldUrl) URL.revokeObjectURL(oldUrl);
              preloadCacheRef.current.delete(oldestKey);
            }
          }
        } catch {
          // ignore
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [current?.path, idx, images]);

  useEffect(() => {
    const cache = preloadCacheRef.current;
    return () => {
      cache.forEach((u) => URL.revokeObjectURL(u));
      cache.clear();
    };
  }, []);

  // Load current photo + EXIF
  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    let createdLocalUrl: string | null = null;

    setLoadingPhoto(true);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
    setExif(null);
    setDims(null);
    setSettings({ ...DEFAULT_IMAGE_ENHANCE });
    setActivePresetId('original');
    setCompareSplit(false);
    setConfirmOverwrite(false);
    loadedImageRef.current = null;
    setEnhancedPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    void (async () => {
      try {
        let url = preloadCacheRef.current.get(current.path) ?? null;
        if (!url) {
          const { blob } = await resolveRenderableImageBlob(current);
          if (cancelled) return;
          url = URL.createObjectURL(blob);
          createdLocalUrl = url;
        }
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Falha ao carregar imagem.'));
          el.src = url!;
        });
        if (cancelled) return;
        loadedImageRef.current = img;
        setDims({ w: img.naturalWidth, h: img.naturalHeight });
        setOriginalUrl(url);
        setLoadingPhoto(false);

        const ext = current.extension.toLowerCase();
        if (ext === 'jpg' || ext === 'jpeg') {
          const ab = await readEntryAsArrayBuffer(current);
          if (!cancelled) setExif(parseJpegExif(ab));
        }
      } catch {
        if (!cancelled) setLoadingPhoto(false);
      }
    })();

    return () => {
      cancelled = true;
      if (createdLocalUrl && !preloadCacheRef.current.has(current.path)) {
        URL.revokeObjectURL(createdLocalUrl);
      }
    };
  }, [current]);

  // Live debounced Canvas preview whenever enhancement settings change
  useEffect(() => {
    const img = loadedImageRef.current;
    if (!img || isEnhanceDefault(settings)) {
      setEnhancedPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setProcessingEnhance(false);
      return;
    }

    let cancelled = false;
    setProcessingEnhance(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const canvas = await renderEnhancedImageToCanvas(img, settings, {
            maxDimension: 1440,
          });
          if (cancelled) return;
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
          );
          if (cancelled || !blob) return;
          const nextUrl = URL.createObjectURL(blob);
          setEnhancedPreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return nextUrl;
          });
        } finally {
          if (!cancelled) setProcessingEnhance(false);
        }
      })();
    }, 85);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [settings, originalUrl]);

  // Slideshow timer
  useEffect(() => {
    if (!slideshow || images.length <= 1) return;
    const t = window.setInterval(goNext, 3500);
    return () => window.clearInterval(t);
  }, [goNext, images.length, slideshow]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => Math.min(5, Math.round((z + 0.35) * 100) / 100));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => {
          const next = Math.max(1, Math.round((z - 0.35) * 100) / 100);
          if (next === 1) setPan({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        setRotation((r) => (r + 90) % 360);
      } else if (e.key === ' ') {
        e.preventDefault();
        setSlideshow((s) => !s);
      } else if (e.key.toLowerCase() === 'c' && isEnhanced) {
        setHoldingOriginal(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'c') {
        setHoldingOriginal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [goNext, goPrev, isEnhanced, onClose]);

  // Pointer drag for pan & split comparison
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (draggingSplitRef.current && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect();
        const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        setSplitPos(Math.max(2, Math.min(98, pct)));
        return;
      }
      if (draggingPanRef.current) {
        const dx = e.clientX - draggingPanRef.current.startX;
        const dy = e.clientY - draggingPanRef.current.startY;
        setPan({
          x: draggingPanRef.current.origX + dx,
          y: draggingPanRef.current.origY + dy,
        });
      }
    };
    const onUp = () => {
      draggingPanRef.current = null;
      draggingSplitRef.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && rootRef.current) {
        await rootRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // ignore
    }
  };

  const applyPreset = (presetId: string) => {
    const preset = IMAGE_ENHANCE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(preset.id);
    setSettings({ ...preset.settings });
    if (preset.id !== 'original') {
      setShowEnhancer(true);
    }
  };

  const patchSetting = <K extends keyof ImageEnhanceSettings>(
    key: K,
    value: ImageEnhanceSettings[K]
  ) => {
    setActivePresetId('custom');
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async (mode: 'copy' | 'overwrite') => {
    if (!current || !loadedImageRef.current) return;
    setSaving(true);
    try {
      const mimeMap: Record<'jpg' | 'png' | 'webp', 'image/jpeg' | 'image/png' | 'image/webp'> = {
        jpg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
      };
      const extLower = current.extension.toLowerCase();
      const targetMime =
        mode === 'overwrite'
          ? extLower === 'png'
            ? 'image/png'
            : extLower === 'webp'
              ? 'image/webp'
              : 'image/jpeg'
          : mimeMap[exportFormat];

      const { blob, width, height } = await exportEnhancedImageBlob(
        loadedImageRef.current,
        settings,
        {
          mimeType: targetMime,
          quality: 0.94,
          rotationDeg: rotation,
        }
      );

      const suggestedName =
        mode === 'overwrite'
          ? current.name
          : buildEnhancedCopyName(current.name, exportFormat, settings.upscale);

      if (canWriteDirect) {
        await onSaveEnhanced(current, blob, mode, suggestedName);
      } else {
        downloadBlobAsFile(blob, suggestedName);
        onNotify?.({
          type: 'success',
          title: 'Imagem melhorada baixada',
          description: `${suggestedName} (${width}×${height} px).`,
        });
      }
      setConfirmOverwrite(false);
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Falha ao salvar imagem melhorada',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  if (!current) return null;

  const activeDisplayUrl =
    holdingOriginal || !enhancedPreviewUrl ? originalUrl : enhancedPreviewUrl;
  const isFav = favorites.has(current.path);
  const outWidth = dims ? Math.round(dims.w * settings.upscale) : null;
  const outHeight = dims ? Math.round(dims.h * settings.upscale) : null;

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[85] bg-slate-950/96 text-slate-100 flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Visualizador de fotos: ${current.name}`}
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 bg-slate-950/85 border-b border-white/10 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 inline-flex items-center gap-1.5 text-xs font-medium"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Voltar</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-semibold text-white truncate max-w-[180px] sm:max-w-[340px]">
              {current.name}
            </h2>
            <p className="text-[11px] text-slate-400 tabular-nums">
              {idx + 1} / {images.length}
              {dims ? ` · ${dims.w}×${dims.h} px` : ''}
              {' · '}
              {formatBytes(current.size)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
          {/* Quick 1-click Auto HD */}
          <button
            type="button"
            onClick={() =>
              activePresetId === 'auto-hd'
                ? applyPreset('original')
                : applyPreset('auto-hd')
            }
            className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold transition-colors ${
              activePresetId === 'auto-hd'
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'bg-blue-600 hover:bg-blue-500 text-white'
            }`}
            title="Otimizar nitidez, exposição e cores automaticamente em 1 clique"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Auto HD</span>
          </button>

          <button
            type="button"
            onClick={() => setShowEnhancer((v) => !v)}
            className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
              showEnhancer
                ? 'bg-white text-slate-900'
                : 'bg-white/10 hover:bg-white/15 text-slate-100'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Melhorar qualidade</span>
          </button>

          {isEnhanced && (
            <button
              type="button"
              onClick={() => setCompareSplit((v) => !v)}
              className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
                compareSplit
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white/10 hover:bg-white/15 text-slate-100'
              }`}
              title="Dividir tela Antes / Depois"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Antes / Depois</span>
            </button>
          )}

          <div className="h-5 w-px bg-white/15 mx-0.5 hidden sm:block" />

          <button
            type="button"
            onClick={() => {
              setZoom((z) => {
                const next = Math.max(1, Math.round((z - 0.35) * 100) / 100);
                if (next === 1) setPan({ x: 0, y: 0 });
                return next;
              });
            }}
            aria-label="Diminuir zoom"
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-[11px] font-mono tabular-nums text-slate-300 w-10 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(5, Math.round((z + 0.35) * 100) / 100))}
            aria-label="Aumentar zoom"
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            aria-label="Girar 90 graus"
            title="Girar 90° (R)"
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
          >
            <RotateCw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onToggleFavorite(current.path)}
            aria-label={isFav ? 'Remover dos favoritos' : 'Favoritar foto'}
            className={`h-8 w-8 rounded-lg flex items-center justify-center ${
              isFav ? 'bg-rose-500 text-white' : 'bg-white/10 hover:bg-white/15'
            }`}
          >
            <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setSlideshow((s) => !s)}
            aria-label={slideshow ? 'Pausar apresentação' : 'Iniciar apresentação'}
            title="Apresentação (Espaço)"
            className={`h-8 w-8 rounded-lg flex items-center justify-center ${
              slideshow ? 'bg-emerald-500 text-slate-950' : 'bg-white/10 hover:bg-white/15'
            }`}
          >
            {slideshow ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            aria-label="Informações EXIF da foto"
            className={`h-8 w-8 rounded-lg flex items-center justify-center ${
              showInfo ? 'bg-white text-slate-900' : 'bg-white/10 hover:bg-white/15'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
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
            aria-label="Fechar visualizador"
            className="h-8 w-8 rounded-lg bg-white/10 hover:bg-red-500/80 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Viewer + Optional Enhancer / Info Side Panel */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Image Canvas Stage */}
        <div
          ref={stageRef}
          className={`relative flex-1 min-w-0 flex items-center justify-center overflow-hidden bg-slate-950 ${
            zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
          }`}
          onWheel={(e) => {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.25 : -0.25;
            setZoom((prev) => {
              const next = Math.max(1, Math.min(5, Math.round((prev + delta) * 100) / 100));
              if (next === 1) setPan({ x: 0, y: 0 });
              return next;
            });
          }}
          onPointerDown={(e) => {
            if (zoom <= 1 || compareSplit) return;
            draggingPanRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              origX: pan.x,
              origY: pan.y,
            };
          }}
          onDoubleClick={() => {
            if (zoom > 1) {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            } else {
              setZoom(2.5);
            }
          }}
        >
          {loadingPhoto ? (
            <div className="flex flex-col items-center gap-2 text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
              <span className="text-xs">Carregando imagem...</span>
            </div>
          ) : compareSplit && originalUrl && enhancedPreviewUrl ? (
            <div className="relative w-full h-full flex items-center justify-center p-4">
              {/* Enhanced image (full background) */}
              <img
                src={enhancedPreviewUrl}
                alt={`${current.name} (melhorada)`}
                draggable={false}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
                }}
                className="max-w-full max-h-full object-contain transition-transform duration-100"
              />
              {/* Original image clipped to left side */}
              <div
                className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none"
                style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
              >
                <img
                  src={originalUrl}
                  alt={`${current.name} (original)`}
                  draggable={false}
                  style={{
                    transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
                  }}
                  className="max-w-full max-h-full object-contain transition-transform duration-100"
                />
              </div>

              {/* Draggable vertical split bar */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  draggingSplitRef.current = true;
                }}
                style={{ left: `${splitPos}%` }}
                className="absolute inset-y-0 w-1 -ml-0.5 bg-white/90 shadow-[0_0_16px_rgba(0,0,0,0.8)] cursor-ew-resize z-20 flex items-center justify-center"
              >
                <div className="w-8 h-8 rounded-full bg-white text-slate-900 shadow-lg flex items-center justify-center text-xs font-bold">
                  ⇄
                </div>
              </div>

              <span className="absolute top-3 left-3 z-10 px-2.5 py-1 rounded-full bg-black/70 text-[11px] font-semibold text-white">
                Original
              </span>
              <span className="absolute top-3 right-3 z-10 px-2.5 py-1 rounded-full bg-blue-600/90 text-[11px] font-semibold text-white">
                Melhorada
              </span>
            </div>
          ) : activeDisplayUrl ? (
            <img
              src={activeDisplayUrl}
              alt={current.name}
              draggable={false}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
              }}
              className="max-w-[calc(100%-2rem)] max-h-[calc(100%-2rem)] object-contain transition-transform duration-100 will-change-transform"
            />
          ) : null}

          {/* Processing badge */}
          {processingEnhance && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-full bg-slate-900/90 border border-white/15 text-xs text-blue-300 inline-flex items-center gap-2 shadow-lg">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Aprimorando imagem...</span>
            </div>
          )}

          {/* Hold-to-compare badge when enhanced */}
          {isEnhanced && !compareSplit && (
            <button
              type="button"
              onPointerDown={() => setHoldingOriginal(true)}
              onPointerUp={() => setHoldingOriginal(false)}
              onPointerLeave={() => setHoldingOriginal(false)}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-full bg-black/70 hover:bg-black/85 border border-white/15 text-[11px] font-medium text-white backdrop-blur-md"
            >
              {holdingOriginal ? 'Mostrando Original' : 'Segure (ou tecla C) para ver Original'}
            </button>
          )}

          {/* Prev / Next Navigation Buttons */}
          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goPrev();
                }}
                aria-label="Foto anterior"
                className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-md transition-transform hover:scale-105"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goNext();
                }}
                aria-label="Próxima foto"
                className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-md transition-transform hover:scale-105"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </>
          )}
        </div>

        {/* Built-in Image Quality Enhancer Sidebar */}
        {showEnhancer && (
          <aside
            aria-label="Estúdio de melhoria de qualidade da imagem"
            className="w-80 shrink-0 bg-slate-900 border-l border-white/10 flex flex-col min-h-0"
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-blue-400" />
                <h3 className="text-xs font-semibold text-white">
                  Melhorar qualidade da foto
                </h3>
              </div>
              {isEnhanced && (
                <button
                  type="button"
                  onClick={() => applyPreset('original')}
                  className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  Resetar
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Presets */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Perfis rápidos
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {IMAGE_ENHANCE_PRESETS.map((preset) => {
                    const active = activePresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset.id)}
                        title={preset.shortDesc}
                        className={`px-2.5 py-2 rounded-lg text-left border transition-colors ${
                          active
                            ? 'bg-blue-600/25 border-blue-400 text-white'
                            : 'bg-slate-800/70 border-white/10 text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        <div className="text-xs font-semibold truncate">{preset.label}</div>
                        <div className="text-[10px] text-slate-400 truncate mt-0.5">
                          {preset.shortDesc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Resolution / HD Upscale */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Resolução de saída (Upscale HD)
                  </span>
                  {outWidth && outHeight && (
                    <span className="text-[10px] font-mono text-blue-300 tabular-nums">
                      {outWidth}×{outHeight}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([1, 1.5, 2] as const).map((factor) => (
                    <button
                      key={factor}
                      type="button"
                      onClick={() => patchSetting('upscale', factor)}
                      className={`h-8 rounded-lg text-xs font-semibold border transition-colors ${
                        settings.upscale === factor
                          ? 'bg-blue-600 border-blue-400 text-white'
                          : 'bg-slate-800/70 border-white/10 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {factor === 1 ? '1× Original' : `${factor}× HD`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Fine Sliders */}
              <div className="space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  Ajustes finos (100% local)
                </p>

                {(
                  [
                    ['autoLevels', 'Auto-níveis (alcance dinâmico)', 0, 100],
                    ['sharpness', 'Nitidez (Unsharp Mask)', 0, 100],
                    ['clarity', 'Clareza / Microcontraste', -50, 100],
                    ['denoise', 'Redução de ruído', 0, 100],
                    ['brightness', 'Brilho / Exposição', -50, 50],
                    ['contrast', 'Contraste', -50, 50],
                    ['saturation', 'Saturação / Vibração', -100, 100],
                    ['warmth', 'Temperatura (Frio / Quente)', -50, 50],
                  ] as const
                ).map(([key, label, min, max]) => (
                  <label key={key} className="block space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">{label}</span>
                      <span className="font-mono text-[11px] text-blue-300 tabular-nums">
                        {settings[key] > 0 && min < 0 ? `+${settings[key]}` : settings[key]}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      value={settings[key]}
                      onChange={(e) => patchSetting(key, Number(e.target.value))}
                      className="w-full accent-blue-500 h-1.5 bg-slate-700 rounded-lg cursor-pointer"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Save Footer */}
            <div className="p-4 border-t border-white/10 bg-slate-950/60 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-400">Formato da cópia</span>
                <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-white/10">
                  {(['jpg', 'png', 'webp'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setExportFormat(fmt)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold uppercase ${
                        exportFormat === fmt
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={saving || (!isEnhanced && rotation === 0)}
                onClick={() => void handleSave('copy')}
                className="w-full h-9 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : canWriteDirect ? (
                  <Save className="w-4 h-4" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>
                  {canWriteDirect
                    ? 'Salvar cópia melhorada na pasta'
                    : 'Baixar cópia melhorada'}
                </span>
              </button>

              {canWriteDirect && (
                confirmOverwrite ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSave('overwrite')}
                      className="flex-1 h-8 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Confirmar substituição
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setConfirmOverwrite(false)}
                      className="h-8 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={saving || (!isEnhanced && rotation === 0)}
                    onClick={() => setConfirmOverwrite(true)}
                    className="w-full h-8 rounded-lg border border-white/15 hover:bg-white/10 disabled:opacity-35 text-xs font-medium text-slate-200 transition-colors"
                  >
                    Substituir arquivo original
                  </button>
                )
              )}
            </div>
          </aside>
        )}

        {/* EXIF / Metadata Sidebar */}
        {showInfo && !showEnhancer && (
          <aside className="w-72 shrink-0 bg-slate-900 border-l border-white/10 p-4 overflow-y-auto space-y-4 text-xs">
            <h3 className="font-semibold text-white">Detalhes da foto</h3>
            <dl className="space-y-2 text-slate-300">
              <div>
                <dt className="text-slate-500 text-[11px]">Arquivo</dt>
                <dd className="break-all font-medium">{current.name}</dd>
              </div>
              <div>
                <dt className="text-slate-500 text-[11px]">Pasta</dt>
                <dd className="break-all">{current.parentPath || '/'}</dd>
              </div>
              <div>
                <dt className="text-slate-500 text-[11px]">Tamanho</dt>
                <dd className="tabular-nums">{formatBytes(current.size)}</dd>
              </div>
              {dims && (
                <div>
                  <dt className="text-slate-500 text-[11px]">Dimensões</dt>
                  <dd className="tabular-nums">
                    {dims.w} × {dims.h} px ({((dims.w * dims.h) / 1_000_000).toFixed(1)} MP)
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-slate-500 text-[11px]">Modificado em</dt>
                <dd>{formatDate(current.lastModified)}</dd>
              </div>
              {exif?.make && (
                <div>
                  <dt className="text-slate-500 text-[11px]">Câmera</dt>
                  <dd>{[exif.make, exif.model].filter(Boolean).join(' ')}</dd>
                </div>
              )}
              {exif?.dateTime && (
                <div>
                  <dt className="text-slate-500 text-[11px]">Data da captura</dt>
                  <dd>{exif.dateTime}</dd>
                </div>
              )}
              {(exif?.iso || exif?.fNumber || exif?.exposureTime) && (
                <div>
                  <dt className="text-slate-500 text-[11px]">Exposição</dt>
                  <dd className="tabular-nums">
                    {[
                      exif.fNumber ? `f/${exif.fNumber}` : null,
                      exif.exposureTime ? `${exif.exposureTime}s` : null,
                      exif.iso ? `ISO ${exif.iso}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </dd>
                </div>
              )}
            </dl>
          </aside>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main PhotoLibrary View (Sidebar → Mídia → Fotos)
// ---------------------------------------------------------------------------

export function PhotoLibrary({
  open,
  onClose,
  workspaceKey,
  entries,
  pinnedFolderPath,
  dedicatedFolderName,
  folderOptions,
  totalHdPhotoCount,
  rootName,
  canWriteDirect,
  onSelectPinnedFolder,
  onPickDedicatedOsFolder,
  onClearDedicatedOsFolder,
  onSaveEnhancedImage,
  onNotify,
}: PhotoLibraryProps) {
  const [viewMode, setViewMode] = useState<'timeline' | 'grid' | 'albums'>('timeline');
  const [density, setDensity] = useState<'compact' | 'medium' | 'large'>('medium');
  const [query, setQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name' | 'size'>('newest');
  const [activeAlbum, setActiveAlbum] = useState<string | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);

  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(`${PHOTO_FAVS_PREFIX}${workspaceKey}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(`${PHOTO_FAVS_PREFIX}${workspaceKey}`);
      const parsed = raw ? JSON.parse(raw) : [];
      setFavorites(new Set(Array.isArray(parsed) ? parsed : []));
    } catch {
      setFavorites(new Set());
    }
  }, [workspaceKey]);

  const toggleFavorite = useCallback(
    (path: string) => {
      setFavorites((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        try {
          localStorage.setItem(
            `${PHOTO_FAVS_PREFIX}${workspaceKey}`,
            JSON.stringify(Array.from(next))
          );
        } catch {
          // ignore
        }
        return next;
      });
    },
    [workspaceKey]
  );

  // Lazy downscaled thumbnail cache
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsRef = useRef<Record<string, string>>({});
  const loadingThumbsRef = useRef<Set<string>>(new Set());

  const requestThumb = useCallback((entry: LocalEntry) => {
    if (thumbsRef.current[entry.path] || loadingThumbsRef.current.has(entry.path)) {
      return;
    }
    loadingThumbsRef.current.add(entry.path);
    void buildThumbnailUrl(entry)
      .then((url) => {
        thumbsRef.current[entry.path] = url;
        setThumbs((prev) => ({ ...prev, [entry.path]: url }));
      })
      .catch(() => {})
      .finally(() => {
        loadingThumbsRef.current.delete(entry.path);
      });
  }, []);

  useEffect(() => {
    return () => {
      Object.values(thumbsRef.current).forEach((u) => URL.revokeObjectURL(u));
      thumbsRef.current = {};
      loadingThumbsRef.current.clear();
    };
  }, []);

  const filteredPhotos = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = entries.filter((e) => e.kind === 'file');
    if (activeAlbum !== null) {
      list = list.filter((e) => (e.parentPath || '') === activeAlbum);
    }
    if (onlyFavorites) {
      list = list.filter((e) => favorites.has(e.path));
    }
    if (q) {
      list = list.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.parentPath.toLowerCase().includes(q)
      );
    }
    const sorted = [...list];
    if (sortBy === 'newest') sorted.sort((a, b) => b.lastModified - a.lastModified);
    else if (sortBy === 'oldest') sorted.sort((a, b) => a.lastModified - b.lastModified);
    else if (sortBy === 'size') sorted.sort((a, b) => b.size - a.size);
    else sorted.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
    return sorted;
  }, [activeAlbum, entries, favorites, onlyFavorites, query, sortBy]);

  const timelineGroups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; items: LocalEntry[] }>();
    for (const item of filteredPhotos) {
      const bucket = formatMonthBucket(item.lastModified);
      let g = map.get(bucket.key);
      if (!g) {
        g = { key: bucket.key, label: bucket.label, items: [] };
        map.set(bucket.key, g);
      }
      g.items.push(item);
    }
    return Array.from(map.values());
  }, [filteredPhotos]);

  const albumGroups = useMemo(() => {
    const map = new Map<string, { path: string; name: string; items: LocalEntry[] }>();
    for (const item of entries) {
      if (item.kind !== 'file') continue;
      const folder = item.parentPath || '';
      let g = map.get(folder);
      if (!g) {
        const label = folder ? folder.split('/').pop() || folder : rootName || 'Pasta raiz';
        g = { path: folder, name: label, items: [] };
        map.set(folder, g);
      }
      g.items.push(item);
    }
    return Array.from(map.values()).sort((a, b) => b.items.length - a.items.length);
  }, [entries, rootName]);

  const openPhotoInViewer = useCallback(
    (entry: LocalEntry) => {
      const found = filteredPhotos.findIndex((p) => p.path === entry.path);
      if (found >= 0) setViewerIndex(found);
    },
    [filteredPhotos]
  );

  if (!open) return null;

  const gridColsClass =
    density === 'compact'
      ? 'grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8'
      : density === 'large'
        ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
        : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6';

  const activeSourceLabel = dedicatedFolderName
    ? `Pasta dedicada: ${dedicatedFolderName}`
    : pinnedFolderPath
      ? `Pasta: ${pinnedFolderPath}`
      : rootName || 'HD conectado';

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
      role="region"
      aria-label="Biblioteca de Fotos"
    >
      {/* Top Header */}
      <header className="shrink-0 px-3 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={onClose}
          className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 text-xs font-medium"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Voltar</span>
        </button>

        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
            <ImageIcon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold leading-tight truncate">
              Fotos
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
              {filteredPhotos.length}{' '}
              {filteredPhotos.length === 1 ? 'foto' : 'fotos'} · {activeSourceLabel}
            </p>
          </div>
        </div>

        {/* View switcher */}
        <div
          role="tablist"
          aria-label="Modo de visualização de fotos"
          className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200/80 dark:border-slate-700"
        >
          {(
            [
              ['timeline', 'Linha do tempo', Calendar],
              ['grid', 'Grade', Grid3x3],
              ['albums', 'Álbuns', Folder],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={viewMode === id}
              onClick={() => {
                setViewMode(id);
                if (id !== 'albums') setActiveAlbum(null);
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium transition-colors ${
                viewMode === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="relative flex-1 min-w-[160px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar fotos ou pastas..."
            className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {/* Favorites filter */}
        <button
          type="button"
          onClick={() => setOnlyFavorites((v) => !v)}
          className={`h-9 px-3 rounded-xl border inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
            onlyFavorites
              ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-300'
              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Heart className={`w-3.5 h-3.5 ${onlyFavorites ? 'fill-current' : ''}`} />
          <span className="hidden md:inline">Favoritas</span>
        </button>

        {/* Sort */}
        <select
          aria-label="Ordenar fotos"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="newest">Mais recentes</option>
          <option value="oldest">Mais antigas</option>
          <option value="name">Nome (A–Z)</option>
          <option value="size">Maior tamanho</option>
        </select>

        {/* Density toggle */}
        <div className="hidden sm:inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
          <button
            type="button"
            onClick={() => setDensity('compact')}
            title="Grade compacta"
            aria-label="Grade compacta"
            className={`h-7 w-7 rounded-lg flex items-center justify-center ${
              density === 'compact'
                ? 'bg-blue-600 text-white'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDensity('medium')}
            title="Grade média"
            aria-label="Grade média"
            className={`h-7 w-7 rounded-lg flex items-center justify-center ${
              density === 'medium'
                ? 'bg-blue-600 text-white'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setDensity('large')}
            title="Grade grande"
            aria-label="Grade grande"
            className={`h-7 w-7 rounded-lg flex items-center justify-center ${
              density === 'large'
                ? 'bg-blue-600 text-white'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Folder Source Picker */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setFolderMenuOpen((v) => !v)}
            className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 text-xs font-medium"
          >
            <FolderOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="hidden lg:inline">Pasta das fotos</span>
          </button>
          {folderMenuOpen && (
            <div className="absolute right-0 mt-2 w-72 rounded-2xl border ld-glass-popover shadow-xl p-2 z-40 space-y-1">
              {onPickDedicatedOsFolder && (
                <button
                  type="button"
                  onClick={() => {
                    setFolderMenuOpen(false);
                    onPickDedicatedOsFolder();
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-2"
                >
                  <FolderOpen className="w-4 h-4 shrink-0" />
                  <span>Escolher pasta dedicada no PC...</span>
                </button>
              )}
              {dedicatedFolderName && onClearDedicatedOsFolder && (
                <button
                  type="button"
                  onClick={() => {
                    setFolderMenuOpen(false);
                    onClearDedicatedOsFolder();
                  }}
                  className="w-full px-3 py-1.5 rounded-xl text-left text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Voltar para pasta conectada ({rootName})
                </button>
              )}
              {!dedicatedFolderName && (
                <>
                  <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setFolderMenuOpen(false);
                      onSelectPinnedFolder('');
                    }}
                    className={`w-full px-3 py-1.5 rounded-xl text-left text-xs flex items-center justify-between ${
                      !pinnedFolderPath
                        ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate">Todas as fotos ({rootName})</span>
                    <span className="tabular-nums opacity-70">{totalHdPhotoCount}</span>
                  </button>
                  <div className="max-h-52 overflow-y-auto space-y-0.5">
                    {folderOptions
                      .filter((f) => f.count > 0)
                      .map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => {
                            setFolderMenuOpen(false);
                            onSelectPinnedFolder(f.path);
                          }}
                          className={`w-full px-3 py-1.5 rounded-xl text-left text-xs flex items-center justify-between gap-2 ${
                            pinnedFolderPath === f.path
                              ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="truncate">{f.path}</span>
                          <span className="tabular-nums opacity-70">{f.count}</span>
                        </button>
                      ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5">
        {entries.length === 0 ? (
          <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center max-w-md mx-auto gap-3">
            <div className="w-16 h-16 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <ImageIcon className="w-8 h-8" />
            </div>
            <h2 className="text-base font-bold">Nenhuma foto encontrada</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Conecte uma pasta com imagens (JPG, PNG, WebP, HEIC, AVIF, GIF) ou escolha uma pasta dedicada de Fotos no seu computador.
            </p>
            {onPickDedicatedOsFolder && (
              <button
                type="button"
                onClick={onPickDedicatedOsFolder}
                className="mt-1 h-10 px-4 rounded-xl ld-btn-primary text-xs font-semibold inline-flex items-center gap-2"
              >
                <FolderOpen className="w-4 h-4" />
                <span>Escolher pasta de Fotos no computador</span>
              </button>
            )}
          </div>
        ) : viewMode === 'albums' && activeAlbum === null ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
            {albumGroups.map((album) => {
              const cover = album.items[0];
              if (cover && !thumbs[cover.path]) requestThumb(cover);
              return (
                <button
                  key={album.path || '__root__'}
                  type="button"
                  onClick={() => setActiveAlbum(album.path)}
                  className="group text-left rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-400 dark:hover:border-blue-500 transition-all shadow-xs"
                >
                  <div className="aspect-[4/3] bg-slate-200 dark:bg-slate-800 overflow-hidden relative">
                    {cover && thumbs[cover.path] ? (
                      <img
                        src={thumbs[cover.path]}
                        alt={album.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-400">
                        <Folder className="w-9 h-9 opacity-60" />
                      </div>
                    )}
                    <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/70 text-white text-[11px] font-semibold tabular-nums">
                      {album.items.length}
                    </span>
                  </div>
                  <div className="p-3">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {album.name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {album.path || 'Pasta raiz'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-6">
            {activeAlbum !== null && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveAlbum(null)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Todos os álbuns</span>
                </button>
                <span className="text-sm font-semibold">
                  {activeAlbum || rootName || 'Pasta raiz'}
                </span>
              </div>
            )}

            {filteredPhotos.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500 dark:text-slate-400">
                Nenhuma foto corresponde ao filtro atual.
              </div>
            ) : viewMode === 'timeline' && activeAlbum === null ? (
              timelineGroups.map((group) => (
                <section key={group.key} className="space-y-2.5">
                  <div className="flex items-center justify-between sticky top-0 z-10 py-1 bg-slate-50/90 dark:bg-slate-950/90 backdrop-blur-xs">
                    <h2 className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200">
                      {group.label}
                    </h2>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {group.items.length}{' '}
                      {group.items.length === 1 ? 'foto' : 'fotos'}
                    </span>
                  </div>
                  <div className={`grid gap-2.5 ${gridColsClass}`}>
                    {group.items.map((item) => (
                      <LazyPhotoTile
                        key={item.path}
                        entry={item}
                        thumbUrl={thumbs[item.path]}
                        isFavorite={favorites.has(item.path)}
                        onRequestThumb={requestThumb}
                        onOpen={openPhotoInViewer}
                        onToggleFavorite={toggleFavorite}
                      />
                    ))}
                  </div>
                </section>
              ))
            ) : (
              <div className={`grid gap-2.5 ${gridColsClass}`}>
                {filteredPhotos.map((item) => (
                  <LazyPhotoTile
                    key={item.path}
                    entry={item}
                    thumbUrl={thumbs[item.path]}
                    isFavorite={favorites.has(item.path)}
                    onRequestThumb={requestThumb}
                    onOpen={openPhotoInViewer}
                    onToggleFavorite={toggleFavorite}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Full-Screen Fluid Photo Viewer + Quality Enhancer */}
      {viewerIndex !== null && filteredPhotos[viewerIndex] && (
        <FluidPhotoViewer
          images={filteredPhotos}
          initialIndex={viewerIndex}
          favorites={favorites}
          canWriteDirect={canWriteDirect}
          onToggleFavorite={toggleFavorite}
          onSaveEnhanced={onSaveEnhancedImage}
          onClose={() => setViewerIndex(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
