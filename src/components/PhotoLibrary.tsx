import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Columns2,
  Copy,
  CopyCheck,
  Crop,
  Download,
  Eye,
  EyeOff,
  FileText,
  Film,
  FlipHorizontal2,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  Grid3x3,
  Heart,
  HelpCircle,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Upload,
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
  computeStraightenInscribedScale,
  exportEnhancedImageBlob,
  isEnhanceDefault,
  isFullCropRect,
  renderEnhancedImageToCanvas,
  type ImageEnhanceSettings,
  type NormalizedCropRect,
} from '../utils/imageEnhancer';
import {
  buildPhotoThumbnail,
  copyImageElementToClipboard,
  drawImageHistogram,
  formatAspectRatioLabel,
  revokePhotoThumbUrl,
  type PhotoThumbData,
} from '../utils/photoMedia';
import {
  SUGGESTED_PHOTO_TAGS,
  loadPhotoExifIndex,
  loadPhotoTags,
  normalizeTagLabel,
  savePhotoExifIndex,
  savePhotoTags,
  scanPhotosExifMetadata,
  type PhotoExifIndexMap,
  type PhotoTagsMap,
} from '../utils/photoMetadataStore';
import { PhotoCompareModal } from './PhotoCompareModal';
import {
  CROP_ASPECT_PRESETS,
  PhotoCropOverlay,
  fitCropToAspect,
  type CropAspectPresetId,
} from './PhotoCropOverlay';
import { PhotoDuplicatesModal } from './PhotoDuplicatesModal';

function clampContextMenuPos(
  x: number,
  y: number,
  menuW = 248,
  menuH = 380
): { left: number; top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  return {
    left: Math.max(8, Math.min(x, vw - menuW - 8)),
    top: Math.max(8, Math.min(y, vh - menuH - 8)),
  };
}

export interface PhotoLibraryProps {
  open: boolean;
  onClose: () => void;
  workspaceKey: string;
  entries: LocalEntry[];
  pinnedFolderPath: string;
  dedicatedFolderName: string | null;
  driveFolderName?: string | null;
  driveLoading?: boolean;
  folderOptions: Array<{ path: string; count: number }>;
  availableAlbums?: Array<{ path: string; name: string }>;
  totalHdPhotoCount: number;
  rootName: string;
  canWriteDirect: boolean;
  onSelectPinnedFolder: (folderPath: string) => void;
  onPickDedicatedOsFolder?: () => void;
  onClearDedicatedOsFolder?: () => void;
  onPickDriveFolder?: () => void;
  onClearDriveFolder?: () => void;
  onRefreshDriveFolder?: () => void;
  onUploadPhotos?: (files: File[], targetAlbumPath: string) => Promise<void>;
  onCreateAlbum?: (albumName: string, parentPath?: string) => Promise<string | null>;
  onMovePhotosToAlbum?: (entries: LocalEntry[], targetAlbumPath: string) => Promise<void>;
  onRenamePhoto?: (entry: LocalEntry, newName: string) => Promise<void>;
  onDeletePhotos?: (entries: LocalEntry[]) => Promise<void>;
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

const SHORT_MONTH_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

function formatMonthBucket(ts: number): {
  key: string;
  label: string;
  shortLabel: string;
} {
  const d = new Date(ts || Date.now());
  const y = d.getFullYear();
  const m = d.getMonth();
  return {
    key: `${y}-${String(m + 1).padStart(2, '0')}`,
    label: `${MONTH_NAMES_PT[m]} de ${y}`,
    shortLabel: `${SHORT_MONTH_PT[m]} ${y}`,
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

function normalizeFormatGroup(ext: string): string {
  const e = ext.toLowerCase();
  if (e === 'jpg' || e === 'jpeg') return 'JPG';
  if (e === 'png') return 'PNG';
  if (e === 'webp') return 'WebP';
  if (e === 'heic' || e === 'heif') return 'HEIC';
  if (e === 'avif') return 'AVIF';
  if (e === 'gif' || e === 'svg') return 'GIF/SVG';
  return e.toUpperCase() || 'OUTRO';
}

interface LazyPhotoTileProps {
  entry: LocalEntry;
  thumb?: PhotoThumbData;
  tags?: string[];
  isFavorite: boolean;
  isSelected: boolean;
  selectionActive: boolean;
  layoutStyle: 'square' | 'natural';
  onRequestThumb: (entry: LocalEntry) => void;
  onOpen: (entry: LocalEntry) => void;
  onToggleFavorite: (path: string) => void;
  onToggleSelect: (entry: LocalEntry, shiftKey: boolean) => void;
  onContextMenu?: (e: ReactMouseEvent, entry: LocalEntry) => void;
}

function LazyPhotoTile({
  entry,
  thumb,
  tags,
  isFavorite,
  isSelected,
  selectionActive,
  layoutStyle,
  onRequestThumb,
  onOpen,
  onToggleFavorite,
  onToggleSelect,
  onContextMenu,
}: LazyPhotoTileProps) {
  const tileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (thumb) return;
    const el = tileRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entriesList) => {
        if (entriesList.some((e) => e.isIntersecting)) {
          onRequestThumb(entry);
          observer.disconnect();
        }
      },
      { rootMargin: '360px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [entry, onRequestThumb, thumb]);

  const clampedRatio = thumb
    ? Math.max(0.58, Math.min(2.1, thumb.aspectRatio || 1))
    : 4 / 3;

  return (
    <div
      ref={tileRef}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e, entry);
      }}
      style={
        layoutStyle === 'natural'
          ? { aspectRatio: `${clampedRatio}` }
          : undefined
      }
      className={`group relative overflow-hidden rounded-xl bg-slate-200/75 dark:bg-slate-800/80 transition-all duration-150 ${
        layoutStyle === 'square' ? 'aspect-square' : 'w-full break-inside-avoid mb-2.5'
      } ${
        isSelected
          ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-slate-50 dark:ring-offset-slate-950 scale-[0.98]'
          : 'border border-slate-200/60 dark:border-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700'
      }`}
    >
      <button
        type="button"
        onClick={(e) => {
          if (selectionActive || e.ctrlKey || e.metaKey || e.shiftKey) {
            e.preventDefault();
            onToggleSelect(entry, e.shiftKey);
            return;
          }
          onOpen(entry);
        }}
        className="w-full h-full block text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        aria-label={`Abrir foto ${entry.name}`}
      >
        {thumb && !thumb.failed ? (
          <img
            src={thumb.url}
            alt={entry.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.035]"
          />
        ) : thumb?.failed ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-slate-400 dark:text-slate-500 p-3 text-center">
            <ImageIcon className="w-6 h-6 opacity-60" />
            <span className="text-[11px] font-medium truncate max-w-full">
              {entry.name}
            </span>
          </div>
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-200/90 via-slate-100/70 to-slate-200/90 dark:from-slate-800 dark:via-slate-800/60 dark:to-slate-900 animate-pulse">
            <ImageIcon className="w-6 h-6 text-slate-400/60 dark:text-slate-600/70" />
          </div>
        )}

