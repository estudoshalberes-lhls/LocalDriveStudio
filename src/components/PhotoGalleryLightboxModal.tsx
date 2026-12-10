import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Info,
  Loader2,
  MapPin,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { readEntryAsArrayBuffer, readEntryFile } from '../services/fileSystem';
import { sanitizeFileMetadata } from '../services/privacySanitizer';
import type { LocalEntry } from '../types/files';
import { parseJpegExif, type ExifMetadata } from '../utils/exifTools';
import { formatBytes, formatDate } from '../utils/fileHelpers';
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
  const [showExif, setShowExif] = useState(true);
  const [exif, setExif] = useState<ExifMetadata | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [slideshow, setSlideshow] = useState(false);
  const [strippingExif, setStrippingExif] = useState(false);
  const [enhanceStudioOpen, setEnhanceStudioOpen] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const thumbsRef = useRef<Record<string, string>>({});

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

  // Load main image + EXIF
  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    let objUrl: string | null = null;
    setZoom(1);
    setExif(null);
    setDims(null);

    void (async () => {
      try {
        const file = await readEntryFile(current);
        if (cancelled) return;
        objUrl = URL.createObjectURL(file);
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
        const file = await readEntryFile(compareEntry);
        if (cancelled) return;
        objUrl = URL.createObjectURL(file);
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

  // Lazy load nearby filmstrip thumbnails
  useEffect(() => {
    let cancelled = false;
    const windowItems = filteredImages.slice(
      Math.max(0, safeIdx - 8),
      Math.min(filteredImages.length, safeIdx + 12)
    );
    void (async () => {
      for (const item of windowItems) {
        if (cancelled || thumbsRef.current[item.path]) continue;
        try {
          const f = await readEntryFile(item);
          if (cancelled) return;
          const u = URL.createObjectURL(f);
          thumbsRef.current[item.path] = u;
          setThumbs((prev) => ({ ...prev, [item.path]: u }));
        } catch {
          // ignore
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filteredImages, safeIdx]);

  useEffect(() => {
    return () => {
      Object.values(thumbsRef.current).forEach((u) => URL.revokeObjectURL(u));
      thumbsRef.current = {};
    };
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
    const onKey = (e: KeyboardEvent) => {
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
      } else if (e.key === 'c' || e.key === 'C') {
        setCompareIdx((prev) =>
          prev !== null
            ? null
            : filteredImages.length > 1
              ? (safeIdx + 1) % filteredImages.length
              : null
        );
      } else if (e.key === '+' || e.key === '=') {
        setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))));
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      } else if (/^[1-5]$/.test(e.key) && current) {
        setRating(current.path, Number(e.key));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, filteredImages.length, onClose, safeIdx, setRating]);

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

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex flex-col select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Galeria de fotos profissional"
    >
      {/* Top Toolbar */}
      <div className="h-14 px-4 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Camera className="w-4 h-4 text-blue-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate">
              {current?.name || 'Galeria de Fotos'}
            </div>
            <div className="text-[11px] text-slate-400 tabular-nums">
              {filteredImages.length > 0
                ? `${safeIdx + 1} / ${filteredImages.length}`
                : '0 fotos'}
              {current ? ` · ${formatBytes(current.size)}` : ''}
              {dims ? ` · ${dims.w}×${dims.h}px` : ''}
            </div>
          </div>
        </div>

        {/* Center controls: Triage & Filter */}
        <div className="hidden md:flex items-center gap-3">
          {current && (
            <div
              className="flex items-center gap-0.5 px-2 py-1 rounded-lg bg-slate-800 border border-slate-700"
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
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-800 border border-slate-700">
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
            className="h-8 px-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-200 focus:outline-none"
            aria-label="Filtrar galeria por estrelas"
          >
            <option value={0}>Todas ({images.length})</option>
            <option value={1}>1+ estrelas</option>
            <option value={3}>3+ estrelas</option>
            <option value={4}>4+ estrelas</option>
            <option value={5}>5 estrelas</option>
          </select>
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {current && (
            <button
              type="button"
              onClick={() => setEnhanceStudioOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              title="Melhorar nitidez, iluminação, cores e resolução HD"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Melhorar qualidade</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSlideshow((s) => !s)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              slideshow
                ? 'bg-blue-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
            title="Apresentação automática (Espaço)"
          >
            {slideshow ? (
              <Pause className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span className="hidden lg:inline">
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
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                compareIdx !== null
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
              }`}
              title="Comparar antes/depois com outra foto (C)"
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Antes/depois</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
            }
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="Diminuir zoom (-)"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-[11px] tabular-nums text-slate-400 w-10 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))
            }
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
            title="Aumentar zoom (+)"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowExif((s) => !s)}
            className={`p-1.5 rounded-lg transition-colors ${
              showExif
                ? 'bg-blue-600 text-white'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
            }`}
            title="Metadados EXIF e GPS (I)"
          >
            <Info className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-red-600 text-slate-200 transition-colors ml-1"
            aria-label="Fechar galeria"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Viewport + EXIF Sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <div className="flex-1 relative flex items-center justify-center overflow-hidden bg-slate-950 p-4">
          {filteredImages.length > 1 && (
            <>
              <button
                type="button"
                onClick={() =>
                  setActiveIdx(
                    (safeIdx - 1 + filteredImages.length) % filteredImages.length
                  )
                }
                className="absolute left-3 z-20 p-2.5 rounded-full bg-slate-900/80 hover:bg-slate-800 border border-slate-700 text-white"
                aria-label="Foto anterior"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setActiveIdx((safeIdx + 1) % filteredImages.length)
                }
                className="absolute right-3 z-20 p-2.5 rounded-full bg-slate-900/80 hover:bg-slate-800 border border-slate-700 text-white"
                aria-label="Próxima foto"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          {!current ? (
            <div className="text-sm text-slate-400">
              Nenhuma imagem corresponde ao filtro selecionado.
            </div>
          ) : compareIdx !== null && compareUrl && mainUrl ? (
            <div className="relative w-full h-full max-w-5xl max-h-full flex items-center justify-center overflow-hidden">
              <div className="relative inline-block max-w-full max-h-full overflow-hidden rounded-lg border border-slate-800">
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
                <div className="absolute top-3 left-3 px-2 py-1 rounded bg-black/70 text-[11px] font-medium text-white">
                  A: {current.name}
                </div>
                <div className="absolute top-3 right-3 px-2 py-1 rounded bg-black/70 text-[11px] font-medium text-white">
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
          ) : mainUrl ? (
            <img
              src={mainUrl}
              alt={current.name}
              onLoad={(e) => {
                const el = e.currentTarget;
                setDims({ w: el.naturalWidth, h: el.naturalHeight });
              }}
              style={{ transform: `scale(${zoom})` }}
              className="max-w-full max-h-full object-contain transition-transform duration-150"
            />
          ) : (
            <Loader2 className="w-7 h-7 animate-spin text-blue-500" />
          )}
        </div>

        {/* EXIF & Privacy Side Panel */}
        {showExif && current && (
          <aside className="w-72 sm:w-80 border-l border-slate-800 bg-slate-900/95 p-4 overflow-y-auto space-y-4 shrink-0">
            <div>
              <h3 className="text-xs font-semibold text-slate-200 mb-2">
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
              <div className="pt-3 border-t border-slate-800 space-y-1.5">
                <label className="text-xs font-semibold text-slate-200">
                  Foto B (Comparação)
                </label>
                <select
                  value={compareIdx}
                  onChange={(e) => setCompareIdx(Number(e.target.value))}
                  className="w-full h-8 px-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-200"
                >
                  {filteredImages.map((img, i) => (
                    <option key={img.path} value={i}>
                      {i + 1}. {img.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="pt-3 border-t border-slate-800">
              <h3 className="text-xs font-semibold text-slate-200 mb-2">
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
      <div className="h-20 px-4 border-t border-slate-800 bg-slate-900/95 flex items-center gap-2 overflow-x-auto shrink-0">
        {filteredImages.map((img, i) => {
          const active = i === safeIdx;
          const tri = triageMap[img.path];
          return (
            <button
              key={img.path}
              type="button"
              onClick={() => setActiveIdx(i)}
              className={`relative w-14 h-14 rounded-lg overflow-hidden shrink-0 border-2 transition-all ${
                active
                  ? 'border-blue-500 scale-105'
                  : 'border-transparent opacity-65 hover:opacity-100'
              }`}
              title={img.name}
            >
              {thumbs[img.path] ? (
                <img
                  src={thumbs[img.path]}
                  alt={img.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-slate-800 flex items-center justify-center text-[11px] text-slate-400">
                  {img.extension.toUpperCase()}
                </div>
              )}
              {tri?.rating ? (
                <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/75 text-[11px] font-mono text-amber-400">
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
