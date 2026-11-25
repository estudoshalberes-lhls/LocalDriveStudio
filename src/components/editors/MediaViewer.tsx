import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Camera,
  Check,
  Copy,
  Crop,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  ImageDown,
  Info,
  Lock,
  Maximize2,
  Pipette,
  Repeat,
  RotateCcw,
  RotateCw,
  Scaling,
  SlidersHorizontal,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { downloadBlobAsFile, readEntryFile } from '../../services/fileSystem';
import {
  formatBytes,
  formatDate,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from '../../utils/fileHelpers';
import type { BaseEditorProps, EditorHandle } from './types';

interface CropBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

interface ImageFilters {
  brightness: number; // 20 - 200 (default 100)
  contrast: number; // 20 - 200 (default 100)
  saturate: number; // 0 - 250 (default 100)
  grayscale: number; // 0 - 100 (default 0)
  sepia: number; // 0 - 100 (default 0)
  blur: number; // 0 - 8 (default 0)
  invert: boolean;
}

interface ExifMetadata {
  make?: string;
  model?: string;
  software?: string;
  dateTime?: string;
  orientation?: number;
}

const DEFAULT_FILTERS: ImageFilters = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  grayscale: 0,
  sepia: 0,
  blur: 0,
  invert: false,
};

const FILTER_PRESETS: { name: string; filters: ImageFilters }[] = [
  { name: 'Original', filters: DEFAULT_FILTERS },
  {
    name: 'Vívido',
    filters: { ...DEFAULT_FILTERS, contrast: 112, saturate: 132, brightness: 104 },
  },
  {
    name: 'P&B',
    filters: { ...DEFAULT_FILTERS, grayscale: 100, contrast: 115 },
  },
  {
    name: 'Documento',
    filters: { ...DEFAULT_FILTERS, grayscale: 100, contrast: 160, brightness: 112 },
  },
  {
    name: 'Quente',
    filters: { ...DEFAULT_FILTERS, sepia: 32, saturate: 118, brightness: 103 },
  },
  {
    name: 'Suave',
    filters: { ...DEFAULT_FILTERS, contrast: 92, saturate: 88, brightness: 106 },
  },
];

const CROP_RATIOS: { label: string; ratio: number | null }[] = [
  { label: 'Livre', ratio: null },
  { label: '1:1', ratio: 1 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '16:9', ratio: 16 / 9 },
  { label: 'A4', ratio: 210 / 297 },
];

const EDITABLE_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);