        {/* Measured Scrim Overlay */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2.5 pt-8 pb-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150">
          <p className="text-[11px] font-medium text-white truncate">
            {entry.name}
          </p>
          <p className="text-[10px] text-white/75 tabular-nums truncate">
            {formatBytes(entry.size)}
            {thumb && thumb.width > 1 ? ` · ${thumb.width}×${thumb.height}` : ''}
            {tags && tags.length > 0 ? ` · ${tags.slice(0, 2).join(', ')}` : ''}
          </p>
        </div>
      </button>

      {/* Selection checkbox (top-left) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect(entry, e.shiftKey);
        }}
        aria-label={isSelected ? `Desmarcar ${entry.name}` : `Selecionar ${entry.name}`}
        className={`absolute top-2 left-2 w-6 h-6 rounded-md flex items-center justify-center backdrop-blur-md transition-all ${
          isSelected
            ? 'bg-blue-600 text-white opacity-100 shadow-sm'
            : selectionActive
              ? 'bg-black/45 border border-white/60 text-white opacity-100 hover:bg-black/65'
              : 'bg-black/40 border border-white/50 text-white opacity-0 group-hover:opacity-100 hover:bg-black/65'
        }`}
      >
        {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
      </button>

      {/* Favorite button (top-right) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite(entry.path);
        }}
        aria-label={isFavorite ? `Desfavoritar ${entry.name}` : `Favoritar ${entry.name}`}
        className={`absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center backdrop-blur-md transition-all ${
          isFavorite
            ? 'bg-rose-500/95 text-white opacity-100 shadow-sm'
            : 'bg-black/45 text-white/90 opacity-0 group-hover:opacity-100 hover:bg-black/70'
        }`}
      >
        <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
      </button>
    </div>
  );
}

interface AlbumCollageCardProps {
  album: { path: string; name: string; items: LocalEntry[] };
  thumbs: Record<string, PhotoThumbData>;
  onRequestThumb: (entry: LocalEntry) => void;
  onSelect: () => void;
  onContextMenu?: (
    e: ReactMouseEvent,
    album: { path: string; name: string; items: LocalEntry[] }
  ) => void;
}

function AlbumCollageCard({
  album,
  thumbs,
  onRequestThumb,
  onSelect,
  onContextMenu,
}: AlbumCollageCardProps) {
  const cardRef = useRef<HTMLButtonElement>(null);
  const covers = useMemo(() => album.items.slice(0, 4), [album.items]);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entriesList) => {
        if (entriesList.some((e) => e.isIntersecting)) {
          covers.forEach((item) => {
            if (!thumbs[item.path]) onRequestThumb(item);
          });
          observer.disconnect();
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [covers, onRequestThumb, thumbs]);

  const renderSlot = (item: LocalEntry | undefined, idx: number) => {
    const t = item ? thumbs[item.path] : undefined;
    if (item && t && !t.failed) {
      return (
        <img
          key={item.path}
          src={t.url}
          alt={idx === 0 ? album.name : ''}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
        />
      );
    }
    return (
      <div
        key={item?.path ?? `empty-${idx}`}
        className="w-full h-full flex items-center justify-center bg-slate-200/80 dark:bg-slate-800 text-slate-400"
      >
        <Folder className="w-6 h-6 opacity-50" />
      </div>
    );
  };

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={onSelect}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e, album);
      }}
      className="group text-left rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500/70 dark:hover:border-blue-400/70 transition-all shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <div className="aspect-[4/3] bg-slate-200 dark:bg-slate-800 overflow-hidden relative">
        {covers.length === 1 ? (
          renderSlot(covers[0], 0)
        ) : covers.length === 2 ? (
          <div className="w-full h-full grid grid-cols-2 gap-0.5 bg-slate-100 dark:bg-slate-950">
            {covers.map((c, i) => (
              <div key={c.path} className="overflow-hidden">
                {renderSlot(c, i)}
              </div>
            ))}
          </div>
        ) : covers.length === 3 ? (
          <div className="w-full h-full grid grid-cols-2 gap-0.5 bg-slate-100 dark:bg-slate-950">
            <div className="overflow-hidden">{renderSlot(covers[0], 0)}</div>
            <div className="grid grid-rows-2 gap-0.5 overflow-hidden">
              <div className="overflow-hidden">{renderSlot(covers[1], 1)}</div>
              <div className="overflow-hidden">{renderSlot(covers[2], 2)}</div>
            </div>
          </div>
        ) : (
          <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-0.5 bg-slate-100 dark:bg-slate-950">
            {covers.map((c, i) => (
              <div key={c.path} className="overflow-hidden">
                {renderSlot(c, i)}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="px-3.5 py-3">
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
          {album.name}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
          {album.items.length} {album.items.length === 1 ? 'foto' : 'fotos'}
          {' · '}
          {album.path || 'Pasta raiz'}
        </p>
      </div>
    </button>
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
  thumbsMap?: Record<string, PhotoThumbData>;
  tagsMap?: PhotoTagsMap;
  allAvailableTags?: string[];
  initialSlideshow?: boolean;
  initialRightPanel?: 'none' | 'enhancer' | 'info';
  initialStudioTab?: 'quality' | 'crop';
  onToggleFavorite: (path: string) => void;
  onToggleTag?: (path: string, tag: string) => void;
  onRequestMoveToAlbum?: (entry: LocalEntry) => void;
  onRenamePhoto?: (entry: LocalEntry, newName: string) => Promise<void>;
  onDeletePhoto?: (entry: LocalEntry) => Promise<void>;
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

const FULL_CROP_RECT: NormalizedCropRect = { x: 0, y: 0, width: 1, height: 1 };

export function FluidPhotoViewer({
  images,
  initialIndex,
  favorites,
  canWriteDirect,
  thumbsMap,
  tagsMap,
  allAvailableTags,
  initialSlideshow = false,
  initialRightPanel = 'none',
  initialStudioTab = 'quality',
  onToggleFavorite,
  onToggleTag,
  onRequestMoveToAlbum,
  onRenamePhoto,
  onDeletePhoto,
  onSaveEnhanced,
  onClose,
  onNotify,
}: FluidPhotoViewerProps) {
  const [idx, setIdx] = useState(() =>
    Math.max(0, Math.min(initialIndex, Math.max(0, images.length - 1)))
  );
  const safeIdx = Math.max(0, Math.min(idx, Math.max(0, images.length - 1)));
  const current = images[safeIdx] ?? null;

  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [enhancedPreviewUrl, setEnhancedPreviewUrl] = useState<string | null>(null);
  const [loadingPhoto, setLoadingPhoto] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [processingEnhance, setProcessingEnhance] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [exif, setExif] = useState<ExifMetadata | null>(null);

  // Fluid view controls
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDraggingPan, setIsDraggingPan] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [straightenDeg, setStraightenDeg] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [cropRect, setCropRect] = useState<NormalizedCropRect>(FULL_CROP_RECT);
  const [cropPreset, setCropPreset] = useState<CropAspectPresetId>('free');
  const [studioTab, setStudioTab] = useState<'quality' | 'crop'>(initialStudioTab);
  const [viewerTagDraft, setViewerTagDraft] = useState('');
  const [slideshow, setSlideshow] = useState(initialSlideshow);
  const [slideshowIntervalMs, setSlideshowIntervalMs] = useState<3000 | 5000 | 8000>(4000 as 3000 | 5000 | 8000);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [rightPanel, setRightPanel] = useState<'none' | 'enhancer' | 'info'>(
    initialRightPanel
  );
  const [showFilmstrip, setShowFilmstrip] = useState(true);
  const [immersiveMode, setImmersiveMode] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [copyingImg, setCopyingImg] = useState(false);
  const [copiedCoords, setCopiedCoords] = useState(false);
  const [viewerMenu, setViewerMenu] = useState<{ left: number; top: number } | null>(
    null
  );
  const [viewerRenameDraft, setViewerRenameDraft] = useState<string | null>(null);
  const [viewerConfirmDelete, setViewerConfirmDelete] = useState(false);
  const [viewerActionBusy, setViewerActionBusy] = useState(false);
  const viewerMenuRef = useRef<HTMLDivElement>(null);

  // Built-in Quality Enhancer state
  const [settings, setSettings] = useState<ImageEnhanceSettings>({
    ...DEFAULT_IMAGE_ENHANCE,
  });
  const [activePresetId, setActivePresetId] = useState<string>('original');
  const [exportFormat, setExportFormat] = useState<'jpg' | 'png' | 'webp'>('jpg');
  const [compareSplit, setCompareSplit] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [holdingOriginal, setHoldingOriginal] = useState(false);

  // Local fallback filmstrip thumbnail cache (used when caller didn't pass thumbsMap)
  const [localThumbs, setLocalThumbs] = useState<Record<string, PhotoThumbData>>({});
  const localThumbsRef = useRef<Record<string, PhotoThumbData>>({});
  const loadingLocalThumbsRef = useRef<Set<string>>(new Set());

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const histogramCanvasRef = useRef<HTMLCanvasElement>(null);
  const activeFilmThumbRef = useRef<HTMLButtonElement>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const preloadCacheRef = useRef<Map<string, string>>(new Map());
  const draggingPanRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    mode: 'pan' | 'swipe';
  } | null>(null);
  const draggingSplitRef = useRef(false);
  const swipeOffsetRef = useRef(0);
  const [swipeOffset, setSwipeOffset] = useState(0);

  // Keep valid slideshow interval values
  useEffect(() => {
    if (
      slideshowIntervalMs !== 3000 &&
      slideshowIntervalMs !== 5000 &&
      slideshowIntervalMs !== 8000
    ) {
      setSlideshowIntervalMs(3000);
    }
  }, [slideshowIntervalMs]);

  const isEnhanced = !isEnhanceDefault(settings);
  const hasCropEdit = !isFullCropRect(cropRect);
  const hasGeometryEdit =
    rotation !== 0 || flipH || straightenDeg !== 0 || hasCropEdit;
  const hasVisualTransform = isEnhanced || hasGeometryEdit;
  const isCropModeActive = rightPanel === 'enhancer' && studioTab === 'crop';

  const getThumbUrl = useCallback(
    (path: string): string | undefined =>
      thumbsMap?.[path]?.url || localThumbs[path]?.url,
    [localThumbs, thumbsMap]
  );

  const goPrev = useCallback(() => {
    if (images.length <= 1) return;
    setIdx((prev) => (prev - 1 + images.length) % images.length);
  }, [images.length]);

  const goNext = useCallback(() => {
    if (images.length <= 1) return;
    setIdx((prev) => (prev + 1) % images.length);
  }, [images.length]);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  // Compute zoom factor corresponding to true 1:1 native pixel view
  const toggleOneToOneZoom = useCallback(() => {
    if (!dims || !stageRef.current) {
      setZoom((z) => (z > 1.05 ? 1 : 2));
      setPan({ x: 0, y: 0 });
      return;
    }
    if (zoom > 1.05) {
      resetView();
      return;
    }
    const rect = stageRef.current.getBoundingClientRect();
    const fitW = Math.max(1, rect.width - 32);
    const fitH = Math.max(1, rect.height - 32);
    const rotated = rotation % 180 !== 0;
    const natW = rotated ? dims.h : dims.w;
    const natH = rotated ? dims.w : dims.h;
    const fitScale = Math.min(fitW / natW, fitH / natH, 1);
    const nativeZoom = fitScale < 1 ? Math.min(6, Math.max(1.5, 1 / fitScale)) : 2;
    setZoom(Math.round(nativeZoom * 100) / 100);
    setPan({ x: 0, y: 0 });
  }, [dims, resetView, rotation, zoom]);

  // Zoom anchored smoothly toward a specific stage client point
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

  // Auto-center active thumbnail in filmstrip
  useEffect(() => {
    if (!showFilmstrip || immersiveMode) return;
    activeFilmThumbRef.current?.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [idx, immersiveMode, showFilmstrip]);

  // Generate filmstrip thumbnails for nearby photos when not already cached
  useEffect(() => {
    if (!showFilmstrip || images.length <= 1) return;
    let cancelled = false;
    const start = Math.max(0, idx - 10);
    const end = Math.min(images.length, idx + 14);
    const slice = images.slice(start, end);

    void (async () => {
      for (const item of slice) {
        if (cancelled) return;
        if (
          thumbsMap?.[item.path] ||
          localThumbsRef.current[item.path] ||
          loadingLocalThumbsRef.current.has(item.path)
        ) {
          continue;
        }
        loadingLocalThumbsRef.current.add(item.path);
        try {
          const data = await buildPhotoThumbnail(item, 180);
          if (cancelled) {
            revokePhotoThumbUrl(data.url);
            return;
          }
          localThumbsRef.current[item.path] = data;
          setLocalThumbs((prev) => ({ ...prev, [item.path]: data }));
        } catch {
          // ignore
        } finally {
          loadingLocalThumbsRef.current.delete(item.path);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [idx, images, showFilmstrip, thumbsMap]);

  useEffect(() => {
    return () => {
      Object.values(localThumbsRef.current).forEach((t) =>
        revokePhotoThumbUrl(t.url)
      );
      localThumbsRef.current = {};
      loadingLocalThumbsRef.current.clear();
    };
  }, []);

  // Preload 2 neighbor images in each direction for instantaneous zero-flicker navigation
  useEffect(() => {
    if (images.length <= 1) return;
    let cancelled = false;
    const neighborIndices = [
      (idx + 1) % images.length,
      (idx - 1 + images.length) % images.length,
      (idx + 2) % images.length,
      (idx - 2 + images.length) % images.length,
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
          if (preloadCacheRef.current.size > 10) {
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
    setLoadFailed(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSwipeOffset(0);
    setRotation(0);
    setStraightenDeg(0);
    setFlipH(false);
    setCropRect(FULL_CROP_RECT);
    setCropPreset('free');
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
        if (!cancelled) {
          setLoadingPhoto(false);
          setLoadFailed(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (createdLocalUrl && !preloadCacheRef.current.has(current.path)) {
        URL.revokeObjectURL(createdLocalUrl);
      }
    };
  }, [current]);

  // Draw live RGB histogram whenever info panel is open and image is loaded
  useEffect(() => {
    if (rightPanel !== 'info' || !loadedImageRef.current || !histogramCanvasRef.current) {
      return;
    }
    drawImageHistogram(loadedImageRef.current, histogramCanvasRef.current);
  }, [rightPanel, originalUrl, dims]);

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
            maxDimension: 1600,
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
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [settings, originalUrl]);

  // Slideshow timer
  useEffect(() => {
    if (!slideshow || images.length <= 1) return;
    const t = window.setInterval(goNext, slideshowIntervalMs);
    return () => window.clearInterval(t);
  }, [goNext, images.length, slideshow, slideshowIntervalMs]);

  // Keep fullscreen state synced with browser exit (e.g. Esc)
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Close viewer right-click menu on outside click
  useEffect(() => {
    if (!viewerMenu) return;
    const onDown = (e: PointerEvent) => {
      if (viewerMenuRef.current && !viewerMenuRef.current.contains(e.target as Node)) {
        setViewerMenu(null);
      }
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [viewerMenu]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA')
      ) {
        if (e.key === 'Escape' && viewerRenameDraft !== null) {
          e.preventDefault();
          setViewerRenameDraft(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (viewerMenu) {
          setViewerMenu(null);
        } else if (viewerRenameDraft !== null) {
          setViewerRenameDraft(null);
        } else if (viewerConfirmDelete) {
          setViewerConfirmDelete(false);
        } else if (showShortcuts) {
          setShowShortcuts(false);
        } else if (immersiveMode) {
          setImmersiveMode(false);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomTowardPoint(zoom + 0.4);
      } else if (e.key === '-') {
        e.preventDefault();
        zoomTowardPoint(zoom - 0.4);
      } else if (e.key === '0') {
        e.preventDefault();
        resetView();
      } else if (e.key === '1') {
        e.preventDefault();
        toggleOneToOneZoom();
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        setRotation((r) => (e.shiftKey ? (r + 270) % 360 : (r + 90) % 360));
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setFlipH((f) => !f);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFilmstrip((v) => !v);
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setRightPanel((p) => (p === 'info' ? 'none' : 'info'));
      } else if (e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setRightPanel((p) => (p === 'enhancer' ? 'none' : 'enhancer'));
      } else if (e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setImmersiveMode((v) => !v);
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((v) => !v);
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
  }, [
    goNext,
    goPrev,
    immersiveMode,
    isEnhanced,
    onClose,
    resetView,
    showShortcuts,
    toggleOneToOneZoom,
    viewerConfirmDelete,
    viewerMenu,
    viewerRenameDraft,
    zoom,
    zoomTowardPoint,
  ]);

  // Pointer drag for pan, swipe & split comparison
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
        if (draggingPanRef.current.mode === 'pan') {
          setPan({
            x: draggingPanRef.current.origX + dx,
            y: draggingPanRef.current.origY + dy,
          });
        } else {
          swipeOffsetRef.current = dx;
          setSwipeOffset(dx);
        }
      }
    };
    const onUp = () => {
      if (draggingPanRef.current?.mode === 'swipe') {
        const delta = swipeOffsetRef.current;
        if (Math.abs(delta) >= 68 && images.length > 1) {
          if (delta < 0) goNext();
          else goPrev();
        }
        swipeOffsetRef.current = 0;
        setSwipeOffset(0);
      }
      draggingPanRef.current = null;
      draggingSplitRef.current = false;
      setIsDraggingPan(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [goNext, goPrev, images.length]);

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

  const applyPreset = (presetId: string) => {
    const preset = IMAGE_ENHANCE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(preset.id);
    setSettings({ ...preset.settings });
    if (preset.id !== 'original') {
      setRightPanel('enhancer');
    }
  };

  const patchSetting = <K extends keyof ImageEnhanceSettings>(
    key: K,
    value: ImageEnhanceSettings[K]
  ) => {
    setActivePresetId('custom');
    setSettings((prev) => ({ ...prev, [key]: value }));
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
        title: 'Não foi possível baixar a foto',
      });
    }
  };

  const handleCopyImage = async () => {
    if (!loadedImageRef.current) return;
    setCopyingImg(true);
    try {
      const ok = await copyImageElementToClipboard(loadedImageRef.current);
      onNotify?.(
        ok
          ? { type: 'success', title: 'Imagem copiada para a área de transferência' }
          : {
              type: 'warning',
              title: 'Cópia direta não suportada neste navegador',
            }
      );
    } catch {
      onNotify?.({
        type: 'error',
        title: 'Falha ao copiar imagem',
      });
    } finally {
      setCopyingImg(false);
    }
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
          straightenDeg,
          flipH,
          crop: cropRect,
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
          title: 'Imagem editada baixada',
          description: `${suggestedName} (${width}×${height} px).`,
        });
      }
      setConfirmOverwrite(false);
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Falha ao salvar imagem',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  if (!current) return null;

  const fallbackThumbUrl = getThumbUrl(current.path);
  const activeDisplayUrl =
    holdingOriginal || !enhancedPreviewUrl
      ? originalUrl || fallbackThumbUrl
      : enhancedPreviewUrl;
  const isFav = favorites.has(current.path);
  const swapAxes = rotation % 180 !== 0;
  const orientedW = dims ? (swapAxes ? dims.h : dims.w) : null;
  const orientedH = dims ? (swapAxes ? dims.w : dims.h) : null;
  const orientedAspect =
    orientedW && orientedH ? orientedW / Math.max(1, orientedH) : 1;
  const outWidth = orientedW
    ? Math.max(1, Math.round(orientedW * cropRect.width * settings.upscale))
    : null;
  const outHeight = orientedH
    ? Math.max(1, Math.round(orientedH * cropRect.height * settings.upscale))
    : null;
  const aspectLabel = dims ? formatAspectRatioLabel(dims.w, dims.h) : '';
  const straightenZoom =
    orientedW && orientedH
      ? computeStraightenInscribedScale(orientedW, orientedH, straightenDeg)
      : 1;
  const imageTransform = `translate3d(${pan.x + swipeOffset}px, ${pan.y}px, 0) scale(${
    flipH ? -zoom * straightenZoom : zoom * straightenZoom
  }, ${zoom * straightenZoom}) rotate(${rotation + straightenDeg}deg)`;
  const lockedCropAspect = (() => {
    const preset = CROP_ASPECT_PRESETS.find((p) => p.id === cropPreset);
    if (!preset || preset.ratio === null) return null;
    return preset.ratio === -1 ? orientedAspect : preset.ratio;
  })();
  const currentPhotoTags = tagsMap?.[current.path] ?? [];

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[85] bg-[#050505] text-slate-100 flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Visualizador de fotos: ${current.name}`}
    >
      {/* Slideshow top hairline indicator */}
      {slideshow && (
        <div className="h-0.5 w-full bg-white/10 overflow-hidden shrink-0">
          <div
            key={`${idx}-${slideshowIntervalMs}`}
            className="h-full bg-blue-500 origin-left animate-pulse"
          />
        </div>
      )}

      {/* Top Toolbar (hidden in immersive mode) */}
      {!immersiveMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-5 py-2.5 bg-black/80 border-b border-white/10 backdrop-blur-md shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/15 inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Voltar</span>
            </button>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-semibold text-white truncate max-w-[170px] sm:max-w-[340px]">
                {current.name}
              </h2>
              <p className="text-[11px] text-slate-400 tabular-nums truncate">
                {idx + 1} / {images.length}
                {dims ? ` · ${dims.w}×${dims.h}` : ''}
                {aspectLabel ? ` (${aspectLabel})` : ''}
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
              className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                activePresetId === 'auto-hd'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-blue-600 hover:bg-blue-500 text-white'
              }`}
              title="Otimizar nitidez, exposição e cores em 1 clique"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Auto HD</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (rightPanel === 'enhancer' && studioTab === 'quality') {
                  setRightPanel('none');
                } else {
                  setStudioTab('quality');
                  setRightPanel('enhancer');
                }
              }}
              className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                rightPanel === 'enhancer' && studioTab === 'quality'
                  ? 'bg-white text-slate-950'
                  : 'bg-white/10 hover:bg-white/15 text-slate-100'
              }`}
              title="Abrir estúdio de ajustes (E)"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Ajustar</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (rightPanel === 'enhancer' && studioTab === 'crop') {
                  setRightPanel('none');
                } else {
                  setCompareSplit(false);
                  resetView();
                  setStudioTab('crop');
                  setRightPanel('enhancer');
                }
              }}
              className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                isCropModeActive
                  ? 'bg-white text-slate-950'
                  : 'bg-white/10 hover:bg-white/15 text-slate-100'
              }`}
              title="Cortar e endireitar foto"
            >
              <Crop className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Cortar</span>
            </button>

            {isEnhanced && (
              <button
                type="button"
                onClick={() => setCompareSplit((v) => !v)}
                className={`h-8 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  compareSplit
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/10 hover:bg-white/15 text-slate-100'
                }`}
                title="Dividir tela Antes / Depois"
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Antes / Depois</span>
              </button>
            )}

            <div className="h-5 w-px bg-white/15 mx-0.5 hidden sm:block" />

            {/* Zoom controls */}
            <button
              type="button"
              onClick={() => zoomTowardPoint(zoom - 0.4)}
              aria-label="Diminuir zoom"
              title="Diminuir zoom (-)"
              className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={toggleOneToOneZoom}
              title="Alternar Ajustar à tela (0) / 100% real (1)"
              className="h-8 px-2 rounded-lg bg-white/5 hover:bg-white/15 text-[11px] font-mono tabular-nums text-slate-200 min-w-[48px] text-center transition-colors"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomTowardPoint(zoom + 0.4)}
              aria-label="Aumentar zoom"
              title="Aumentar zoom (+)"
              className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
            >
              <ZoomIn className="w-4 h-4" />
            </button>

            {/* Transform controls */}
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 270) % 360)}
              aria-label="Girar 90 graus para esquerda"
              title="Girar esquerda (Shift+R)"
              className="hidden sm:flex h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 items-center justify-center"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              aria-label="Girar 90 graus para direita"
              title="Girar direita (R)"
              className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setFlipH((f) => !f)}
              aria-label="Espelhar horizontalmente"
              title="Espelhar horizontal (M)"
              className={`hidden sm:flex h-8 w-8 rounded-lg items-center justify-center transition-colors ${
                flipH
                  ? 'bg-blue-600 text-white'
                  : 'bg-white/10 hover:bg-white/15 text-slate-100'
              }`}
            >
              <FlipHorizontal2 className="w-4 h-4" />
            </button>

            <div className="h-5 w-px bg-white/15 mx-0.5 hidden sm:block" />

            {/* Actions */}
            <button
              type="button"
              onClick={() => onToggleFavorite(current.path)}
              aria-label={isFav ? 'Remover dos favoritos' : 'Favoritar foto'}
              title={isFav ? 'Remover dos favoritos' : 'Favoritar'}
              className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
                isFav ? 'bg-rose-500 text-white' : 'bg-white/10 hover:bg-white/15'
              }`}
            >
              <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadOriginal()}
              aria-label="Baixar foto original"
              title="Baixar original"
              className="hidden md:flex h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 items-center justify-center"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSlideshow((s) => !s)}
              aria-label={slideshow ? 'Pausar apresentação' : 'Iniciar apresentação'}
              title="Apresentação (Espaço)"
              className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
                slideshow ? 'bg-emerald-500 text-slate-950' : 'bg-white/10 hover:bg-white/15'
              }`}
            >
              {slideshow ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            {slideshow && (
              <button
                type="button"
                onClick={() =>
                  setSlideshowIntervalMs((ms) =>
                    ms === 3000 ? 5000 : ms === 5000 ? 8000 : 3000
                  )
                }
                title="Alterar tempo da apresentação"
                className="h-8 px-2 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono tabular-nums text-emerald-300"
              >
                {slideshowIntervalMs / 1000}s
              </button>
            )}
            {images.length > 1 && (
              <button
                type="button"
                onClick={() => setShowFilmstrip((v) => !v)}
                aria-label={showFilmstrip ? 'Ocultar tira de miniaturas' : 'Mostrar tira de miniaturas'}
                title="Tira de miniaturas (F)"
                className={`hidden sm:flex h-8 w-8 rounded-lg items-center justify-center transition-colors ${
                  showFilmstrip
                    ? 'bg-white/20 text-white'
                    : 'bg-white/10 hover:bg-white/15 text-slate-300'
                }`}
              >
                <Film className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setRightPanel((p) => (p === 'info' ? 'none' : 'info'))
              }
              aria-label="Detalhes e histograma da foto"
              title="Detalhes e EXIF (I)"
              className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors ${
                rightPanel === 'info'
                  ? 'bg-white text-slate-950'
                  : 'bg-white/10 hover:bg-white/15'
              }`}
            >
              <Info className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setImmersiveMode(true)}
              aria-label="Modo imersivo sem barras"
              title="Ocultar barras (H)"
              className="hidden lg:flex h-8 w-8 rounded-lg bg-white/10 hover:bg-white/15 items-center justify-center"
            >
              <EyeOff className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowShortcuts((v) => !v)}
              aria-label="Atalhos de teclado"
              title="Atalhos (?)"
              className={`hidden lg:flex h-8 w-8 rounded-lg items-center justify-center transition-colors ${
                showShortcuts
                  ? 'bg-white text-slate-950'
                  : 'bg-white/10 hover:bg-white/15'
              }`}
            >
              <HelpCircle className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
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
              title="Fechar (Esc)"
              className="h-8 w-8 rounded-lg bg-white/10 hover:bg-red-500/85 flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Viewer + Optional Enhancer / Info Side Panel */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Floating restore button in immersive mode */}
        {immersiveMode && (
          <div className="absolute top-3 right-3 z-30 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setImmersiveMode(false)}
              className="h-9 px-3 rounded-lg bg-black/70 hover:bg-black/90 border border-white/15 text-xs font-medium text-white backdrop-blur-md inline-flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Mostrar controles (H)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar visualizador"
              className="h-9 w-9 rounded-lg bg-black/70 hover:bg-red-600 border border-white/15 text-white backdrop-blur-md flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Image Canvas Stage */}
        <div
          ref={stageRef}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setViewerMenu(clampContextMenuPos(e.clientX, e.clientY, 240, 420));
          }}
          className={`relative flex-1 min-w-0 flex items-center justify-center overflow-hidden bg-[#050505] touch-none ${
            zoom > 1
              ? isDraggingPan
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-default'
          }`}
          onWheel={(e) => {
            if (isCropModeActive) return;
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
            zoomTowardPoint(zoom * factor, e.clientX, e.clientY);
          }}
          onPointerDown={(e) => {
            if (viewerMenu) setViewerMenu(null);
            if (compareSplit || isCropModeActive || e.button !== 0) return;
            if (zoom > 1) {
              setIsDraggingPan(true);
              draggingPanRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origX: pan.x,
                origY: pan.y,
                mode: 'pan',
              };
            } else if (images.length > 1) {
              draggingPanRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origX: 0,
                origY: 0,
                mode: 'swipe',
              };
            }
          }}
          onDoubleClick={(e) => {
            if (compareSplit || isCropModeActive) return;
            if (zoom > 1.05) {
              resetView();
            } else {
              zoomTowardPoint(2.4, e.clientX, e.clientY);
            }
          }}
        >
          {loadFailed ? (
            <div className="flex flex-col items-center gap-3 text-slate-400 p-6 text-center max-w-sm">
              <ImageIcon className="w-10 h-10 opacity-50" />
              <p className="text-sm font-medium text-slate-200">
                Não foi possível carregar esta imagem
              </p>
              <p className="text-xs text-slate-400 truncate max-w-full">
                {current.name}
              </p>
            </div>
          ) : isCropModeActive && activeDisplayUrl ? (
            <div className="relative w-full h-full flex items-center justify-center p-6">
              <div
                style={{
                  aspectRatio: `${orientedAspect}`,
                  maxWidth: '100%',
                  maxHeight: '100%',
                  height: orientedAspect < 1 ? '100%' : 'auto',
                  width: orientedAspect >= 1 ? '100%' : 'auto',
                }}
                className="relative flex items-center justify-center overflow-hidden bg-black shadow-2xl"
              >
                <img
                  src={activeDisplayUrl}
                  alt={current.name}
                  draggable={false}
                  style={{
                    transform: `scale(${flipH ? -straightenZoom : straightenZoom}, ${straightenZoom}) rotate(${rotation + straightenDeg}deg)`,
                  }}
                  className="max-w-full max-h-full w-full h-full object-contain pointer-events-none transition-transform duration-100"
                />
                <PhotoCropOverlay
                  crop={cropRect}
                  imageAspect={orientedAspect}
                  lockedAspect={lockedCropAspect}
                  onChange={setCropRect}
                />
              </div>
            </div>
          ) : compareSplit && originalUrl && enhancedPreviewUrl ? (
            <div className="relative w-full h-full flex items-center justify-center p-4">
              {/* Enhanced image (full background) */}
              <img
                src={enhancedPreviewUrl}
                alt={`${current.name} (melhorada)`}
                draggable={false}
                style={{ transform: imageTransform }}
                className={`max-w-full max-h-full object-contain ${
                  isDraggingPan ? '' : 'transition-transform duration-150 ease-out'
                }`}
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
                  style={{ transform: imageTransform }}
                  className={`max-w-full max-h-full object-contain ${
                    isDraggingPan ? '' : 'transition-transform duration-150 ease-out'
                  }`}
                />
              </div>

              {/* Draggable vertical split bar */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  draggingSplitRef.current = true;
                }}
                style={{ left: `${splitPos}%` }}
                className="absolute inset-y-0 w-0.5 -ml-px bg-white/95 shadow-[0_0_16px_rgba(0,0,0,0.85)] cursor-ew-resize z-20 flex items-center justify-center"
              >
                <div className="w-8 h-8 rounded-full bg-white text-slate-950 shadow-xl flex items-center justify-center text-xs font-bold">
                  ⇄
                </div>
              </div>

              <span className="absolute top-3 left-3 z-10 px-2.5 py-1 rounded-md bg-black/75 text-[11px] font-semibold text-white backdrop-blur-sm">
                Original
              </span>
              <span className="absolute top-3 right-3 z-10 px-2.5 py-1 rounded-md bg-blue-600/90 text-[11px] font-semibold text-white backdrop-blur-sm">
                Melhorada
              </span>
            </div>
          ) : activeDisplayUrl ? (
            <img
              key={current.path}
              src={activeDisplayUrl}
              alt={current.name}
              draggable={false}
              style={{
                transform: imageTransform,
                clipPath: hasCropEdit
                  ? `inset(${cropRect.y * 100}% ${(1 - cropRect.x - cropRect.width) * 100}% ${(1 - cropRect.y - cropRect.height) * 100}% ${cropRect.x * 100}%)`
                  : undefined,
              }}
              className={`max-w-[calc(100%-2rem)] max-h-[calc(100%-2rem)] object-contain will-change-transform ${
                isDraggingPan || swipeOffset !== 0
                  ? ''
                  : 'transition-transform duration-150 ease-out'
              } ${loadingPhoto && !originalUrl ? 'opacity-75 blur-[1px]' : 'opacity-100'}`}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
              <span className="text-xs">Carregando imagem...</span>
            </div>
          )}

          {/* Subtle loading spinner overlay when upgrading from thumb to full-res */}
          {loadingPhoto && activeDisplayUrl && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-md bg-black/75 border border-white/10 text-[11px] text-slate-200 inline-flex items-center gap-2 backdrop-blur-md">
              <Loader2 className="w-3 h-3 animate-spin text-blue-400" />
              <span>Carregando alta resolução...</span>
            </div>
          )}

          {/* Processing indicator */}
          {processingEnhance && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-md bg-black/85 border border-white/15 text-xs text-blue-300 inline-flex items-center gap-2 shadow-lg backdrop-blur-md">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Aprimorando imagem...</span>
            </div>
          )}

          {/* Bottom floating bar: Zoom reset OR hold-to-compare */}
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2">
            {zoom > 1.05 && (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/80 border border-white/15 text-[11px] text-white backdrop-blur-md shadow-lg">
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

            {isEnhanced && !compareSplit && (
              <button
                type="button"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setHoldingOriginal(true);
                }}
                onPointerUp={() => setHoldingOriginal(false)}
                onPointerLeave={() => setHoldingOriginal(false)}
                className="px-3 py-1.5 rounded-lg bg-black/80 hover:bg-black border border-white/15 text-[11px] font-medium text-white backdrop-blur-md shadow-lg"
              >
                {holdingOriginal
                  ? 'Mostrando Original'
                  : 'Segure (ou tecla C) para ver Original'}
              </button>
            )}
          </div>

          {/* Keyboard Shortcuts Floating Card */}
          {showShortcuts && !immersiveMode && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 right-3 z-30 w-64 rounded-xl bg-slate-900/95 border border-white/15 shadow-2xl p-3.5 text-xs backdrop-blur-md space-y-2"
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <span className="font-semibold text-white">Atalhos do visualizador</span>
                <button
                  type="button"
                  onClick={() => setShowShortcuts(false)}
                  className="text-slate-400 hover:text-white"
                  aria-label="Fechar atalhos"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <dl className="space-y-1.5 text-[11px]">
                {[
                  ['← / →', 'Foto anterior / próxima'],
                  ['Roda / + / -', 'Zoom no cursor'],
                  ['Duplo clique', 'Ampliar / ajustar'],
                  ['0 / 1', 'Ajustar tela / 100% real'],
                  ['R / Shift+R', 'Girar direita / esquerda'],
                  ['M', 'Espelhar horizontal'],
                  ['Espaço', 'Slideshow'],
                  ['F', 'Mostrar/ocultar miniaturas'],
                  ['E / I', 'Ajustes / Detalhes EXIF'],
                  ['H', 'Modo imersivo'],
                  ['C', 'Segurar para original'],
                ].map(([keyLabel, desc]) => (
                  <div key={keyLabel} className="flex items-center justify-between gap-2">
                    <dt className="font-mono text-blue-300">{keyLabel}</dt>
                    <dd className="text-slate-300 text-right">{desc}</dd>
                  </div>
                ))}
              </dl>
            </div>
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
                className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/55 hover:bg-black/85 border border-white/10 text-white flex items-center justify-center backdrop-blur-md transition-transform hover:scale-105"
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
                className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/55 hover:bg-black/85 border border-white/10 text-white flex items-center justify-center backdrop-blur-md transition-transform hover:scale-105"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            </>
          )}
        </div>

        {/* Built-in Image Quality & Crop Studio Sidebar */}
        {!immersiveMode && rightPanel === 'enhancer' && (
          <aside
            aria-label="Estúdio de edição e melhoria da imagem"
            className="w-80 shrink-0 bg-slate-950 border-l border-white/10 flex flex-col min-h-0"
          >
            <div className="px-4 py-3 border-b border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Wand2 className="w-4 h-4 text-blue-400" />
                  <h3 className="text-xs font-semibold text-white">
                    Estúdio de fotos
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  {hasVisualTransform && (
                    <button
                      type="button"
                      onClick={() => {
                        applyPreset('original');
                        setRotation(0);
                        setStraightenDeg(0);
                        setFlipH(false);
                        setCropRect(FULL_CROP_RECT);
                        setCropPreset('free');
                      }}
                      className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Resetar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRightPanel('none')}
                    aria-label="Fechar painel de ajustes"
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Studio Mode Tabs: Quality vs Crop & Straighten */}
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-900 border border-white/10">
                <button
                  type="button"
                  onClick={() => setStudioTab('quality')}
                  className={`h-7 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    studioTab === 'quality'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Qualidade</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCompareSplit(false);
                    resetView();
                    setStudioTab('crop');
                  }}
                  className={`h-7 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    studioTab === 'crop'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Crop className="w-3.5 h-3.5" />
                  <span>Cortar e Girar</span>
                </button>
              </div>
            </div>

            {studioTab === 'crop' ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-5">
                {/* Aspect Ratio Presets */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-300">
                      Proporção do corte
                    </p>
                    {outWidth && outHeight && (
                      <span className="text-[11px] font-mono text-blue-300 tabular-nums">
                        {outWidth}×{outHeight}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {CROP_ASPECT_PRESETS.map((preset) => {
                      const active = cropPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setCropPreset(preset.id);
                            if (preset.ratio === null) return;
                            const targetRatio =
                              preset.ratio === -1 ? orientedAspect : preset.ratio;
                            setCropRect(fitCropToAspect(targetRatio, orientedAspect));
                          }}
                          className={`h-8 rounded-lg text-xs font-medium border transition-colors ${
                            active
                              ? 'bg-blue-600 border-blue-400 text-white'
                              : 'bg-slate-900 border-white/10 text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  {hasCropEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setCropRect(FULL_CROP_RECT);
                        setCropPreset('free');
                      }}
                      className="text-[11px] text-slate-400 hover:text-white"
                    >
                      Restaurar enquadramento completo
                    </button>
                  )}
                </div>

                {/* Fine Horizon Straighten */}
                <div className="space-y-2 pt-3 border-t border-white/10">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-300">
                      Endireitar horizonte
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-blue-300 tabular-nums">
                        {straightenDeg > 0 ? `+${straightenDeg}°` : `${straightenDeg}°`}
                      </span>
                      {straightenDeg !== 0 && (
                        <button
                          type="button"
                          onClick={() => setStraightenDeg(0)}
                          className="text-[11px] text-slate-400 hover:text-white"
                        >
                          0°
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    min={-45}
                    max={45}
                    step={0.5}
                    value={straightenDeg}
                    onChange={(e) => setStraightenDeg(Number(e.target.value))}
                    className="w-full accent-blue-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                    <span>-45°</span>
                    <span>0°</span>
                    <span>+45°</span>
                  </div>
                </div>

                {/* 90° Rotate & Horizontal Flip */}
                <div className="space-y-2 pt-3 border-t border-white/10">
                  <p className="text-xs font-semibold text-slate-300">
                    Orientação (gravada ao salvar)
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRotation((r) => (r + 270) % 360)}
                      className="h-9 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/10 text-xs text-slate-200 inline-flex items-center justify-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>-90°</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRotation((r) => (r + 90) % 360)}
                      className="h-9 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/10 text-xs text-slate-200 inline-flex items-center justify-center gap-1"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      <span>+90°</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFlipH((f) => !f)}
                      className={`h-9 rounded-lg border text-xs inline-flex items-center justify-center gap-1 transition-colors ${
                        flipH
                          ? 'bg-blue-600 border-blue-400 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 border-white/10 text-slate-200'
                      }`}
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" />
                      <span>Espelhar</span>
                    </button>
                  </div>
                </div>

                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Arraste os cantos ou bordas sobre a foto para recortar. Ao salvar, o
                  corte, o alinhamento, a rotação e os ajustes de qualidade são aplicados
                  juntos no arquivo.
                </p>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-5">
                {/* Presets */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-slate-300">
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
                              : 'bg-slate-900 border-white/10 text-slate-300 hover:bg-slate-800 hover:text-white'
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
                    <span className="text-xs font-semibold text-slate-300">
                      Resolução de saída
                    </span>
                    {outWidth && outHeight && (
                      <span className="text-[11px] font-mono text-blue-300 tabular-nums">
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
                            : 'bg-slate-900 border-white/10 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {factor === 1 ? '1× Original' : `${factor}× HD`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Fine Sliders */}
                <div className="space-y-3">
                  <p className="text-xs font-semibold text-slate-300">
                    Ajustes finos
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
                        className="w-full accent-blue-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Save Footer */}
            <div className="p-4 border-t border-white/10 bg-black/50 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-400">Formato da cópia</span>
                <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-white/10">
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
                disabled={saving || !hasVisualTransform}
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

              {canWriteDirect &&
                (confirmOverwrite ? (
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
                    disabled={saving || !hasVisualTransform}
                    onClick={() => setConfirmOverwrite(true)}
                    className="w-full h-8 rounded-lg border border-white/15 hover:bg-white/10 disabled:opacity-35 text-xs font-medium text-slate-200 transition-colors"
                  >
                    Substituir arquivo original
                  </button>
                ))}
            </div>
          </aside>
        )}

        {/* EXIF / Metadata + Histogram Sidebar */}
        {!immersiveMode && rightPanel === 'info' && (
          <aside className="w-80 shrink-0 bg-slate-950 border-l border-white/10 flex flex-col min-h-0 text-xs">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
              <h3 className="font-semibold text-white">Detalhes da foto</h3>
              <button
                type="button"
                onClick={() => setRightPanel('none')}
                aria-label="Fechar painel de detalhes"
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Live RGB Histogram */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Histograma RGB</span>
                  <span className="font-mono text-[10px]">Sombras · Médios · Altas</span>
                </div>
                <div className="rounded-lg bg-black border border-white/10 p-2">
                  <canvas
                    ref={histogramCanvasRef}
                    width={256}
                    height={76}
                    className="w-full h-[76px] block"
                  />
                </div>
              </div>

              {/* File & Dimensions Metadata */}
              <dl className="space-y-2.5 text-slate-300">
                <div>
                  <dt className="text-slate-500 text-[11px]">Arquivo</dt>
                  <dd className="break-all font-medium text-white mt-0.5">
                    {current.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 text-[11px]">Pasta</dt>
                  <dd className="break-all mt-0.5">{current.parentPath || '/'}</dd>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <dt className="text-slate-500 text-[11px]">Tamanho</dt>
                    <dd className="tabular-nums mt-0.5">{formatBytes(current.size)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 text-[11px]">Formato</dt>
                    <dd className="mt-0.5 uppercase">{current.extension || '—'}</dd>
                  </div>
                </div>
                {dims && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <dt className="text-slate-500 text-[11px]">Dimensões</dt>
                      <dd className="tabular-nums mt-0.5">
                        {dims.w} × {dims.h} px
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 text-[11px]">Proporção / MP</dt>
                      <dd className="tabular-nums mt-0.5">
                        {aspectLabel || '—'} · {((dims.w * dims.h) / 1_000_000).toFixed(1)} MP
                      </dd>
                    </div>
                  </div>
                )}
                <div>
                  <dt className="text-slate-500 text-[11px]">Modificado em</dt>
                  <dd className="tabular-nums mt-0.5">
                    {formatDate(current.lastModified)}
                  </dd>
                </div>

                {exif?.make && (
                  <div className="pt-2 border-t border-white/10">
                    <dt className="text-slate-500 text-[11px]">Câmera</dt>
                    <dd className="text-white mt-0.5">
                      {[exif.make, exif.model].filter(Boolean).join(' ')}
                    </dd>
                  </div>
                )}
                {exif?.dateTime && (
                  <div>
                    <dt className="text-slate-500 text-[11px]">Data da captura</dt>
                    <dd className="tabular-nums mt-0.5">{exif.dateTime}</dd>
                  </div>
                )}
                {(exif?.iso || exif?.fNumber || exif?.exposureTime || exif?.focalLength) && (
                  <div>
                    <dt className="text-slate-500 text-[11px]">Exposição</dt>
                    <dd className="font-mono tabular-nums text-[11px] text-slate-200 mt-0.5">
                      {[
                        exif.fNumber ? `f/${exif.fNumber}` : null,
                        exif.exposureTime ? `${exif.exposureTime}s` : null,
                        exif.iso ? `ISO ${exif.iso}` : null,
                        exif.focalLength ? `${exif.focalLength}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  </div>
                )}
                {exif?.hasGps &&
                  exif.gpsLat !== undefined &&
                  exif.gpsLng !== undefined && (
                    <div className="pt-2 border-t border-white/10">
                      <dt className="text-slate-500 text-[11px]">Localização GPS</dt>
                      <dd className="mt-1 flex items-center justify-between gap-2">
                        <span className="font-mono tabular-nums text-[11px] text-amber-300">
                          {exif.gpsLat}, {exif.gpsLng}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(
                              `${exif.gpsLat}, ${exif.gpsLng}`
                            );
                            setCopiedCoords(true);
                            window.setTimeout(() => setCopiedCoords(false), 1600);
                          }}
                          className="text-[11px] text-blue-400 hover:text-blue-300 shrink-0"
                        >
                          {copiedCoords ? 'Copiado' : 'Copiar'}
                        </button>
                      </dd>
                    </div>
                  )}
              </dl>

              {/* Custom Photo Tags inside Details Drawer */}
              {onToggleTag && (
                <div className="pt-3 border-t border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 text-[11px] font-medium">
                      Etiquetas
                    </span>
                    <span className="text-[10px] text-slate-500 tabular-nums">
                      {currentPhotoTags.length} ativas
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(
                      new Set([
                        ...currentPhotoTags,
                        ...(allAvailableTags ?? []),
                        ...SUGGESTED_PHOTO_TAGS,
                      ])
                    )
                      .slice(0, 10)
                      .map((tag) => {
                        const active = currentPhotoTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => onToggleTag(current.path, tag)}
                            className={`h-6 px-2 rounded-md text-[11px] font-medium border transition-colors ${
                              active
                                ? 'bg-blue-600/25 border-blue-400 text-blue-200'
                                : 'bg-white/5 border-white/10 text-slate-400 hover:text-white hover:bg-white/10'
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = normalizeTagLabel(viewerTagDraft);
                      if (!clean) return;
                      if (!currentPhotoTags.includes(clean)) {
                        onToggleTag(current.path, clean);
                      }
                      setViewerTagDraft('');
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="text"
                      value={viewerTagDraft}
                      onChange={(e) => setViewerTagDraft(e.target.value)}
                      placeholder="Nova etiqueta..."
                      className="flex-1 h-7 px-2.5 rounded-md bg-slate-900 border border-white/10 text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <button
                      type="submit"
                      disabled={!viewerTagDraft.trim()}
                      className="h-7 px-2.5 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-[11px] font-medium text-white"
                    >
                      Adicionar
                    </button>
                  </form>
                </div>
              )}

              {/* Quick file actions */}
              <div className="pt-3 border-t border-white/10 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadOriginal()}
                  className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar</span>
                </button>
                <button
                  type="button"
                  disabled={copyingImg}
                  onClick={() => void handleCopyImage()}
                  className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  {copyingImg ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>Copiar</span>
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Collapsible Synchronized Bottom Filmstrip */}
      {!immersiveMode && showFilmstrip && images.length > 1 && (
        <div
          aria-label="Miniaturas das fotos"
          className="h-[76px] px-4 border-t border-white/10 bg-black/85 backdrop-blur-md flex items-center gap-2 overflow-x-auto shrink-0"
        >
          {images.map((item, i) => {
            const active = i === idx;
            const tUrl = getThumbUrl(item.path);
            const itemFav = favorites.has(item.path);
            return (
              <button
                key={item.path}
                ref={active ? activeFilmThumbRef : undefined}
                type="button"
                onClick={() => setIdx(i)}
                title={item.name}
                aria-label={`Ver foto ${i + 1}: ${item.name}`}
                aria-current={active ? 'true' : undefined}
                className={`relative w-13 h-13 rounded-lg overflow-hidden shrink-0 border-2 transition-all duration-150 ${
                  active
                    ? 'border-blue-500 scale-105 opacity-100 shadow-md'
                    : 'border-transparent opacity-55 hover:opacity-95'
                }`}
              >
                {tUrl ? (
                  <img
                    src={tUrl}
                    alt={item.name}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-slate-900 flex items-center justify-center text-[10px] font-mono text-slate-500 uppercase">
                    {item.extension || 'IMG'}
                  </div>
                )}
                {itemFav && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500 shadow"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Right-Click Context Menu inside Full-Screen Viewer */}
      {viewerMenu && current && (
        <div
          ref={viewerMenuRef}
          role="menu"
          style={{ left: viewerMenu.left, top: viewerMenu.top }}
          className="fixed z-[95] w-60 rounded-xl border border-white/15 bg-slate-900/95 text-slate-100 shadow-2xl backdrop-blur-md p-1.5 text-xs space-y-0.5 ld-animate-pop"
        >
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              applyPreset(activePresetId === 'auto-hd' ? 'original' : 'auto-hd');
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span>
              {activePresetId === 'auto-hd' ? 'Desativar Auto HD' : 'Auto HD (1 clique)'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              setImmersiveMode(false);
              setStudioTab('quality');
              setRightPanel('enhancer');
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>Estúdio de melhoria</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              setImmersiveMode(false);
              setCompareSplit(false);
              resetView();
              setStudioTab('crop');
              setRightPanel('enhancer');
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <Crop className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>Cortar e endireitar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              setImmersiveMode(false);
              setRightPanel('info');
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <Info className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>Detalhes, EXIF e etiquetas</span>
          </button>

          <div className="my-1 border-t border-white/10" />

          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              toggleOneToOneZoom();
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <ZoomIn className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>{zoom > 1.05 ? 'Ajustar à tela (0)' : 'Zoom 100% real (1)'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              setRotation((r) => (r + 90) % 360);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <RotateCw className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>Girar 90° direita (R)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              setRotation((r) => (r + 270) % 360);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>Girar 90° esquerda</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              setFlipH((f) => !f);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <FlipHorizontal2 className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>Espelhar horizontal (M)</span>
          </button>

          <div className="my-1 border-t border-white/10" />

          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              onToggleFavorite(current.path);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <Heart
              className={`w-3.5 h-3.5 shrink-0 ${
                isFav ? 'fill-rose-500 text-rose-500' : 'text-slate-300'
              }`}
            />
            <span>{isFav ? 'Remover dos favoritos' : 'Favoritar foto'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              void handleCopyImage();
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <Copy className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>Copiar imagem</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              void handleDownloadOriginal();
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            <Download className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span>Baixar original</span>
          </button>

          {onRequestMoveToAlbum && canWriteDirect && (
            <button
              type="button"
              onClick={() => {
                setViewerMenu(null);
                onRequestMoveToAlbum(current);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
            >
              <FolderInput className="w-3.5 h-3.5 text-slate-300 shrink-0" />
              <span>Mover para álbum...</span>
            </button>
          )}
          {onRenamePhoto && canWriteDirect && (
            <button
              type="button"
              onClick={() => {
                setViewerMenu(null);
                setViewerRenameDraft(current.name);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
            >
              <Pencil className="w-3.5 h-3.5 text-slate-300 shrink-0" />
              <span>Renomear foto...</span>
            </button>
          )}
          {onDeletePhoto && canWriteDirect && (
            <button
              type="button"
              onClick={() => {
                setViewerMenu(null);
                setViewerConfirmDelete(true);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg hover:bg-rose-500/20 text-rose-300 flex items-center gap-2 text-left"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Excluir foto</span>
            </button>
          )}

          <div className="my-1 border-t border-white/10" />

          <button
            type="button"
            onClick={() => {
              setViewerMenu(null);
              setImmersiveMode((v) => !v);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-white/10 flex items-center gap-2 text-left"
          >
            {immersiveMode ? (
              <Eye className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            ) : (
              <EyeOff className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            )}
            <span>{immersiveMode ? 'Mostrar barras (H)' : 'Modo imersivo (H)'}</span>
          </button>
        </div>
      )}

      {/* Viewer Inline Rename Modal */}
      {viewerRenameDraft !== null && current && onRenamePhoto && (
        <div
          className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !viewerActionBusy && setViewerRenameDraft(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = viewerRenameDraft.trim();
              if (!trimmed || trimmed === current.name) {
                setViewerRenameDraft(null);
                return;
              }
              setViewerActionBusy(true);
              try {
                await onRenamePhoto(current, trimmed);
                setViewerRenameDraft(null);
              } finally {
                setViewerActionBusy(false);
              }
            }}
            className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-900 text-slate-100 p-5 shadow-2xl space-y-4"
          >
            <h3 className="text-sm font-bold text-white">Renomear foto</h3>
            <input
              type="text"
              autoFocus
              value={viewerRenameDraft}
              onChange={(e) => setViewerRenameDraft(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-white/15 text-xs text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={viewerActionBusy}
                onClick={() => setViewerRenameDraft(null)}
                className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={viewerActionBusy || !viewerRenameDraft.trim()}
                className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                {viewerActionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Salvar</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Viewer Inline Delete Confirmation Modal */}
      {viewerConfirmDelete && current && onDeletePhoto && (
        <div
          className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !viewerActionBusy && setViewerConfirmDelete(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-900 text-slate-100 p-5 shadow-2xl space-y-4"
          >
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-white">Excluir foto?</h3>
              <p className="text-xs text-slate-400 break-all">
                {current.name}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={viewerActionBusy}
                onClick={() => setViewerConfirmDelete(false)}
                className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={viewerActionBusy}
                onClick={async () => {
                  setViewerActionBusy(true);
                  try {
                    await onDeletePhoto(current);
                    setViewerConfirmDelete(false);
                    if (images.length <= 1) onClose();
                  } finally {
                    setViewerActionBusy(false);
                  }
                }}
                className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                {viewerActionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Excluir</span>
              </button>
            </div>
          </div>
        </div>
      )}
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
  driveFolderName = null,
  driveLoading = false,
  folderOptions,
  availableAlbums,
  totalHdPhotoCount,
  rootName,
  canWriteDirect,
  onSelectPinnedFolder,
  onPickDedicatedOsFolder,
  onClearDedicatedOsFolder,
  onPickDriveFolder,
  onClearDriveFolder,
  onRefreshDriveFolder,
  onUploadPhotos,
  onCreateAlbum,
  onMovePhotosToAlbum,
  onRenamePhoto,
  onDeletePhotos,
  onSaveEnhancedImage,
  onNotify,
}: PhotoLibraryProps) {
  const [viewMode, setViewMode] = useState<'timeline' | 'grid' | 'albums'>('timeline');
  const [density, setDensity] = useState<'compact' | 'medium' | 'large'>('medium');
  const [layoutStyle, setLayoutStyle] = useState<'natural' | 'square'>('natural');
  const [query, setQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [formatFilter, setFormatFilter] = useState<string>('ALL');
  const [tagFilter, setTagFilter] = useState<string>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [cameraFilter, setCameraFilter] = useState<string>('ALL');
  const [onlyWithGps, setOnlyWithGps] = useState(false);
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name' | 'size'>('newest');
  const [activeAlbum, setActiveAlbum] = useState<string | null>(null);
  const [viewerState, setViewerState] = useState<{
    images: LocalEntry[];
    index: number;
    slideshow?: boolean;
    rightPanel?: 'none' | 'enhancer' | 'info';
    studioTab?: 'quality' | 'crop';
  } | null>(null);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const folderMenuRef = useRef<HTMLDivElement>(null);

  // Upload, albums, compare, duplicates & tags modals
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [dragDropActive, setDragDropActive] = useState(false);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [compareEntries, setCompareEntries] = useState<LocalEntry[] | null>(null);
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  const [createAlbumOpen, setCreateAlbumOpen] = useState(false);
  const [newAlbumDraft, setNewAlbumDraft] = useState('');
  const [moveTargets, setMoveTargets] = useState<LocalEntry[] | null>(null);
  const [moveNewAlbumDraft, setMoveNewAlbumDraft] = useState('');
  const [tagModalTargets, setTagModalTargets] = useState<LocalEntry[] | null>(null);
  const [tagDraftInput, setTagDraftInput] = useState('');

  // Custom tags & EXIF metadata index (persisted per workspace)
  const [tagsMap, setTagsMap] = useState<PhotoTagsMap>(() =>
    loadPhotoTags(workspaceKey)
  );
  const [exifIndex, setExifIndex] = useState<PhotoExifIndexMap>(() =>
    loadPhotoExifIndex(workspaceKey)
  );
  const [exifScanning, setExifScanning] = useState(false);

  useEffect(() => {
    setTagsMap(loadPhotoTags(workspaceKey));
    setExifIndex(loadPhotoExifIndex(workspaceKey));
    setTagFilter('ALL');
    setYearFilter('ALL');
    setCameraFilter('ALL');
    setOnlyWithGps(false);
  }, [workspaceKey]);

  const toggleTagForPaths = useCallback(
    (paths: string[], rawTag: string) => {
      const clean = normalizeTagLabel(rawTag);
      if (!clean || paths.length === 0) return;
      setTagsMap((prev) => {
        const next: PhotoTagsMap = { ...prev };
        const allHave = paths.every((p) => (prev[p] ?? []).includes(clean));
        for (const p of paths) {
          const cur = prev[p] ?? [];
          if (allHave) {
            const filtered = cur.filter((t) => t !== clean);
            if (filtered.length > 0) next[p] = filtered;
            else delete next[p];
          } else if (!cur.includes(clean)) {
            next[p] = [...cur, clean];
          }
        }
        savePhotoTags(workspaceKey, next);
        return next;
      });
    },
    [workspaceKey]
  );

  const handleScanExifIndex = useCallback(async () => {
    if (exifScanning) return;
    setExifScanning(true);
    try {
      const updated = await scanPhotosExifMetadata(entries, exifIndex, {
        maxEntries: 350,
        onProgress: (_done, _total, partial) => {
          setExifIndex(partial);
        },
      });
      setExifIndex(updated);
      savePhotoExifIndex(workspaceKey, updated);
      onNotify?.({
        type: 'success',
        title: 'Metadados EXIF atualizados',
        description: 'Filtros de câmera, ano e GPS prontos para uso.',
      });
    } finally {
      setExifScanning(false);
    }
  }, [entries, exifIndex, exifScanning, onNotify, workspaceKey]);

  // Silently index local JPEGs (fast, no network) so camera/GPS filters populate automatically
  useEffect(() => {
    if (!open || driveFolderName || entries.length === 0) return;
    const unindexedLocalJpegs = entries.filter(
      (e) =>
        e.kind === 'file' &&
        !exifIndex[e.path] &&
        ['jpg', 'jpeg'].includes(e.extension.toLowerCase())
    );
    if (unindexedLocalJpegs.length === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void scanPhotosExifMetadata(unindexedLocalJpegs.slice(0, 60), exifIndex, {
        signal: controller.signal,
        maxEntries: 60,
      }).then((updated) => {
        if (!controller.signal.aborted) {
          setExifIndex(updated);
          savePhotoExifIndex(workspaceKey, updated);
        }
      });
    }, 600);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // Only kick off when workspace or photo count changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveFolderName, entries.length, open, workspaceKey]);

  // Right-click context menus + inline dialogs
  const [photoContextMenu, setPhotoContextMenu] = useState<{
    entry: LocalEntry;
    left: number;
    top: number;
  } | null>(null);
  const [albumContextMenu, setAlbumContextMenu] = useState<{
    album: { path: string; name: string; items: LocalEntry[] };
    left: number;
    top: number;
  } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [renameTarget, setRenameTarget] = useState<LocalEntry | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTargets, setDeleteTargets] = useState<LocalEntry[] | null>(null);
  const [fileActionBusy, setFileActionBusy] = useState(false);

  // Batch selection state
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const lastSelectedPathRef = useRef<string | null>(null);

  // Close context menus on outside click or Escape
  useEffect(() => {
    if (!photoContextMenu && !albumContextMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setPhotoContextMenu(null);
        setAlbumContextMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPhotoContextMenu(null);
        setAlbumContextMenu(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [albumContextMenu, photoContextMenu]);

  // Close folder menu on outside click or Escape
  useEffect(() => {
    if (!folderMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (folderMenuRef.current && !folderMenuRef.current.contains(e.target as Node)) {
        setFolderMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setFolderMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [folderMenuOpen]);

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

  const persistFavorites = useCallback(
    (next: Set<string>) => {
      try {
        localStorage.setItem(
          `${PHOTO_FAVS_PREFIX}${workspaceKey}`,
          JSON.stringify(Array.from(next))
        );
      } catch {
        // ignore
      }
    },
    [workspaceKey]
  );

  const toggleFavorite = useCallback(
    (path: string) => {
      setFavorites((prev) => {
        const next = new Set(prev);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        persistFavorites(next);
        return next;
      });
    },
    [persistFavorites]
  );

  // Concurrency-throttled thumbnail + aspect ratio cache
  const [thumbs, setThumbs] = useState<Record<string, PhotoThumbData>>({});
  const thumbsRef = useRef<Record<string, PhotoThumbData>>({});
  const loadingThumbsRef = useRef<Set<string>>(new Set());

  const requestThumb = useCallback((entry: LocalEntry) => {
    if (thumbsRef.current[entry.path] || loadingThumbsRef.current.has(entry.path)) {
      return;
    }
    loadingThumbsRef.current.add(entry.path);
    void buildPhotoThumbnail(entry, 480)
      .then((data) => {
        thumbsRef.current[entry.path] = data;
        setThumbs((prev) => ({ ...prev, [entry.path]: data }));
      })
      .catch(() => {
        const failedData: PhotoThumbData = {
          url: '',
          width: 1,
          height: 1,
          aspectRatio: 1,
          failed: true,
        };
        thumbsRef.current[entry.path] = failedData;
        setThumbs((prev) => ({ ...prev, [entry.path]: failedData }));
      })
      .finally(() => {
        loadingThumbsRef.current.delete(entry.path);
      });
  }, []);

  useEffect(() => {
    return () => {
      Object.values(thumbsRef.current).forEach((t) => {
        revokePhotoThumbUrl(t.url);
      });
      thumbsRef.current = {};
      loadingThumbsRef.current.clear();
    };
  }, []);

  const availableFormats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      if (e.kind !== 'file') continue;
      const grp = normalizeFormatGroup(e.extension);
      counts.set(grp, (counts.get(grp) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [entries]);

  const favoriteCount = useMemo(() => {
    let n = 0;
    for (const e of entries) {
      if (e.kind === 'file' && favorites.has(e.path)) n += 1;
    }
    return n;
  }, [entries, favorites]);

  const availableYears = useMemo(() => {
    const counts = new Map<number, number>();
    for (const e of entries) {
      if (e.kind !== 'file') continue;
      const yr =
        exifIndex[e.path]?.year ??
        (e.lastModified ? new Date(e.lastModified).getFullYear() : undefined);
      if (yr) counts.set(yr, (counts.get(yr) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[0] - a[0]);
  }, [entries, exifIndex]);

  const availableCameras = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      if (e.kind !== 'file') continue;
      const cam = exifIndex[e.path]?.camera;
      if (cam) counts.set(cam, (counts.get(cam) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [entries, exifIndex]);

  const gpsPhotoCount = useMemo(() => {
    let n = 0;
    for (const e of entries) {
      if (e.kind === 'file' && exifIndex[e.path]?.hasGps) n += 1;
    }
    return n;
  }, [entries, exifIndex]);

  const unindexedJpegCount = useMemo(() => {
    let n = 0;
    for (const e of entries) {
      if (
        e.kind === 'file' &&
        !exifIndex[e.path] &&
        ['jpg', 'jpeg'].includes(e.extension.toLowerCase())
      ) {
        n += 1;
      }
    }
    return n;
  }, [entries, exifIndex]);

  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      if (e.kind !== 'file') continue;
      const list = tagsMap[e.path];
      if (!list) continue;
      for (const t of list) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [entries, tagsMap]);

  const allTagNames = useMemo(
    () => availableTags.map(([tag]) => tag),
    [availableTags]
  );

  const filteredPhotos = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = entries.filter((e) => e.kind === 'file');
    if (activeAlbum !== null) {
      list = list.filter((e) => (e.parentPath || '') === activeAlbum);
    }
    if (onlyFavorites) {
      list = list.filter((e) => favorites.has(e.path));
    }
    if (formatFilter !== 'ALL') {
      list = list.filter((e) => normalizeFormatGroup(e.extension) === formatFilter);
    }
    if (tagFilter !== 'ALL') {
      list = list.filter((e) => (tagsMap[e.path] ?? []).includes(tagFilter));
    }
    if (yearFilter !== 'ALL') {
      const targetYr = Number(yearFilter);
      list = list.filter((e) => {
        const yr =
          exifIndex[e.path]?.year ??
          (e.lastModified ? new Date(e.lastModified).getFullYear() : 0);
        return yr === targetYr;
      });
    }
    if (cameraFilter !== 'ALL') {
      list = list.filter((e) => exifIndex[e.path]?.camera === cameraFilter);
    }
    if (onlyWithGps) {
      list = list.filter((e) => Boolean(exifIndex[e.path]?.hasGps));
    }
    if (q) {
      list = list.filter((e) => {
        const photoTags = tagsMap[e.path] ?? [];
        const cam = exifIndex[e.path]?.camera ?? '';
        return (
          e.name.toLowerCase().includes(q) ||
          e.parentPath.toLowerCase().includes(q) ||
          cam.toLowerCase().includes(q) ||
          photoTags.some((t) => t.toLowerCase().includes(q))
        );
      });
    }
    const sorted = [...list];
    if (sortBy === 'newest') sorted.sort((a, b) => b.lastModified - a.lastModified);
    else if (sortBy === 'oldest') sorted.sort((a, b) => a.lastModified - b.lastModified);
    else if (sortBy === 'size') sorted.sort((a, b) => b.size - a.size);
    else sorted.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
    return sorted;
  }, [
    activeAlbum,
    cameraFilter,
    entries,
    exifIndex,
    favorites,
    formatFilter,
    onlyFavorites,
    onlyWithGps,
    query,
    sortBy,
    tagFilter,
    tagsMap,
    yearFilter,
  ]);

  const timelineGroups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; label: string; shortLabel: string; items: LocalEntry[] }
    >();
    for (const item of filteredPhotos) {
      const bucket = formatMonthBucket(item.lastModified);
      let g = map.get(bucket.key);
      if (!g) {
        g = {
          key: bucket.key,
          label: bucket.label,
          shortLabel: bucket.shortLabel,
          items: [],
        };
        map.set(bucket.key, g);
      }
      g.items.push(item);
    }
    return Array.from(map.values());
  }, [filteredPhotos]);

  const albumGroups = useMemo(() => {
    const map = new Map<string, { path: string; name: string; items: LocalEntry[] }>();
    if (availableAlbums) {
      for (const alb of availableAlbums) {
        if (!map.has(alb.path)) {
          map.set(alb.path, {
            path: alb.path,
            name: alb.name || alb.path.split('/').pop() || rootName || 'Pasta raiz',
            items: [],
          });
        }
      }
    }
    for (const item of entries) {
      if (item.kind !== 'file') continue;
      const folder = item.parentPath || '';
      let g = map.get(folder);
      if (!g) {
        const label = folder
          ? folder.split('/').pop() || folder
          : driveFolderName || dedicatedFolderName || rootName || 'Pasta raiz';
        g = { path: folder, name: label, items: [] };
        map.set(folder, g);
      }
      g.items.push(item);
    }
    return Array.from(map.values()).sort((a, b) => {
      if (b.items.length !== a.items.length) return b.items.length - a.items.length;
      return a.name.localeCompare(b.name, 'pt-BR', { numeric: true });
    });
  }, [availableAlbums, dedicatedFolderName, driveFolderName, entries, rootName]);

  const handleToggleSelect = useCallback(
    (entry: LocalEntry, shiftKey: boolean) => {
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastSelectedPathRef.current) {
          const a = filteredPhotos.findIndex(
            (p) => p.path === lastSelectedPathRef.current
          );
          const b = filteredPhotos.findIndex((p) => p.path === entry.path);
          if (a >= 0 && b >= 0) {
            const [lo, hi] = a < b ? [a, b] : [b, a];
            for (let i = lo; i <= hi; i += 1) {
              next.add(filteredPhotos[i].path);
            }
            return next;
          }
        }
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        lastSelectedPathRef.current = entry.path;
        return next;
      });
    },
    [filteredPhotos]
  );

  const selectedEntries = useMemo(
    () => filteredPhotos.filter((p) => selectedPaths.has(p.path)),
    [filteredPhotos, selectedPaths]
  );

  const handleBatchFavorite = useCallback(() => {
    if (selectedEntries.length === 0) return;
    const allFav = selectedEntries.every((e) => favorites.has(e.path));
    setFavorites((prev) => {
      const next = new Set(prev);
      selectedEntries.forEach((e) => {
        if (allFav) next.delete(e.path);
        else next.add(e.path);
      });
      persistFavorites(next);
      return next;
    });
    onNotify?.({
      type: 'success',
      title: allFav
        ? `${selectedEntries.length} foto(s) removida(s) dos favoritos`
        : `${selectedEntries.length} foto(s) adicionada(s) aos favoritos`,
    });
  }, [favorites, onNotify, persistFavorites, selectedEntries]);

  const handleBatchDownload = useCallback(async () => {
    if (selectedEntries.length === 0) return;
    for (const item of selectedEntries) {
      try {
        const { blob } = await resolveRenderableImageBlob(item);
        downloadBlobAsFile(blob, item.name);
      } catch {
        // continue with remaining files
      }
    }
    onNotify?.({
      type: 'success',
      title: `Download iniciado para ${selectedEntries.length} foto(s)`,
    });
  }, [onNotify, selectedEntries]);

  const openPhotoInViewer = useCallback(
    (
      entry: LocalEntry,
      opts?: {
        slideshow?: boolean;
        rightPanel?: 'none' | 'enhancer' | 'info';
        studioTab?: 'quality' | 'crop';
      }
    ) => {
      const found = filteredPhotos.findIndex((p) => p.path === entry.path);
      if (found >= 0) {
        setViewerState({
          images: filteredPhotos,
          index: found,
          slideshow: opts?.slideshow,
          rightPanel: opts?.rightPanel,
          studioTab: opts?.studioTab,
        });
      } else {
        setViewerState({
          images: [entry],
          index: 0,
          slideshow: opts?.slideshow,
          rightPanel: opts?.rightPanel,
          studioTab: opts?.studioTab,
        });
      }
    },
    [filteredPhotos]
  );

  const handleUploadFilesList = useCallback(
    async (rawFiles: FileList | File[]) => {
      if (!onUploadPhotos || !canWriteDirect) return;
      const list = Array.from(rawFiles).filter(
        (f) =>
          f.type.startsWith('image/') ||
          /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|svg)$/i.test(f.name)
      );
      if (list.length === 0) {
        onNotify?.({
          type: 'warning',
          title: 'Nenhuma imagem válida selecionada',
          description: 'Selecione arquivos JPG, PNG, WebP, HEIC, AVIF ou GIF.',
        });
        return;
      }
      const targetAlbum =
        activeAlbum !== null
          ? activeAlbum
          : !driveFolderName && !dedicatedFolderName
            ? pinnedFolderPath
            : '';
      setUploadingPhotos(true);
      try {
        await onUploadPhotos(list, targetAlbum);
      } finally {
        setUploadingPhotos(false);
      }
    },
    [
      activeAlbum,
      canWriteDirect,
      dedicatedFolderName,
      driveFolderName,
      onNotify,
      onUploadPhotos,
      pinnedFolderPath,
    ]
  );

  const handleDragEnter = useCallback(
    (e: ReactDragEvent) => {
      if (!onUploadPhotos || !canWriteDirect) return;
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setDragDropActive(true);
    },
    [canWriteDirect, onUploadPhotos]
  );

  const handleDragOver = useCallback(
    (e: ReactDragEvent) => {
      if (!onUploadPhotos || !canWriteDirect) return;
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    [canWriteDirect, onUploadPhotos]
  );

  const handleDragLeave = useCallback(
    (e: ReactDragEvent) => {
      if (!onUploadPhotos || !canWriteDirect) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setDragDropActive(false);
      }
    },
    [canWriteDirect, onUploadPhotos]
  );

  const handleDropFiles = useCallback(
    (e: ReactDragEvent) => {
      if (!onUploadPhotos || !canWriteDirect) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragDropActive(false);
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        void handleUploadFilesList(e.dataTransfer.files);
      }
    },
    [canWriteDirect, handleUploadFilesList, onUploadPhotos]
  );

  const handleCopyPhotoToClipboard = useCallback(
    async (entry: LocalEntry) => {
      try {
        const { blob } = await resolveRenderableImageBlob(entry);
        const url = URL.createObjectURL(blob);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Falha ao carregar imagem'));
            el.src = url;
          });
          const ok = await copyImageElementToClipboard(img);
          onNotify?.(
            ok
              ? {
                  type: 'success',
                  title: 'Imagem copiada para a área de transferência',
                  description: entry.name,
                }
              : {
                  type: 'warning',
                  title: 'Cópia direta de imagem não suportada neste navegador',
                }
          );
        } finally {
          URL.revokeObjectURL(url);
        }
      } catch {
        onNotify?.({
          type: 'error',
          title: 'Não foi possível copiar a imagem',
        });
      }
    },
    [onNotify]
  );

  const handleDownloadEntries = useCallback(
    async (targets: LocalEntry[]) => {
      if (targets.length === 0) return;
      for (const item of targets) {
        try {
          const { blob } = await resolveRenderableImageBlob(item);
          downloadBlobAsFile(blob, item.name);
        } catch {
          // continue
        }
      }
      onNotify?.({
        type: 'success',
        title:
          targets.length === 1
            ? 'Foto baixada'
            : `Download iniciado para ${targets.length} fotos`,
        description: targets.length === 1 ? targets[0].name : undefined,
      });
    },
    [onNotify]
  );

  const handlePhotoContextMenu = useCallback(
    (e: ReactMouseEvent, entry: LocalEntry) => {
      setAlbumContextMenu(null);
      const pos = clampContextMenuPos(e.clientX, e.clientY, 252, 410);
      setPhotoContextMenu({ entry, ...pos });
    },
    []
  );

  const handleAlbumContextMenu = useCallback(
    (
      e: ReactMouseEvent,
      album: { path: string; name: string; items: LocalEntry[] }
    ) => {
      setPhotoContextMenu(null);
      const pos = clampContextMenuPos(e.clientX, e.clientY, 240, 210);
      setAlbumContextMenu({ album, ...pos });
    },
    []
  );

  const scrollToMonth = useCallback((monthKey: string) => {
    const el = document.getElementById(`photo-month-${monthKey}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  if (!open) return null;

  const gridColsClass =
    density === 'compact'
      ? 'grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8'
      : density === 'large'
        ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
        : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6';

  const masonryColsClass =
    density === 'compact'
      ? 'columns-2 sm:columns-4 md:columns-5 lg:columns-7 gap-2.5'
      : density === 'large'
        ? 'columns-1 sm:columns-2 md:columns-3 lg:columns-3 gap-3.5'
        : 'columns-2 sm:columns-3 md:columns-4 lg:columns-5 gap-3';

  const activeSourceLabel = driveFolderName
    ? `Google Drive: ${driveFolderName}`
    : dedicatedFolderName
      ? `Pasta dedicada: ${dedicatedFolderName}`
      : pinnedFolderPath
        ? `Pasta: ${pinnedFolderPath}`
        : rootName || 'HD conectado';

  const isSelectionActive = selectionMode || selectedPaths.size > 0;
  const activeContextTargets = photoContextMenu
    ? selectedPaths.has(photoContextMenu.entry.path) && selectedEntries.length > 1
      ? selectedEntries
      : [photoContextMenu.entry]
    : [];

  const hasActiveFilters = Boolean(
    query ||
      onlyFavorites ||
      formatFilter !== 'ALL' ||
      tagFilter !== 'ALL' ||
      yearFilter !== 'ALL' ||
      cameraFilter !== 'ALL' ||
      onlyWithGps
  );

  const clearAllFilters = () => {
    setQuery('');
    setOnlyFavorites(false);
    setFormatFilter('ALL');
    setTagFilter('ALL');
    setYearFilter('ALL');
    setCameraFilter('ALL');
    setOnlyWithGps(false);
  };

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDropFiles}
      className="fixed inset-0 z-[60] bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
      role="region"
      aria-label="Biblioteca de Fotos"
    >
      {/* Hidden File Picker for Uploading Photos */}
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/*,.heic,.heif,.avif"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUploadFilesList(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Drag & Drop Upload Overlay */}
      {dragDropActive && (
        <div className="fixed inset-0 z-[95] bg-blue-950/75 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="w-full max-w-md rounded-2xl border-2 border-dashed border-blue-400 bg-slate-950/90 text-white p-8 text-center space-y-3 shadow-2xl">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-600/25 text-blue-300 flex items-center justify-center">
              <Upload className="w-7 h-7" />
            </div>
            <h3 className="text-base font-bold">Solte as fotos aqui para enviar</h3>
            <p className="text-xs text-slate-300">
              Destino:{' '}
              <span className="font-semibold text-white">
                {activeAlbum || activeSourceLabel}
              </span>
            </p>
          </div>
        </div>
      )}
      {/* Top Header (elevated stacking context z-30 above main z-0) */}
      <header className="relative z-30 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
        {/* Primary Navigation Row */}
        <div className="px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Voltar</span>
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                <ImageIcon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-bold leading-tight tracking-tight truncate">
                  Fotos
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums inline-flex items-center gap-1.5 max-w-full">
                  {driveFolderName && (
                    <Cloud className="w-3 h-3 text-blue-500 shrink-0" />
                  )}
                  <span className="truncate">
                    {driveLoading
                      ? `Sincronizando ${driveFolderName || 'Google Drive'}...`
                      : `${filteredPhotos.length} ${
                          filteredPhotos.length === 1 ? 'foto' : 'fotos'
                        } · ${activeSourceLabel}`}
                  </span>
                </p>
              </div>
            </div>
          </div>

          {/* Center View Switcher */}
          <div
            role="tablist"
            aria-label="Modo de visualização de fotos"
            className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 border border-slate-200/80 dark:border-slate-700 shrink-0"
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
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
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

          {/* Right Primary Controls */}
          <div className="flex items-center gap-2 shrink-0">
            {onUploadPhotos && canWriteDirect && (
              <button
                type="button"
                disabled={uploadingPhotos}
                onClick={() => uploadInputRef.current?.click()}
                title="Enviar fotos para esta pasta ou álbum"
                className="h-9 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                {uploadingPhotos ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {uploadingPhotos ? 'Enviando...' : 'Enviar fotos'}
                </span>
              </button>
            )}

            {driveFolderName && onRefreshDriveFolder && (
              <button
                type="button"
                disabled={driveLoading}
                onClick={onRefreshDriveFolder}
                title="Atualizar fotos do Google Drive"
                aria-label="Atualizar fotos do Google Drive"
                className="h-9 w-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center text-blue-600 dark:text-blue-400 disabled:opacity-50 transition-colors"
              >
                <RefreshCw
                  className={`w-4 h-4 ${driveLoading ? 'animate-spin' : ''}`}
                />
              </button>
            )}

            {filteredPhotos.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setViewerState({
                    images: filteredPhotos,
                    index: 0,
                    slideshow: true,
                  })
                }
                title="Iniciar apresentação em tela cheia"
                className="hidden md:inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-medium whitespace-nowrap transition-colors"
              >
                <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Apresentação</span>
              </button>
            )}

            {/* Folder Source Picker */}
            <div ref={folderMenuRef} className="relative">
              <button
                type="button"
                aria-expanded={folderMenuOpen}
                aria-haspopup="menu"
                onClick={() => setFolderMenuOpen((v) => !v)}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors"
              >
                {driveFolderName ? (
                  <Cloud className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                ) : (
                  <FolderOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                )}
                <span className="hidden sm:inline">Pasta das fotos</span>
              </button>
              {folderMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border ld-glass-popover ld-animate-pop shadow-2xl p-2 z-50 space-y-1"
                >
                  {/* Google Drive Folder Section */}
                  {onPickDriveFolder && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setFolderMenuOpen(false);
                          onPickDriveFolder();
                        }}
                        className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-2"
                      >
                        <Cloud className="w-4 h-4 shrink-0" />
                        <span>
                          {driveFolderName
                            ? 'Trocar pasta do Google Drive...'
                            : 'Associar pasta do Google Drive...'}
                        </span>
                      </button>

                      {driveFolderName && (
                        <div className="px-3 py-1.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/35 border border-blue-200/70 dark:border-blue-800/60 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold text-blue-700 dark:text-blue-300 truncate">
                              Drive: {driveFolderName}
                            </span>
                            {driveLoading && (
                              <Loader2 className="w-3 h-3 animate-spin text-blue-500 shrink-0" />
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {onRefreshDriveFolder && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFolderMenuOpen(false);
                                  onRefreshDriveFolder();
                                }}
                                className="flex-1 h-7 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center justify-center gap-1"
                              >
                                <RefreshCw className="w-3 h-3" />
                                <span>Atualizar</span>
                              </button>
                            )}
                            {onClearDriveFolder && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFolderMenuOpen(false);
                                  onClearDriveFolder();
                                }}
                                className="flex-1 h-7 px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              >
                                Desvincular
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Local Dedicated OS Folder */}
                  {onPickDedicatedOsFolder && (
                    <button
                      type="button"
                      onClick={() => {
                        setFolderMenuOpen(false);
                        onPickDedicatedOsFolder();
                      }}
                      className="w-full px-3 py-2 rounded-xl text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                    >
                      <FolderOpen className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" />
                      <span>Escolher pasta dedicada no PC...</span>
                    </button>
                  )}
                  {dedicatedFolderName && onClearDedicatedOsFolder && !driveFolderName && (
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

                  {/* Local Workspace Subfolders */}
                  {!dedicatedFolderName && !driveFolderName && (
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
                        <span className="truncate">
                          Todas as fotos ({rootName || 'Pasta local'})
                        </span>
                        <span className="tabular-nums opacity-70">{totalHdPhotoCount}</span>
                      </button>
                      <div className="max-h-56 overflow-y-auto space-y-0.5">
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
          </div>
        </div>

        {/* Secondary Filter & Layout Toolbar */}
        {entries.length > 0 && (
          <div className="px-4 sm:px-6 py-2 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
            {/* Search */}
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar nome, pasta, câmera ou etiqueta..."
                className="w-full h-8 pl-8 pr-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Favorites filter */}
            <button
              type="button"
              onClick={() => setOnlyFavorites((v) => !v)}
              className={`h-8 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                onlyFavorites
                  ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${onlyFavorites ? 'fill-current' : ''}`} />
              <span>Favoritas</span>
              {favoriteCount > 0 && (
                <span className="tabular-nums opacity-75">({favoriteCount})</span>
              )}
            </button>

            {/* Tag filter */}
            {availableTags.length > 0 && (
              <select
                aria-label="Filtrar por etiqueta"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 max-w-[140px]"
              >
                <option value="ALL">Todas etiquetas</option>
                {availableTags.map(([tag, count]) => (
                  <option key={tag} value={tag}>
                    {tag} ({count})
                  </option>
                ))}
              </select>
            )}

            {/* Year filter */}
            {availableYears.length > 1 && (
              <select
                aria-label="Filtrar por ano"
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">Todos anos</option>
                {availableYears.map(([yr, count]) => (
                  <option key={yr} value={String(yr)}>
                    {yr} ({count})
                  </option>
                ))}
              </select>
            )}

            {/* Camera EXIF filter */}
            {availableCameras.length > 0 ? (
              <select
                aria-label="Filtrar por câmera"
                value={cameraFilter}
                onChange={(e) => setCameraFilter(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 max-w-[160px]"
              >
                <option value="ALL">Todas câmeras</option>
                {availableCameras.map(([cam, count]) => (
                  <option key={cam} value={cam}>
                    {cam} ({count})
                  </option>
                ))}
              </select>
            ) : unindexedJpegCount > 0 ? (
              <button
                type="button"
                disabled={exifScanning}
                onClick={() => void handleScanExifIndex()}
                title="Ler modelo de câmera, data original e GPS das fotos JPEG"
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                {exifScanning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                ) : (
                  <Camera className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>{exifScanning ? 'Lendo EXIF...' : 'Ler câmera/GPS'}</span>
              </button>
            ) : null}

            {/* GPS filter */}
            {gpsPhotoCount > 0 && (
              <button
                type="button"
                onClick={() => setOnlyWithGps((v) => !v)}
                className={`h-8 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  onlyWithGps
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>GPS</span>
                <span className="tabular-nums opacity-75">({gpsPhotoCount})</span>
              </button>
            )}

            {/* Format filter (only if 2+ formats exist) */}
            {availableFormats.length > 1 && (
              <select
                aria-label="Filtrar por formato de imagem"
                value={formatFilter}
                onChange={(e) => setFormatFilter(e.target.value)}
                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="ALL">Todos formatos</option>
                {availableFormats.map(([fmt, count]) => (
                  <option key={fmt} value={fmt}>
                    {fmt} ({count})
                  </option>
                ))}
              </select>
            )}

            {/* Sort */}
            <select
              aria-label="Ordenar fotos"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="newest">Mais recentes</option>
              <option value="oldest">Mais antigas</option>
              <option value="name">Nome (A–Z)</option>
              <option value="size">Maior tamanho</option>
            </select>

            <div className="flex-1" />

            {/* Duplicate / Similar Photo Finder */}
            {entries.length >= 2 && (
              <button
                type="button"
                onClick={() => setDuplicatesOpen(true)}
                title="Detectar fotos duplicadas ou muito parecidas"
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors"
              >
                <CopyCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span className="hidden lg:inline">Duplicadas</span>
              </button>
            )}

            {/* Multi-select mode toggle */}
            {viewMode !== 'albums' || activeAlbum !== null ? (
              <button
                type="button"
                onClick={() => {
                  if (isSelectionActive) {
                    setSelectionMode(false);
                    setSelectedPaths(new Set());
                  } else {
                    setSelectionMode(true);
                  }
                }}
                className={`h-8 px-2.5 rounded-lg border inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  isSelectionActive
                    ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span className="hidden md:inline">
                  {isSelectionActive ? 'Concluir seleção' : 'Selecionar'}
                </span>
              </button>
            ) : null}

            {/* Aspect ratio layout switch (Natural Masonry vs Square Grid) */}
            {(viewMode !== 'albums' || activeAlbum !== null) && (
              <div
                className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5"
                title="Proporção das miniaturas"
              >
                <button
                  type="button"
                  onClick={() => setLayoutStyle('natural')}
                  title="Proporção original (Mosaico sem cortes)"
                  aria-label="Proporção original"
                  className={`h-7 px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium transition-colors ${
                    layoutStyle === 'natural'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Mosaico</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutStyle('square')}
                  title="Grade quadrada uniforme"
                  aria-label="Grade quadrada"
                  className={`h-7 px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium transition-colors ${
                    layoutStyle === 'square'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Square className="w-3 h-3" />
                  <span className="hidden lg:inline">Quadrada</span>
                </button>
              </div>
            )}

            {/* Density toggle */}
            {(viewMode !== 'albums' || activeAlbum !== null) && (
              <div className="hidden sm:inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setDensity('compact')}
                  title="Grade compacta"
                  aria-label="Grade compacta"
                  className={`h-7 w-7 rounded-md flex items-center justify-center ${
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
                  className={`h-7 w-7 rounded-md flex items-center justify-center ${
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
                  className={`h-7 w-7 rounded-md flex items-center justify-center ${
                    density === 'large'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Main Content (isolated z-0 stacking context) */}
      <main
        onScroll={() => {
          if (photoContextMenu) setPhotoContextMenu(null);
          if (albumContextMenu) setAlbumContextMenu(null);
        }}
        className="relative z-0 flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 pb-24"
      >
        {driveLoading && entries.length === 0 ? (
          <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center max-w-md mx-auto gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-bold">
              Carregando fotos do Google Drive...
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Lendo imagens e subpastas de "{driveFolderName || 'Google Drive'}".
            </p>
          </div>
        ) : entries.length === 0 ? (
          <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center max-w-md mx-auto gap-3">
            <div className="w-16 h-16 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <ImageIcon className="w-8 h-8" />
            </div>
            <h2 className="text-base font-bold">Nenhuma foto encontrada</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {driveFolderName
                ? `Nenhuma imagem foi encontrada em "${driveFolderName}" ou é necessário reconectar o Google Drive.`
                : 'Conecte uma pasta com imagens (JPG, PNG, WebP, HEIC, AVIF, GIF), escolha uma pasta no PC ou associe uma pasta do Google Drive.'}
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              {onPickDriveFolder && (
                <button
                  type="button"
                  onClick={onPickDriveFolder}
                  className="h-10 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <Cloud className="w-4 h-4" />
                  <span>
                    {driveFolderName
                      ? 'Trocar pasta do Google Drive'
                      : 'Associar pasta do Google Drive'}
                  </span>
                </button>
              )}
              {driveFolderName && onRefreshDriveFolder && (
                <button
                  type="button"
                  onClick={onRefreshDriveFolder}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Recarregar do Drive</span>
                </button>
              )}
              {onUploadPhotos && canWriteDirect && (
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>Enviar fotos</span>
                </button>
              )}
              {onPickDedicatedOsFolder && (
                <button
                  type="button"
                  onClick={onPickDedicatedOsFolder}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>Escolher pasta no computador</span>
                </button>
              )}
            </div>
          </div>
        ) : viewMode === 'albums' && activeAlbum === null ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {albumGroups.length}{' '}
                {albumGroups.length === 1 ? 'álbum' : 'álbuns'} em{' '}
                {activeSourceLabel}
              </p>
              {onCreateAlbum && canWriteDirect && (
                <button
                  type="button"
                  onClick={() => {
                    setNewAlbumDraft('');
                    setCreateAlbumOpen(true);
                  }}
                  className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Novo álbum</span>
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {albumGroups.map((album) => (
                <AlbumCollageCard
                  key={album.path || '__root__'}
                  album={album}
                  thumbs={thumbs}
                  onRequestThumb={requestThumb}
                  onSelect={() => setActiveAlbum(album.path)}
                  onContextMenu={handleAlbumContextMenu}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {activeAlbum !== null && (
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveAlbum(null)}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Todos os álbuns</span>
                  </button>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold truncate">
                      {activeAlbum || driveFolderName || dedicatedFolderName || rootName || 'Pasta raiz'}
                    </h2>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {filteredPhotos.length}{' '}
                      {filteredPhotos.length === 1 ? 'foto' : 'fotos'}
                    </p>
                  </div>
                </div>
                {onUploadPhotos && canWriteDirect && (
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Adicionar neste álbum</span>
                  </button>
                )}
              </div>
            )}

            {/* Timeline Month Quick-Jump Navigation */}
            {viewMode === 'timeline' &&
              activeAlbum === null &&
              timelineGroups.length > 1 && (
                <nav
                  aria-label="Navegação rápida por mês"
                  className="flex items-center gap-1.5 overflow-x-auto pb-1"
                >
                  {timelineGroups.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => scrollToMonth(g.key)}
                      className="px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
                    >
                      {g.shortLabel}
                    </button>
                  ))}
                </nav>
              )}

            {filteredPhotos.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Nenhuma foto corresponde ao filtro atual.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Limpar filtros
                  </button>
                )}
              </div>
            ) : viewMode === 'timeline' && activeAlbum === null ? (
              timelineGroups.map((group) => (
                <section
                  key={group.key}
                  id={`photo-month-${group.key}`}
                  className="space-y-3 scroll-mt-4"
                >
                  <div className="flex items-baseline justify-between sticky top-0 z-10 py-1.5 bg-slate-50/92 dark:bg-slate-950/92 backdrop-blur-sm border-b border-slate-200/60 dark:border-slate-800/60">
                    <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
                      {group.label}
                    </h2>
                    <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {group.items.length}{' '}
                      {group.items.length === 1 ? 'foto' : 'fotos'}
                    </span>
                  </div>
                  <div
                    className={
                      layoutStyle === 'natural'
                        ? masonryColsClass
                        : `grid gap-2.5 ${gridColsClass}`
                    }
                  >
                    {group.items.map((item) => (
                      <LazyPhotoTile
                        key={item.path}
                        entry={item}
                        thumb={thumbs[item.path]}
                        tags={tagsMap[item.path]}
                        isFavorite={favorites.has(item.path)}
                        isSelected={selectedPaths.has(item.path)}
                        selectionActive={isSelectionActive}
                        layoutStyle={layoutStyle}
                        onRequestThumb={requestThumb}
                        onOpen={openPhotoInViewer}
                        onToggleFavorite={toggleFavorite}
                        onToggleSelect={handleToggleSelect}
                        onContextMenu={handlePhotoContextMenu}
                      />
                    ))}
                  </div>
                </section>
              ))
            ) : (
              <div
                className={
                  layoutStyle === 'natural'
                    ? masonryColsClass
                    : `grid gap-2.5 ${gridColsClass}`
                }
              >
                {filteredPhotos.map((item) => (
                  <LazyPhotoTile
                    key={item.path}
                    entry={item}
                    thumb={thumbs[item.path]}
                    tags={tagsMap[item.path]}
                    isFavorite={favorites.has(item.path)}
                    isSelected={selectedPaths.has(item.path)}
                    selectionActive={isSelectionActive}
                    layoutStyle={layoutStyle}
                    onRequestThumb={requestThumb}
                    onOpen={openPhotoInViewer}
                    onToggleFavorite={toggleFavorite}
                    onToggleSelect={handleToggleSelect}
                    onContextMenu={handlePhotoContextMenu}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Floating Multi-Selection Batch Action Bar */}
      {selectedEntries.length > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 px-4 py-2.5 rounded-2xl bg-slate-900/95 dark:bg-slate-800/95 border border-white/15 text-white shadow-2xl backdrop-blur-md flex flex-wrap items-center gap-2.5 max-w-[calc(100vw-2rem)]">
          <span className="text-xs font-semibold tabular-nums whitespace-nowrap">
            {selectedEntries.length}{' '}
            {selectedEntries.length === 1 ? 'selecionada' : 'selecionadas'}
          </span>

          <div className="h-4 w-px bg-white/20" />

          <button
            type="button"
            onClick={() =>
              setViewerState({ images: selectedEntries, index: 0 })
            }
            className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Visualizar</span>
          </button>

          {selectedEntries.length >= 2 && selectedEntries.length <= 4 && (
            <button
              type="button"
              onClick={() => setCompareEntries(selectedEntries.slice(0, 4))}
              className="h-8 px-2.5 rounded-lg bg-white/15 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Columns2 className="w-3.5 h-3.5 text-blue-300" />
              <span>Comparar ({selectedEntries.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setTagDraftInput('');
              setTagModalTargets(selectedEntries);
            }}
            className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Tag className="w-3.5 h-3.5 text-blue-300" />
            <span>Etiquetas</span>
          </button>

          {onMovePhotosToAlbum && canWriteDirect && (
            <button
              type="button"
              onClick={() => {
                setMoveNewAlbumDraft('');
                setMoveTargets(selectedEntries);
              }}
              className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <FolderInput className="w-3.5 h-3.5 text-slate-300" />
              <span>Mover</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleBatchFavorite}
            className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Heart className="w-3.5 h-3.5 text-rose-400" />
            <span>Favoritar</span>
          </button>

          <button
            type="button"
            onClick={() => void handleBatchDownload()}
            className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Baixar</span>
          </button>

          {onDeletePhotos && canWriteDirect && (
            <button
              type="button"
              onClick={() => setDeleteTargets(selectedEntries)}
              className="h-8 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Excluir</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setSelectedPaths(new Set(filteredPhotos.map((p) => p.path)))
            }
            className="text-xs text-slate-300 hover:text-white whitespace-nowrap"
          >
            Todas ({filteredPhotos.length})
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedPaths(new Set());
              setSelectionMode(false);
            }}
            aria-label="Limpar seleção"
            className="p-1 rounded-md hover:bg-white/15 text-slate-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Right-Click Context Menu for Photo Tiles */}
      {photoContextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          style={{ left: photoContextMenu.left, top: photoContextMenu.top }}
          className="fixed z-[80] w-64 rounded-xl border ld-glass-popover ld-animate-pop shadow-2xl p-1.5 text-xs space-y-0.5 text-slate-800 dark:text-slate-100"
        >
          <div className="px-2.5 py-1.5 border-b border-slate-200/70 dark:border-slate-700/70 mb-1">
            <p className="font-semibold truncate">
              {activeContextTargets.length > 1
                ? `${activeContextTargets.length} fotos selecionadas`
                : photoContextMenu.entry.name}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {activeContextTargets.length > 1
                ? 'Ações aplicadas à seleção'
                : `${formatBytes(photoContextMenu.entry.size)} · ${
                    photoContextMenu.entry.parentPath || 'Pasta raiz'
                  }`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              const target = photoContextMenu.entry;
              setPhotoContextMenu(null);
              if (activeContextTargets.length > 1) {
                setViewerState({ images: activeContextTargets, index: 0 });
              } else {
                openPhotoInViewer(target);
              }
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <Eye className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>
              {activeContextTargets.length > 1
                ? `Visualizar ${activeContextTargets.length} selecionadas`
                : 'Abrir em tela cheia'}
            </span>
          </button>

          {activeContextTargets.length >= 2 && activeContextTargets.length <= 4 && (
            <button
              type="button"
              onClick={() => {
                const targets = activeContextTargets.slice(0, 4);
                setPhotoContextMenu(null);
                setCompareEntries(targets);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
            >
              <Columns2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Comparar lado a lado ({activeContextTargets.length})</span>
            </button>
          )}

          {activeContextTargets.length === 1 && (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = photoContextMenu.entry;
                  setPhotoContextMenu(null);
                  openPhotoInViewer(target, {
                    rightPanel: 'enhancer',
                    studioTab: 'quality',
                  });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Melhorar qualidade (Estúdio HD)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = photoContextMenu.entry;
                  setPhotoContextMenu(null);
                  openPhotoInViewer(target, {
                    rightPanel: 'enhancer',
                    studioTab: 'crop',
                  });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
              >
                <Crop className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span>Cortar e endireitar</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = photoContextMenu.entry;
                  setPhotoContextMenu(null);
                  openPhotoInViewer(target, { rightPanel: 'info' });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
              >
                <Info className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span>Detalhes, EXIF e histograma</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              const target = photoContextMenu.entry;
              setPhotoContextMenu(null);
              if (activeContextTargets.length > 1) {
                setViewerState({
                  images: activeContextTargets,
                  index: 0,
                  slideshow: true,
                });
              } else {
                openPhotoInViewer(target, { slideshow: true });
              }
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <Play className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>Apresentação a partir daqui</span>
          </button>

          <div className="my-1 border-t border-slate-200/70 dark:border-slate-700/70" />

          <button
            type="button"
            onClick={() => {
              const targets = activeContextTargets;
              setPhotoContextMenu(null);
              const allFav = targets.every((t) => favorites.has(t.path));
              setFavorites((prev) => {
                const next = new Set(prev);
                targets.forEach((t) => {
                  if (allFav) next.delete(t.path);
                  else next.add(t.path);
                });
                persistFavorites(next);
                return next;
              });
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <Heart
              className={`w-3.5 h-3.5 shrink-0 ${
                activeContextTargets.every((t) => favorites.has(t.path))
                  ? 'fill-rose-500 text-rose-500'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            />
            <span>
              {activeContextTargets.every((t) => favorites.has(t.path))
                ? 'Remover dos favoritos'
                : 'Favoritar'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = photoContextMenu.entry;
              setPhotoContextMenu(null);
              handleToggleSelect(target, false);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <CheckSquare className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>
              {selectedPaths.has(photoContextMenu.entry.path)
                ? 'Desmarcar foto'
                : 'Selecionar foto'}
            </span>
          </button>

          {activeContextTargets.length === 1 && (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = photoContextMenu.entry;
                  setPhotoContextMenu(null);
                  void handleCopyPhotoToClipboard(target);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
              >
                <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span>Copiar imagem</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = photoContextMenu.entry;
                  setPhotoContextMenu(null);
                  void navigator.clipboard?.writeText(target.name);
                  onNotify?.({
                    type: 'info',
                    title: 'Nome copiado',
                    description: target.name,
                  });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
              >
                <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span>Copiar nome do arquivo</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              const targets = activeContextTargets;
              setPhotoContextMenu(null);
              void handleDownloadEntries(targets);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>
              {activeContextTargets.length > 1
                ? `Baixar ${activeContextTargets.length} fotos`
                : 'Baixar original'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              const targets = activeContextTargets;
              setPhotoContextMenu(null);
              setTagDraftInput('');
              setTagModalTargets(targets);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <Tag className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>Etiquetas...</span>
          </button>

          {activeContextTargets.length === 1 &&
            photoContextMenu.entry.parentPath &&
            activeAlbum !== photoContextMenu.entry.parentPath && (
              <button
                type="button"
                onClick={() => {
                  const folder = photoContextMenu.entry.parentPath;
                  setPhotoContextMenu(null);
                  setViewMode('albums');
                  setActiveAlbum(folder);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
              >
                <Folder className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span>Abrir álbum da pasta</span>
              </button>
            )}

          {((onRenamePhoto && activeContextTargets.length === 1) ||
            onMovePhotosToAlbum ||
            onDeletePhotos) &&
            canWriteDirect && (
              <>
                <div className="my-1 border-t border-slate-200/70 dark:border-slate-700/70" />
                {onMovePhotosToAlbum && (
                  <button
                    type="button"
                    onClick={() => {
                      const targets = activeContextTargets;
                      setPhotoContextMenu(null);
                      setMoveNewAlbumDraft('');
                      setMoveTargets(targets);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
                  >
                    <FolderInput className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span>
                      {activeContextTargets.length > 1
                        ? `Mover ${activeContextTargets.length} para álbum...`
                        : 'Mover para álbum...'}
                    </span>
                  </button>
                )}
                {onRenamePhoto && activeContextTargets.length === 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = photoContextMenu.entry;
                      setPhotoContextMenu(null);
                      setRenameTarget(target);
                      setRenameDraft(target.name);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
                  >
                    <Pencil className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span>Renomear foto...</span>
                  </button>
                )}
                {onDeletePhotos && (
                  <button
                    type="button"
                    onClick={() => {
                      const targets = activeContextTargets;
                      setPhotoContextMenu(null);
                      setDeleteTargets(targets);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center gap-2 text-left"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {activeContextTargets.length > 1
                        ? `Excluir ${activeContextTargets.length} fotos`
                        : driveFolderName
                          ? 'Mover para lixeira do Drive'
                          : 'Excluir foto'}
                    </span>
                  </button>
                )}
              </>
            )}
        </div>
      )}

      {/* Right-Click Context Menu for Album Cards */}
      {albumContextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          style={{ left: albumContextMenu.left, top: albumContextMenu.top }}
          className="fixed z-[80] w-60 rounded-xl border ld-glass-popover ld-animate-pop shadow-2xl p-1.5 text-xs space-y-0.5 text-slate-800 dark:text-slate-100"
        >
          <div className="px-2.5 py-1.5 border-b border-slate-200/70 dark:border-slate-700/70 mb-1">
            <p className="font-semibold truncate">{albumContextMenu.album.name}</p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
              {albumContextMenu.album.items.length}{' '}
              {albumContextMenu.album.items.length === 1 ? 'foto' : 'fotos'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const path = albumContextMenu.album.path;
              setAlbumContextMenu(null);
              setActiveAlbum(path);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <FolderOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>Abrir álbum</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const items = albumContextMenu.album.items;
              setAlbumContextMenu(null);
              setViewerState({ images: items, index: 0, slideshow: true });
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <Play className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>Apresentação do álbum</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const items = albumContextMenu.album.items;
              setAlbumContextMenu(null);
              void handleDownloadEntries(items);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-left"
          >
            <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>Baixar todas ({albumContextMenu.album.items.length})</span>
          </button>
        </div>
      )}

      {/* Library Inline Rename Modal */}
      {renameTarget && onRenamePhoto && (
        <div
          className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !fileActionBusy && setRenameTarget(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = renameDraft.trim();
              if (!trimmed || trimmed === renameTarget.name) {
                setRenameTarget(null);
                return;
              }
              setFileActionBusy(true);
              try {
                await onRenamePhoto(renameTarget, trimmed);
                setRenameTarget(null);
              } finally {
                setFileActionBusy(false);
              }
            }}
            className="w-full max-w-sm rounded-2xl border ld-glass-popover p-5 shadow-2xl space-y-4"
          >
            <h3 className="text-sm font-bold">Renomear foto</h3>
            <input
              type="text"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={fileActionBusy}
                onClick={() => setRenameTarget(null)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={fileActionBusy || !renameDraft.trim()}
                className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                {fileActionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Salvar</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Library Inline Delete Confirmation Modal */}
      {deleteTargets && deleteTargets.length > 0 && onDeletePhotos && (
        <div
          className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !fileActionBusy && setDeleteTargets(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border ld-glass-popover p-5 shadow-2xl space-y-4"
          >
            <div className="space-y-1">
              <h3 className="text-sm font-bold">
                {deleteTargets.length === 1
                  ? driveFolderName
                    ? 'Mover foto para a lixeira do Drive?'
                    : 'Excluir foto?'
                  : driveFolderName
                    ? `Mover ${deleteTargets.length} fotos para a lixeira do Drive?`
                    : `Excluir ${deleteTargets.length} fotos?`}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 break-all">
                {deleteTargets.length === 1
                  ? deleteTargets[0].name
                  : `${deleteTargets.slice(0, 3).map((t) => t.name).join(', ')}${
                      deleteTargets.length > 3 ? ` e mais ${deleteTargets.length - 3}` : ''
                    }`}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={fileActionBusy}
                onClick={() => setDeleteTargets(null)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={fileActionBusy}
                onClick={async () => {
                  setFileActionBusy(true);
                  try {
                    const targets = deleteTargets;
                    await onDeletePhotos(targets);
                    setSelectedPaths((prev) => {
                      const next = new Set(prev);
                      targets.forEach((t) => next.delete(t.path));
                      return next;
                    });
                    setDeleteTargets(null);
                  } finally {
                    setFileActionBusy(false);
                  }
                }}
                className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                {fileActionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{driveFolderName ? 'Mover para lixeira' : 'Excluir'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create New Album Modal */}
      {createAlbumOpen && onCreateAlbum && (
        <div
          className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !fileActionBusy && setCreateAlbumOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = newAlbumDraft.trim();
              if (!trimmed) return;
              setFileActionBusy(true);
              try {
                const createdPath = await onCreateAlbum(trimmed);
                setCreateAlbumOpen(false);
                setNewAlbumDraft('');
                if (createdPath !== null) {
                  setViewMode('albums');
                  setActiveAlbum(createdPath);
                }
              } finally {
                setFileActionBusy(false);
              }
            }}
            className="w-full max-w-sm rounded-2xl border ld-glass-popover p-5 shadow-2xl space-y-4"
          >
            <div className="space-y-1">
              <h3 className="text-sm font-bold">Novo álbum de fotos</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Cria uma nova pasta em {activeSourceLabel}.
              </p>
            </div>
            <input
              type="text"
              autoFocus
              value={newAlbumDraft}
              onChange={(e) => setNewAlbumDraft(e.target.value)}
              placeholder="Ex.: Viagem 2026, Documentos..."
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={fileActionBusy}
                onClick={() => setCreateAlbumOpen(false)}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={fileActionBusy || !newAlbumDraft.trim()}
                className="h-8 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                {fileActionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Criar álbum</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Photos to Album Modal */}
      {moveTargets && moveTargets.length > 0 && onMovePhotosToAlbum && (
        <div
          className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !fileActionBusy && setMoveTargets(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border ld-glass-popover p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">
                  Mover {moveTargets.length}{' '}
                  {moveTargets.length === 1 ? 'foto' : 'fotos'} para álbum
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Escolha um álbum existente ou crie um novo abaixo.
                </p>
              </div>
              <button
                type="button"
                disabled={fileActionBusy}
                onClick={() => setMoveTargets(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-56 overflow-y-auto space-y-1 border-y border-slate-200 dark:border-slate-800 py-2">
              <button
                type="button"
                disabled={fileActionBusy}
                onClick={async () => {
                  setFileActionBusy(true);
                  try {
                    await onMovePhotosToAlbum(moveTargets, '');
                    setMoveTargets(null);
                    setSelectedPaths(new Set());
                  } finally {
                    setFileActionBusy(false);
                  }
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between text-xs text-left"
              >
                <span className="inline-flex items-center gap-2 font-medium truncate">
                  <FolderOpen className="w-4 h-4 text-blue-500 shrink-0" />
                  <span className="truncate">
                    Pasta raiz ({driveFolderName || dedicatedFolderName || rootName || 'Fotos'})
                  </span>
                </span>
              </button>

              {albumGroups
                .filter((alb) => alb.path !== '')
                .map((alb) => (
                  <button
                    key={alb.path}
                    type="button"
                    disabled={fileActionBusy}
                    onClick={async () => {
                      setFileActionBusy(true);
                      try {
                        await onMovePhotosToAlbum(moveTargets, alb.path);
                        setMoveTargets(null);
                        setSelectedPaths(new Set());
                      } finally {
                        setFileActionBusy(false);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-xs text-left"
                  >
                    <span className="inline-flex items-center gap-2 font-medium truncate">
                      <Folder className="w-4 h-4 text-slate-400 shrink-0" />
                      <span className="truncate">{alb.path}</span>
                    </span>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                      {alb.items.length}
                    </span>
                  </button>
                ))}
            </div>

            {onCreateAlbum && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = moveNewAlbumDraft.trim();
                  if (!trimmed) return;
                  setFileActionBusy(true);
                  try {
                    const createdPath = await onCreateAlbum(trimmed);
                    if (createdPath !== null) {
                      await onMovePhotosToAlbum(moveTargets, createdPath);
                      setMoveTargets(null);
                      setMoveNewAlbumDraft('');
                      setSelectedPaths(new Set());
                    }
                  } finally {
                    setFileActionBusy(false);
                  }
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={moveNewAlbumDraft}
                  onChange={(e) => setMoveNewAlbumDraft(e.target.value)}
                  placeholder="Criar novo álbum e mover..."
                  className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="submit"
                  disabled={fileActionBusy || !moveNewAlbumDraft.trim()}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {fileActionBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>Criar e mover</span>
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Custom Photo Tags Modal (Single or Batch) */}
      {tagModalTargets && tagModalTargets.length > 0 && (
        <div
          className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setTagModalTargets(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border ld-glass-popover p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">
                  Etiquetas ({tagModalTargets.length}{' '}
                  {tagModalTargets.length === 1 ? 'foto' : 'fotos'})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-[260px]">
                  {tagModalTargets.length === 1
                    ? tagModalTargets[0].name
                    : 'Clique para adicionar ou remover etiquetas'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTagModalTargets(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {Array.from(
                new Set([
                  ...allTagNames,
                  ...SUGGESTED_PHOTO_TAGS,
                  ...tagModalTargets.flatMap((t) => tagsMap[t.path] ?? []),
                ])
              ).map((tag) => {
                const paths = tagModalTargets.map((t) => t.path);
                const allHave = paths.every((p) => (tagsMap[p] ?? []).includes(tag));
                const someHave = paths.some((p) => (tagsMap[p] ?? []).includes(tag));
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTagForPaths(paths, tag)}
                    className={`h-7 px-2.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1 transition-colors ${
                      allHave
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : someHave
                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-400 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {allHave && <Check className="w-3 h-3" />}
                    <span>{tag}</span>
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = normalizeTagLabel(tagDraftInput);
                if (!clean) return;
                toggleTagForPaths(
                  tagModalTargets.map((t) => t.path),
                  clean
                );
                setTagDraftInput('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                autoFocus
                value={tagDraftInput}
                onChange={(e) => setTagDraftInput(e.target.value)}
                placeholder="Nova etiqueta personalizada..."
                className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="submit"
                disabled={!tagDraftInput.trim()}
                className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white"
              >
                Criar
              </button>
            </form>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setTagModalTargets(null)}
                className="h-8 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side Synchronized Photo Comparison Modal (2 to 4 photos) */}
      {compareEntries && compareEntries.length > 0 && (
        <PhotoCompareModal
          entries={compareEntries}
          favorites={favorites}
          canWriteDirect={canWriteDirect}
          onToggleFavorite={toggleFavorite}
          onOpenFullViewer={(entry, panel) =>
            openPhotoInViewer(entry, { rightPanel: panel ?? 'none' })
          }
          onDeletePhoto={
            onDeletePhotos
              ? async (entry) => {
                  await onDeletePhotos([entry]);
                  setSelectedPaths((prev) => {
                    const next = new Set(prev);
                    next.delete(entry.path);
                    return next;
                  });
                }
              : undefined
          }
          onClose={() => setCompareEntries(null)}
        />
      )}

      {/* Duplicate & Visually Similar Photo Finder Modal */}
      {duplicatesOpen && (
        <PhotoDuplicatesModal
          entries={entries.filter((e) => e.kind === 'file')}
          thumbLookup={(path) => thumbs[path]}
          canWriteDirect={canWriteDirect}
          onCompareGroup={(groupEntries) => {
            setCompareEntries(groupEntries.slice(0, 4));
          }}
          onDeletePhotos={onDeletePhotos}
          onClose={() => setDuplicatesOpen(false)}
        />
      )}

      {/* Full-Screen Fluid Photo Viewer + Quality & Crop Studio */}
      {viewerState && viewerState.images[viewerState.index] && (
        <FluidPhotoViewer
          images={viewerState.images}
          initialIndex={viewerState.index}
          initialSlideshow={viewerState.slideshow}
          initialRightPanel={viewerState.rightPanel}
          initialStudioTab={viewerState.studioTab}
          thumbsMap={thumbs}
          tagsMap={tagsMap}
          allAvailableTags={allTagNames}
          favorites={favorites}
          canWriteDirect={canWriteDirect}
          onToggleFavorite={toggleFavorite}
          onToggleTag={(path, tag) => toggleTagForPaths([path], tag)}
          onRequestMoveToAlbum={
            onMovePhotosToAlbum
              ? (entry) => {
                  setMoveNewAlbumDraft('');
                  setMoveTargets([entry]);
                }
              : undefined
          }
          onRenamePhoto={onRenamePhoto}
          onDeletePhoto={
            onDeletePhotos
              ? async (entry) => {
                  await onDeletePhotos([entry]);
                  setViewerState((prev) => {
                    if (!prev) return null;
                    const nextImgs = prev.images.filter(
                      (img) => img.path !== entry.path
                    );
                    if (nextImgs.length === 0) return null;
                    return {
                      ...prev,
                      images: nextImgs,
                      index: Math.min(prev.index, nextImgs.length - 1),
                    };
                  });
                }
              : undefined
          }
          onSaveEnhanced={onSaveEnhancedImage}
          onClose={() => setViewerState(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
