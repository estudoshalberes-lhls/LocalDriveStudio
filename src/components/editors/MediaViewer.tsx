import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Check,
  Crop,
  FlipHorizontal2,
  FlipVertical2,
  ImageDown,
  Lock,
  Maximize2,
  RotateCcw,
  RotateCw,
  Scaling,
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

const EDITABLE_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);

export const MediaViewer = forwardRef<EditorHandle, BaseEditorProps>(
  function MediaViewer(
    { entry, onDirtyChange, onError, onSaveCompanionFile },
    ref
  ) {
    const [sourceUrl, setSourceUrl] = useState<string | null>(null);
    const [zoom, setZoom] = useState(100);
    const [rotation, setRotation] = useState(0);
    const [flipH, setFlipH] = useState(false);
    const [flipV, setFlipV] = useState(false);
    const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(
      null
    );
    const [loading, setLoading] = useState(true);

    // Resize state
    const [showResize, setShowResize] = useState(false);
    const [targetW, setTargetW] = useState(0);
    const [targetH, setTargetH] = useState(0);
    const [lockAspect, setLockAspect] = useState(true);

    // Interactive crop state
    const [cropMode, setCropMode] = useState(false);
    const [cropBox, setCropBox] = useState<CropBox>({
      xPct: 0.1,
      yPct: 0.1,
      wPct: 0.8,
      hPct: 0.8,
    });
    const [appliedCrop, setAppliedCrop] = useState<CropBox | null>(null);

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
        setRotation(0);
        setFlipH(false);
        setFlipV(false);
        setDimensions(null);
        setAppliedCrop(null);
        setCropMode(false);
        setShowResize(false);
        onDirtyChange(false);

        try {
          const file = await readEntryFile(entry);
          if (cancelled) return;
          activeUrl = URL.createObjectURL(file);
          setSourceUrl(activeUrl);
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
    }, [entry, onDirtyChange, onError]);

    // Pointer listeners for interactive crop box move/resize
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
          setCropBox({
            ...drag.orig,
            wPct: Math.max(
              0.08,
              Math.min(1 - drag.orig.xPct, drag.orig.wPct + dx)
            ),
            hPct: Math.max(
              0.08,
              Math.min(1 - drag.orig.yPct, drag.orig.hPct + dy)
            ),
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
    }, [cropMode]);

    const renderEditedBlob = useCallback(
      async (overrideMime?: 'image/png' | 'image/jpeg' | 'image/webp'): Promise<Blob> => {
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

        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);

        const drawW = swapAxes ? canvas.height : canvas.width;
        const drawH = swapAxes ? canvas.width : canvas.height;
        ctx.drawImage(img, sx, sy, sw, sh, -drawW / 2, -drawH / 2, drawW, drawH);

        return await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) =>
              b ? resolve(b) : reject(new Error('Falha ao codificar imagem.')),
            mime,
            mime === 'image/png' ? undefined : 0.92
          );
        });
      },
      [appliedCrop, dimensions, ext, flipH, flipV, rotation, targetH, targetW]
    );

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
      setAppliedCrop(null);
      setCropMode(false);
      if (dimensions) {
        setTargetW(dimensions.w);
        setTargetH(dimensions.h);
      }
      onDirtyChange(false);
    };

    const handleConvertFormat = async (
      format: 'png' | 'jpg' | 'webp'
    ) => {
      try {
        const mime =
          format === 'jpg'
            ? 'image/jpeg'
            : format === 'webp'
              ? 'image/webp'
              : 'image/png';
        const blob = await renderEditedBlob(mime);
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

    const hasPendingTransforms =
      rotation !== 0 ||
      flipH ||
      flipV ||
      appliedCrop !== null ||
      (dimensions !== null &&
        (targetW !== dimensions.w || targetH !== dimensions.h));

    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        {isImage && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(25, z - 25))}
                  className="p-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Reduzir zoom"
                  aria-label="Reduzir zoom"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="w-11 text-center text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                  {zoom}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(300, z + 25))}
                  className="p-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Aumentar zoom"
                  aria-label="Aumentar zoom"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  className="p-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Zoom 100%"
                  aria-label="Zoom 100%"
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
                  className="p-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Girar 90° esquerda"
                  aria-label="Girar 90° esquerda"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRotation((r) => (r + 90) % 360);
                    markEdited();
                  }}
                  className="p-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  title="Girar 90° direita"
                  aria-label="Girar 90° direita"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipH((f) => !f);
                    markEdited();
                  }}
                  className={`p-2 rounded-md transition-colors ${
                    flipH
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Espelhar horizontalmente"
                  aria-label="Espelhar horizontalmente"
                >
                  <FlipHorizontal2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFlipV((f) => !f);
                    markEdited();
                  }}
                  className={`p-2 rounded-md transition-colors ${
                    flipV
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  title="Espelhar verticalmente"
                  aria-label="Espelhar verticalmente"
                >
                  <FlipVertical2 className="w-4 h-4" />
                </button>

                {isEditableImage && (
                  <>
                    <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

                    <button
                      type="button"
                      onClick={() => {
                        setCropMode((c) => !c);
                        setShowResize(false);
                        if (!cropMode) {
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
                        setShowResize((s) => !s);
                        setCropMode(false);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        showResize
                          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Scaling className="w-3.5 h-3.5" />
                      <span>Redimensionar</span>
                    </button>

                    {hasPendingTransforms && (
                      <button
                        type="button"
                        onClick={handleResetEdits}
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                        title="Desfazer edições na imagem"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>Resetar</span>
                      </button>
                    )}

                    <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

                    <div className="inline-flex items-center gap-1">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                        <ImageDown className="w-3.5 h-3.5" />
                        Converter:
                      </span>
                      {(['png', 'jpg', 'webp'] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => void handleConvertFormat(fmt)}
                          className="px-2 py-1 text-[11px] font-mono uppercase rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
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
                <span aria-hidden="true">·</span>
                <span>{entry.mimeType || ext.toUpperCase()}</span>
              </div>
            </div>

            {/* Resize controls bar */}
            {showResize && dimensions && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs">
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
                  title={
                    lockAspect
                      ? 'Proporção travada'
                      : 'Proporção livre'
                  }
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

            {/* Crop action bar */}
            {cropMode && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs">
                <span className="font-medium text-blue-900 dark:text-blue-200">
                  Arraste a caixa ou o canto inferior direito para definir o recorte:
                </span>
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
            )}
          </>
        )}

        <div className="flex-1 overflow-auto flex items-center justify-center p-6">
          {loading ? (
            <div className="w-64 h-48 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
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
                    transform: cropMode
                      ? undefined
                      : `scale(${(zoom / 100) * (flipH ? -1 : 1)}, ${(zoom / 100) * (flipV ? -1 : 1)}) rotate(${rotation}deg)`,
                    clipPath:
                      !cropMode && appliedCrop
                        ? `inset(${appliedCrop.yPct * 100}% ${(1 - appliedCrop.xPct - appliedCrop.wPct) * 100}% ${(1 - appliedCrop.yPct - appliedCrop.hPct) * 100}% ${appliedCrop.xPct * 100}%)`
                        : undefined,
                    transition: 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                  className="max-w-full max-h-[68vh] object-contain block select-none"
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
            <div className="w-full max-w-4xl space-y-4">
              <video
                src={sourceUrl}
                controls
                className="w-full max-h-[72vh] rounded-lg bg-black border border-slate-200 dark:border-slate-800"
              />
              <div className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span>{entry.mimeType || 'Vídeo'}</span>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(entry.size)}</span>
                <span aria-hidden="true">·</span>
                <span>Modificado em {formatDate(entry.lastModified)}</span>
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
              <audio src={sourceUrl} controls className="w-full" />
            </div>
          ) : null}
        </div>
      </div>
    );
  }
);