function buildCssFilterString(f: ImageFilters): string {
  const parts: string[] = [];
  if (f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
  if (f.contrast !== 100) parts.push(`contrast(${f.contrast}%)`);
  if (f.saturate !== 100) parts.push(`saturate(${f.saturate}%)`);
  if (f.grayscale > 0) parts.push(`grayscale(${f.grayscale}%)`);
  if (f.sepia > 0) parts.push(`sepia(${f.sepia}%)`);
  if (f.blur > 0) parts.push(`blur(${f.blur}px)`);
  if (f.invert) parts.push('invert(100%)');
  return parts.length > 0 ? parts.join(' ') : 'none';
}

function areFiltersDefault(f: ImageFilters): boolean {
  return (
    f.brightness === 100 &&
    f.contrast === 100 &&
    f.saturate === 100 &&
    f.grayscale === 0 &&
    f.sepia === 0 &&
    f.blur === 0 &&
    !f.invert
  );
}

// Lightweight zero-dependency JPEG EXIF parser (reads IFD0 Make, Model, Software, DateTime, Orientation)
function parseJpegExif(buffer: ArrayBuffer): ExifMetadata | null {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return null;
    }
    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        // APP1 EXIF
        const segLen = view.getUint16(offset, false);
        if (offset + segLen > view.byteLength) return null;
        // Check "Exif\0\0"
        if (
          view.getUint32(offset + 2, false) !== 0x45786966 ||
          view.getUint16(offset + 6, false) !== 0x0000
        ) {
          return null;
        }
        const tiffStart = offset + 8;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifdStart = tiffStart + firstIfdOffset;
        if (ifdStart + 2 > view.byteLength) return null;

        const entriesCount = view.getUint16(ifdStart, littleEndian);
        const meta: ExifMetadata = {};

        const readAscii = (valOffset: number, count: number): string => {
          const start = count <= 4 ? valOffset : tiffStart + view.getUint32(valOffset, littleEndian);
          if (start < 0 || start + count > view.byteLength) return '';
          let str = '';
          for (let i = 0; i < count; i++) {
            const code = view.getUint8(start + i);
            if (code === 0) break;
            str += String.fromCharCode(code);
          }
          return str.trim();
        };

        for (let i = 0; i < entriesCount; i++) {
          const entryOff = ifdStart + 2 + i * 12;
          if (entryOff + 12 > view.byteLength) break;
          const tag = view.getUint16(entryOff, littleEndian);
          const count = view.getUint32(entryOff + 4, littleEndian);
          if (tag === 0x010f) meta.make = readAscii(entryOff + 8, count);
          else if (tag === 0x0110) meta.model = readAscii(entryOff + 8, count);
          else if (tag === 0x0131) meta.software = readAscii(entryOff + 8, count);
          else if (tag === 0x0132) meta.dateTime = readAscii(entryOff + 8, count);
          else if (tag === 0x0112) {
            meta.orientation = view.getUint16(entryOff + 8, littleEndian);
          }
        }
        return Object.keys(meta).length > 0 ? meta : null;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const size = view.getUint16(offset, false);
        if (size < 2) break;
        offset += size;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export const MediaViewer = forwardRef<EditorHandle, BaseEditorProps>(
  function MediaViewer(
    { entry, onDirtyChange, onError, onSaveCompanionFile },
    ref
  ) {
    const [sourceUrl, setSourceUrl] = useState<string | null>(null);
    const [zoom, setZoom] = useState(100);
    const [fitMode, setFitMode] = useState(true);
    const [rotation, setRotation] = useState(0);
    const [flipH, setFlipH] = useState(false);
    const [flipV, setFlipV] = useState(false);
    const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(
      null
    );
    const [exif, setExif] = useState<ExifMetadata | null>(null);
    const [loading, setLoading] = useState(true);

    // Non-destructive filters & compare
    const [filters, setFilters] = useState<ImageFilters>(DEFAULT_FILTERS);
    const [showAdjustPanel, setShowAdjustPanel] = useState(false);
    const [comparingOriginal, setComparingOriginal] = useState(false);
    const [showInfoPanel, setShowInfoPanel] = useState(false);

    // Quality & Export controls
    const [exportQuality, setExportQuality] = useState(0.9);
    const [estimatedSize, setEstimatedSize] = useState<number | null>(null);
    const [showExportPanel, setShowExportPanel] = useState(false);

    // Eyedropper color sampling
    const [eyedropperMode, setEyedropperMode] = useState(false);
    const [sampledColor, setSampledColor] = useState<{
      hex: string;
      rgb: string;
    } | null>(null);
    const [copiedColor, setCopiedColor] = useState(false);

    // Resize state
    const [showResize, setShowResize] = useState(false);
    const [targetW, setTargetW] = useState(0);
    const [targetH, setTargetH] = useState(0);
    const [lockAspect, setLockAspect] = useState(true);

    // Interactive crop state
    const [cropMode, setCropMode] = useState(false);
    const [cropRatio, setCropRatio] = useState<number | null>(null);
    const [cropBox, setCropBox] = useState<CropBox>({
      xPct: 0.1,
      yPct: 0.1,
      wPct: 0.8,
      hPct: 0.8,
    });
    const [appliedCrop, setAppliedCrop] = useState<CropBox | null>(null);

    // Video & Audio playback controls
    const videoRef = useRef<HTMLVideoElement>(null);
    const audioRef = useRef<HTMLAudioElement>(null);
    const [playbackRate, setPlaybackRate] = useState(1);
    const [loopMedia, setLoopMedia] = useState(false);

    const imgRef = useRef<HTMLImageElement>(null);
    const cropContainerRef = useRef<HTMLDivElement>(null);
    const cropDragRef = useRef<{
      mode: 'move' | 'resize';
      startX: number;
      startY: number;
      orig: CropBox;
    } | null>(null);

    const ext = entry.extension.toLowerCase();
    const isImage = isImageExtension(ext);
    const isEditableImage = EDITABLE_IMAGE_EXTENSIONS.has(ext);
    const isVideo = isVideoExtension(ext);
    const isAudio = isAudioExtension(ext);

    useEffect(() => {
      let activeUrl: string | null = null;
      let cancelled = false;

      async function loadMedia() {
        setLoading(true);
        setZoom(100);
        setFitMode(true);
        setRotation(0);
        setFlipH(false);
        setFlipV(false);
        setFilters(DEFAULT_FILTERS);
        setDimensions(null);
        setExif(null);
        setAppliedCrop(null);
        setCropMode(false);
        setShowResize(false);
        setShowAdjustPanel(false);
        setShowExportPanel(false);
        setShowInfoPanel(false);
        setEyedropperMode(false);
        setSampledColor(null);
        setEstimatedSize(null);
        onDirtyChange(false);

        try {
          const file = await readEntryFile(entry);
          if (cancelled) return;
          activeUrl = URL.createObjectURL(file);
          setSourceUrl(activeUrl);

          if (ext === 'jpg' || ext === 'jpeg') {
            const headBuf = await file.slice(0, 128 * 1024).arrayBuffer();
            if (!cancelled) {
              setExif(parseJpegExif(headBuf));
            }
          }
        } catch (err) {
          if (!cancelled) {
            onError(
              err instanceof Error
                ? `Erro ao carregar mídia: ${err.message}`
                : 'Não foi possível carregar o arquivo de mídia.'
            );
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      void loadMedia();
      return () => {
        cancelled = true;
        if (activeUrl) URL.revokeObjectURL(activeUrl);
      };
    }, [entry, ext, onDirtyChange, onError]);

    // Sync video/audio speed & loop
    useEffect(() => {
      if (videoRef.current) {
        videoRef.current.playbackRate = playbackRate;
        videoRef.current.loop = loopMedia;
      }
      if (audioRef.current) {
        audioRef.current.playbackRate = playbackRate;
        audioRef.current.loop = loopMedia;
      }
    }, [loopMedia, playbackRate]);

    // Pointer listeners for interactive crop box move/resize (respecting aspect ratio preset)
    useEffect(() => {
      if (!cropMode) return;
      const handleMove = (e: PointerEvent) => {
        const drag = cropDragRef.current;
        const container = cropContainerRef.current;
        if (!drag || !container) return;
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const dx = (e.clientX - drag.startX) / rect.width;
        const dy = (e.clientY - drag.startY) / rect.height;

        if (drag.mode === 'move') {
          setCropBox({
            ...drag.orig,
            xPct: Math.max(0, Math.min(1 - drag.orig.wPct, drag.orig.xPct + dx)),
            yPct: Math.max(0, Math.min(1 - drag.orig.hPct, drag.orig.yPct + dy)),
          });
        } else {
          let nextW = Math.max(
            0.08,
            Math.min(1 - drag.orig.xPct, drag.orig.wPct + dx)
          );
          let nextH = Math.max(
            0.08,
            Math.min(1 - drag.orig.yPct, drag.orig.hPct + dy)
          );
          if (cropRatio && rect.height > 0) {
            const desiredPxH = (nextW * rect.width) / cropRatio;
            nextH = Math.max(0.08, desiredPxH / rect.height);
            if (drag.orig.yPct + nextH > 1) {
              nextH = 1 - drag.orig.yPct;
              nextW = Math.min(
                1 - drag.orig.xPct,
                (nextH * rect.height * cropRatio) / rect.width
              );
            }
          }
          setCropBox({
            ...drag.orig,
            wPct: nextW,
            hPct: nextH,
          });
        }
      };
      const handleUp = () => {
        cropDragRef.current = null;
      };
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      return () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };
    }, [cropMode, cropRatio]);

    const cssFilterStr = useMemo(() => buildCssFilterString(filters), [filters]);

    const renderEditedBlob = useCallback(
      async (
        overrideMime?: 'image/png' | 'image/jpeg' | 'image/webp',
        qualityOverride?: number
      ): Promise<Blob> => {
        const img = imgRef.current;
        if (!img || !img.naturalWidth || !img.naturalHeight) {
          throw new Error('Imagem ainda não carregada.');
        }

        const crop = appliedCrop ?? { xPct: 0, yPct: 0, wPct: 1, hPct: 1 };
        const sx = Math.round(crop.xPct * img.naturalWidth);
        const sy = Math.round(crop.yPct * img.naturalHeight);
        const sw = Math.max(1, Math.round(crop.wPct * img.naturalWidth));
        const sh = Math.max(1, Math.round(crop.hPct * img.naturalHeight));

        const swapAxes = rotation === 90 || rotation === 270;
        const naturalOutW = swapAxes ? sh : sw;
        const naturalOutH = swapAxes ? sw : sh;

        const finalW =
          targetW > 0 && dimensions && targetW !== dimensions.w
            ? targetW
            : naturalOutW;
        const finalH =
          targetH > 0 && dimensions && targetH !== dimensions.h
            ? targetH
            : naturalOutH;

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(finalW));
        canvas.height = Math.max(1, Math.round(finalH));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Contexto Canvas 2D indisponível.');

        const mime =
          overrideMime ??
          (ext === 'jpg' || ext === 'jpeg'
            ? 'image/jpeg'
            : ext === 'webp'
              ? 'image/webp'
              : 'image/png');

        if (mime === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }

        ctx.save();
        ctx.filter = cssFilterStr;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);

        const drawW = swapAxes ? canvas.height : canvas.width;
        const drawH = swapAxes ? canvas.width : canvas.height;
        ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();

        const q = qualityOverride ?? exportQuality;
        return await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) =>
              b ? resolve(b) : reject(new Error('Falha ao codificar imagem.')),
            mime,
            mime === 'image/png' ? undefined : q
          );
        });
      },
      [
        appliedCrop,
        cssFilterStr,
        dimensions,
        exportQuality,
        ext,
        flipH,
        flipV,
        rotation,
        targetH,
        targetW,
      ]
    );

    // Live output size estimate when Export/Compress bar is open
    useEffect(() => {
      if (!showExportPanel || !isEditableImage || !dimensions) return;
      let cancelled = false;
      const timer = setTimeout(() => {
        void renderEditedBlob(undefined, exportQuality)
          .then((b) => {
            if (!cancelled) setEstimatedSize(b.size);
          })
          .catch(() => {});
      }, 180);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [dimensions, exportQuality, isEditableImage, renderEditedBlob, showExportPanel]);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          if (isEditableImage) {
            return await renderEditedBlob();
          }
          return await readEntryFile(entry);
        },
      }),
      [entry, isEditableImage, renderEditedBlob]
    );

    const markEdited = () => {
      if (isEditableImage) onDirtyChange(true);
    };

    const handleResetEdits = () => {
      setRotation(0);
      setFlipH(false);
      setFlipV(false);
      setFilters(DEFAULT_FILTERS);
      setAppliedCrop(null);
      setCropMode(false);
      if (dimensions) {
        setTargetW(dimensions.w);
        setTargetH(dimensions.h);
      }
      onDirtyChange(false);
    };

    const handleConvertFormat = async (format: 'png' | 'jpg' | 'webp') => {
      try {
        const mime =
          format === 'jpg'
            ? 'image/jpeg'
            : format === 'webp'
              ? 'image/webp'
              : 'image/png';
        const blob = await renderEditedBlob(mime, exportQuality);
        const base = entry.name.replace(/\.[^.]+$/, '');
        const outName = `${base}.${format}`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(outName, blob, mime);
        } else {
          downloadBlobAsFile(blob, outName, mime);
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao converter imagem: ${err.message}`
            : 'Falha ao converter formato da imagem.'
        );
      }
    };

    const handleApplyCropPreset = (ratio: number | null) => {
      setCropRatio(ratio);
      if (!ratio || !cropContainerRef.current) return;
      const rect = cropContainerRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      let wPct = 0.8;
      let hPct = (wPct * rect.width) / (ratio * rect.height);
      if (hPct > 0.85) {
        hPct = 0.85;
        wPct = (hPct * rect.height * ratio) / rect.width;
      }
      wPct = Math.min(0.95, Math.max(0.1, wPct));
      hPct = Math.min(0.95, Math.max(0.1, hPct));
      setCropBox({
        xPct: (1 - wPct) / 2,
        yPct: (1 - hPct) / 2,
        wPct,
        hPct,
      });
    };

    const handleSampleColorAtClick = (
      e: React.MouseEvent<HTMLImageElement>
    ) => {
      if (!eyedropperMode || !imgRef.current) return;
      const img = imgRef.current;
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const relX = (e.clientX - rect.left) / rect.width;
      const relY = (e.clientY - rect.top) / rect.height;
      const px = Math.max(
        0,
        Math.min(img.naturalWidth - 1, Math.floor(relX * img.naturalWidth))
      );
      const py = Math.max(
        0,
        Math.min(img.naturalHeight - 1, Math.floor(relY * img.naturalHeight))
      );

      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.filter = cssFilterStr;
      ctx.drawImage(img, px, py, 1, 1, 0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
      setSampledColor({ hex, rgb: `rgb(${r}, ${g}, ${b})` });
      setCopiedColor(false);
    };

    const handleCaptureVideoFrame = async () => {
      const video = videoRef.current;
      if (!video || !video.videoWidth || !video.videoHeight) return;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Falha ao capturar quadro'))),
            'image/png'
          );
        });
        const base = entry.name.replace(/\.[^.]+$/, '');
        const stamp = Math.floor(video.currentTime);
        const outName = `${base}_frame_${stamp}s.png`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(outName, blob, 'image/png');
        } else {
          downloadBlobAsFile(blob, outName, 'image/png');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao capturar quadro: ${err.message}`
            : 'Falha ao capturar quadro do vídeo.'
        );
      }
    };

    const hasPendingTransforms =
      rotation !== 0 ||
      flipH ||
      flipV ||
      !areFiltersDefault(filters) ||
      appliedCrop !== null ||
      (dimensions !== null &&
        (targetW !== dimensions.w || targetH !== dimensions.h));

    const closeAllSubPanels = () => {
      setShowAdjustPanel(false);
      setShowResize(false);
      setShowExportPanel(false);
      setShowInfoPanel(false);
      setCropMode(false);
    };

    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        {isImage && (
          <>
            {/* Top Image Studio Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setFitMode(false);
                    setZoom((z) => Math.max(25, z - 25));
                  }}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Reduzir zoom"
                  aria-label="Reduzir zoom"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="w-11 text-center text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                  {fitMode ? 'Auto' : `${zoom}%`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode(false);
                    setZoom((z) => Math.min(400, z + 25));
                  }}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Aumentar zoom"
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode((f) => !f);
                    setZoom(100);
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    fitMode
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title={fitMode ? 'Mostrar em 100% real' : 'Ajustar à tela'}
                  aria-label="Alternar ajuste à tela"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>

                <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

                <button
                  type="button"
                  onClick={() => {
                    setRotation((r) => (r + 270) % 360);
                    markEdited();
                  }}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Girar 90° esquerda"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRotation((r) => (r + 90) % 360);
                    markEdited();
                  }}
                  className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Girar 90° direita"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipH((f) => !f);
                    markEdited();
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    flipH
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Espelhar horizontalmente"
                >
                  <FlipHorizontal2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipV((f) => !f);
                    markEdited();
                  }}
                  className={`p-1.5 rounded-md transition-colors ${
                    flipV
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Espelhar verticalmente"
                >
                  <FlipVertical2 className="w-4 h-4" />
                </button>

                {isEditableImage && (
                  <>
                    <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

                    <button
                      type="button"
                      onClick={() => {
                        const next = !showAdjustPanel;
                        closeAllSubPanels();
                        setShowAdjustPanel(next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showAdjustPanel || !areFiltersDefault(filters)
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Ajustes</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !cropMode;
                        closeAllSubPanels();
                        setCropMode(next);
                        if (next) {
                          setFitMode(true);
                          setZoom(100);
                          setCropBox(
                            appliedCrop ?? {
                              xPct: 0.1,
                              yPct: 0.1,
                              wPct: 0.8,
                              hPct: 0.8,
                            }
                          );
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        cropMode || appliedCrop
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Crop className="w-3.5 h-3.5" />
                      <span>Recortar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !showResize;
                        closeAllSubPanels();
                        setShowResize(next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showResize
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Scaling className="w-3.5 h-3.5" />
                      <span>Tamanho</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const next = !showExportPanel;
                        closeAllSubPanels();
                        setShowExportPanel(next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showExportPanel
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <ImageDown className="w-3.5 h-3.5" />
                      <span>Comprimir / Converter</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setEyedropperMode((v) => !v);
                    setCropMode(false);
                  }}
                  className={`p-1.5 rounded-md border transition-colors ${
                    eyedropperMode
                      ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Conta-gotas: clique na imagem para inspecionar cor HEX/RGB"
                >
                  <Pipette className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setShowInfoPanel((v) => !v)}
                  className={`p-1.5 rounded-md border transition-colors ${
                    showInfoPanel
                      ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Informações e metadados EXIF"
                >
                  <Info className="w-4 h-4" />
                </button>

                {hasPendingTransforms && (
                  <>
                    <button
                      type="button"
                      onPointerDown={() => setComparingOriginal(true)}
                      onPointerUp={() => setComparingOriginal(false)}
                      onPointerLeave={() => setComparingOriginal(false)}
                      className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Segure para ver a imagem original"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Original</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetEdits}
                      className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                      title="Desfazer todas as edições na imagem"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>Resetar</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {dimensions && (
                  <>
                    <span>
                      {targetW || dimensions.w} × {targetH || dimensions.h} px
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>{formatBytes(entry.size)}</span>
              </div>
            </div>

            {/* Filters & Presets Drawer */}
            {showAdjustPanel && (
              <div className="px-4 py-3 bg-slate-50 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 space-y-3 text-xs shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-500 dark:text-slate-400 font-medium mr-1">
                      Estilos rápidos:
                    </span>
                    {FILTER_PRESETS.map((preset) => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setFilters(preset.filters);
                          markEdited();
                        }}
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-400"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAdjustPanel(false)}
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Brilho</span>
                      <span>{filters.brightness}%</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={200}
                      value={filters.brightness}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          brightness: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Contraste</span>
                      <span>{filters.contrast}%</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={200}
                      value={filters.contrast}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          contrast: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Saturação</span>
                      <span>{filters.saturate}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={250}
                      value={filters.saturate}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          saturate: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Preto & Branco</span>
                      <span>{filters.grayscale}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={filters.grayscale}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          grayscale: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Sépia</span>
                      <span>{filters.sepia}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={filters.sepia}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          sepia: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span>Desfoque</span>
                      <span>{filters.blur}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={0.5}
                      value={filters.blur}
                      onChange={(e) => {
                        setFilters((f) => ({
                          ...f,
                          blur: Number(e.target.value),
                        }));
                        markEdited();
                      }}
                      className="w-full accent-blue-600"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Compress & Convert Bar */}
            {showExportPanel && isEditableImage && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <span className="font-medium">Qualidade JPG/WEBP:</span>
                  <input
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={exportQuality}
                    onChange={(e) => {
                      setExportQuality(Number(e.target.value));
                      markEdited();
                    }}
                    className="w-28 accent-blue-600"
                  />
                  <span className="font-mono tabular-nums w-9">
                    {Math.round(exportQuality * 100)}%
                  </span>
                </label>

                {estimatedSize !== null && (
                  <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                    Estimativa:{' '}
                    <strong className="font-mono">
                      {formatBytes(estimatedSize)}
                    </strong>
                    {entry.size > 0 && estimatedSize < entry.size && (
                      <span className="ml-1 text-emerald-600 dark:text-emerald-400">
                        (-{Math.round((1 - estimatedSize / entry.size) * 100)}%)
                      </span>
                    )}
                  </span>
                )}

                <div className="flex items-center gap-1.5 ml-auto">
                  <span className="text-slate-500 dark:text-slate-400">
                    Salvar cópia como:
                  </span>
                  {(['png', 'jpg', 'webp'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => void handleConvertFormat(fmt)}
                      className="px-2.5 py-1 font-mono uppercase text-[11px] font-medium rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-blue-600 hover:text-white transition-colors"
                    >
                      .{fmt}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowExportPanel(false)}
                    className="p-1 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Resize controls bar */}
            {showResize && dimensions && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
                <span className="font-medium text-blue-900 dark:text-blue-200">
                  Redimensionar saída (px):
                </span>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-600 dark:text-slate-300">L:</span>
                  <input
                    type="number"
                    min={16}
                    max={8000}
                    value={targetW}
                    onChange={(e) => {
                      const w = Math.max(16, Number(e.target.value) || 16);
                      setTargetW(w);
                      if (lockAspect && dimensions.w > 0) {
                        setTargetH(
                          Math.max(
                            16,
                            Math.round((w * dimensions.h) / dimensions.w)
                          )
                        );
                      }
                      markEdited();
                    }}
                    className="w-20 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setLockAspect((l) => !l)}
                  className="p-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300"
                  title={lockAspect ? 'Proporção travada' : 'Proporção livre'}
                >
                  {lockAspect ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5" />
                  )}
                </button>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-slate-600 dark:text-slate-300">A:</span>
                  <input
                    type="number"
                    min={16}
                    max={8000}
                    value={targetH}
                    onChange={(e) => {
                      const h = Math.max(16, Number(e.target.value) || 16);
                      setTargetH(h);
                      if (lockAspect && dimensions.h > 0) {
                        setTargetW(
                          Math.max(
                            16,
                            Math.round((h * dimensions.w) / dimensions.h)
                          )
                        );
                      }
                      markEdited();
                    }}
                    className="w-20 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 font-mono tabular-nums"
                  />
                </label>
                <div className="flex items-center gap-1">
                  {[0.5, 0.75].map((factor) => (
                    <button
                      key={factor}
                      type="button"
                      onClick={() => {
                        setTargetW(Math.max(16, Math.round(dimensions.w * factor)));
                        setTargetH(Math.max(16, Math.round(dimensions.h * factor)));
                        markEdited();
                      }}
                      className="px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-[11px] font-mono"
                    >
                      {Math.round(factor * 100)}%
                    </button>
                  ))}
                </div>
                <span className="text-slate-500 dark:text-slate-400">
                  Original: {dimensions.w} × {dimensions.h} px
                </span>
                <button
                  type="button"
                  onClick={() => setShowResize(false)}
                  className="ml-auto p-1 text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Crop action bar with Aspect Ratio Presets */}
            {cropMode && (
              <div className="flex flex-wrap items-center gap-2.5 px-4 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
                <span className="font-medium text-blue-900 dark:text-blue-200">
                  Proporção:
                </span>
                {CROP_RATIOS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handleApplyCropPreset(opt.ratio)}
                    className={`px-2 py-1 rounded border text-[11px] font-medium ${
                      cropRatio === opt.ratio
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
                {dimensions && (
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {Math.round(cropBox.wPct * dimensions.w)} ×{' '}
                    {Math.round(cropBox.hPct * dimensions.h)} px
                  </span>
                )}
                <div className="flex items-center gap-1.5 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedCrop(cropBox);
                      setCropMode(false);
                      if (dimensions) {
                        setTargetW(Math.round(cropBox.wPct * dimensions.w));
                        setTargetH(Math.round(cropBox.hPct * dimensions.h));
                      }
                      markEdited();
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Aplicar recorte</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCropMode(false)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            {/* Eyedropper Color Readout Bar */}
            {eyedropperMode && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0">
                <span className="text-slate-600 dark:text-slate-300">
                  Clique sobre qualquer ponto da imagem para capturar a cor:
                </span>
                {sampledColor && (
                  <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                    <span
                      className="w-4 h-4 rounded border border-slate-300 dark:border-slate-600"
                      style={{ backgroundColor: sampledColor.hex }}
                    />
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {sampledColor.hex}
                    </span>
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      {sampledColor.rgb}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(sampledColor.hex);
                        setCopiedColor(true);
                      }}
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline ml-1"
                    >
                      {copiedColor ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedColor ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* EXIF / Technical Metadata Strip */}
            {showInfoPanel && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                {dimensions && (
                  <>
                    <span>
                      Resolução:{' '}
                      <strong>
                        {dimensions.w} × {dimensions.h} px
                      </strong>
                    </span>
                    <span>
                      Megapixels:{' '}
                      <strong>
                        {((dimensions.w * dimensions.h) / 1_000_000).toFixed(2)}{' '}
                        MP
                      </strong>
                    </span>
                    <span>
                      Proporção:{' '}
                      <strong>
                        {(dimensions.w / Math.max(1, dimensions.h)).toFixed(2)}:1
                      </strong>
                    </span>
                  </>
                )}
                <span>
                  Tipo: <strong>{entry.mimeType || ext.toUpperCase()}</strong>
                </span>
                {exif?.make && (
                  <span>
                    Câmera:{' '}
                    <strong>
                      {exif.make} {exif.model ?? ''}
                    </strong>
                  </span>
                )}
                {exif?.dateTime && (
                  <span>
                    Data EXIF: <strong>{exif.dateTime}</strong>
                  </span>
                )}
                {exif?.software && (
                  <span>
                    Software: <strong>{exif.software}</strong>
                  </span>
                )}
              </div>
            )}
          </>
        )}

        {/* Viewport */}
        <div
          className="flex-1 overflow-auto flex items-center justify-center p-6"
          onWheel={(e) => {
            if (isImage && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              setFitMode(false);
              setZoom((z) =>
                Math.max(25, Math.min(400, z + (e.deltaY < 0 ? 15 : -15)))
              );
            }
          }}
        >
          {loading ? (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Carregando mídia local...
            </div>
          ) : !sourceUrl ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Pré-visualização indisponível para este arquivo.
            </p>
          ) : isImage ? (
            <div className="ld-checkerboard rounded-lg border border-slate-200 dark:border-slate-800 p-2 overflow-hidden">
              <div ref={cropContainerRef} className="relative inline-block">
                <img
                  ref={imgRef}
                  src={sourceUrl}
                  alt={entry.name}
                  draggable={false}
                  onClick={handleSampleColorAtClick}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    const dims = {
                      w: img.naturalWidth,
                      h: img.naturalHeight,
                    };
                    setDimensions(dims);
                    setTargetW((prev) => (prev === 0 ? dims.w : prev));
                    setTargetH((prev) => (prev === 0 ? dims.h : prev));
                  }}
                  style={{
                    transform:
                      cropMode || comparingOriginal
                        ? undefined
                        : `scale(${((fitMode ? 100 : zoom) / 100) * (flipH ? -1 : 1)}, ${((fitMode ? 100 : zoom) / 100) * (flipV ? -1 : 1)}) rotate(${rotation}deg)`,
                    filter: comparingOriginal ? 'none' : cssFilterStr,
                    clipPath:
                      !cropMode && !comparingOriginal && appliedCrop
                        ? `inset(${appliedCrop.yPct * 100}% ${(1 - appliedCrop.xPct - appliedCrop.wPct) * 100}% ${(1 - appliedCrop.yPct - appliedCrop.hPct) * 100}% ${appliedCrop.xPct * 100}%)`
                        : undefined,
                    transition: 'transform 140ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                  className={`${
                    fitMode
                      ? 'max-w-full max-h-[66vh] object-contain'
                      : 'max-w-none'
                  } block select-none ${eyedropperMode ? 'cursor-crosshair' : ''}`}
                />

                {cropMode && (
                  <div className="absolute inset-0 bg-slate-950/45 select-none touch-none">
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        cropDragRef.current = {
                          mode: 'move',
                          startX: e.clientX,
                          startY: e.clientY,
                          orig: { ...cropBox },
                        };
                      }}
                      style={{
                        left: `${cropBox.xPct * 100}%`,
                        top: `${cropBox.yPct * 100}%`,
                        width: `${cropBox.wPct * 100}%`,
                        height: `${cropBox.hPct * 100}%`,
                      }}
                      className="absolute border-2 border-blue-400 bg-white/10 cursor-move shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]"
                    >
                      {/* Rule of thirds guide lines */}
                      <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                        <div className="border-r border-b border-white/30" />
                        <div className="border-r border-b border-white/30" />
                        <div className="border-b border-white/30" />
                        <div className="border-r border-b border-white/30" />
                        <div className="border-r border-b border-white/30" />
                        <div className="border-b border-white/30" />
                        <div className="border-r border-white/30" />
                        <div className="border-r border-white/30" />
                        <div />
                      </div>
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          cropDragRef.current = {
                            mode: 'resize',
                            startX: e.clientX,
                            startY: e.clientY,
                            orig: { ...cropBox },
                          };
                        }}
                        className="absolute -bottom-2 -right-2 w-4 h-4 rounded-xs bg-blue-600 border-2 border-white cursor-nwse-resize"
                        title="Redimensionar área de recorte"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : isVideo ? (
            <div className="w-full max-w-4xl space-y-3">
              <video
                ref={videoRef}
                src={sourceUrl}
                controls
                className="w-full max-h-[68vh] rounded-lg bg-black border border-slate-200 dark:border-slate-800"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{entry.mimeType || 'Vídeo'}</span>
                  <span>·</span>
                  <span>{formatBytes(entry.size)}</span>
                  <span className="hidden sm:inline">·</span>
                  <span className="hidden sm:inline">
                    {formatDate(entry.lastModified)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={playbackRate}
                    onChange={(e) => setPlaybackRate(Number(e.target.value))}
                    aria-label="Velocidade de reprodução"
                    className="h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
                  >
                    {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                      <option key={r} value={r}>
                        {r}x
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setLoopMedia((l) => !l)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-xs ${
                      loopMedia
                        ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                    title="Repetir continuamente"
                  >
                    <Repeat className="w-3.5 h-3.5" />
                    <span>Loop</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCaptureVideoFrame()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium"
                  >
                    <Camera className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Capturar quadro (PNG)</span>
                  </button>
                </div>
              </div>
            </div>
          ) : isAudio ? (
            <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {entry.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  {entry.mimeType || 'Áudio'} · {formatBytes(entry.size)} ·{' '}
                  {formatDate(entry.lastModified)}
                </p>
              </div>
              <audio ref={audioRef} src={sourceUrl} controls className="w-full" />
              <div className="flex items-center justify-end gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  Velocidade:
                </span>
                {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setPlaybackRate(r)}
                    className={`px-2 py-1 rounded font-mono text-[11px] border ${
                      playbackRate === r
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {r}x
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setLoopMedia((l) => !l)}
                  className={`p-1.5 rounded border ${
                    loopMedia
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500'
                  }`}
                  title="Repetir áudio"
                >
                  <Repeat className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    );
  }
);
