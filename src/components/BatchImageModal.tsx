import { useState } from 'react';
import { ImageDown, Loader2, SlidersHorizontal, X } from 'lucide-react';
import type { LocalEntry } from '../types/files';

export interface BatchImageOptions {
  targetFormat: 'webp' | 'jpg' | 'png' | 'avif';
  quality: number;
  maxWidth?: number;
  maxHeight?: number;
}

interface BatchImageModalProps {
  entries: LocalEntry[];
  onClose: () => void;
  onRun: (options: BatchImageOptions) => Promise<void>;
}

export function BatchImageModal({
  entries,
  onClose,
  onRun,
}: BatchImageModalProps) {
  const [targetFormat, setTargetFormat] =
    useState<BatchImageOptions['targetFormat']>('webp');
  const [quality, setQuality] = useState(82);
  const [resizeEnabled, setResizeEnabled] = useState(false);
  const [maxWidth, setMaxWidth] = useState(1920);
  const [maxHeight, setMaxHeight] = useState(1080);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await onRun({
        targetFormat,
        quality,
        maxWidth: resizeEnabled && maxWidth > 0 ? maxWidth : undefined,
        maxHeight: resizeEnabled && maxHeight > 0 ? maxHeight : undefined,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Converter e redimensionar imagens em lote"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Converter e otimizar imagens
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {entries.length}{' '}
                {entries.length === 1 ? 'imagem selecionada' : 'imagens selecionadas'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Formato de saída
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {(['webp', 'jpg', 'png', 'avif'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setTargetFormat(fmt)}
                  className={`py-2 text-xs font-medium rounded-lg border uppercase transition-colors ${
                    targetFormat === fmt
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  .{fmt}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="batch-img-quality"
                className="font-medium text-slate-700 dark:text-slate-300"
              >
                Qualidade de compressão
              </label>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {quality}%
              </span>
            </div>
            <input
              id="batch-img-quality"
              type="range"
              min={20}
              max={100}
              step={1}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>

          <div className="space-y-2.5 pt-1 border-t border-slate-100 dark:border-slate-800">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={resizeEnabled}
                onChange={(e) => setResizeEnabled(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              <span>Redimensionar proporcionalmente (limite máximo)</span>
            </label>

            {resizeEnabled && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Largura máx. (px)
                  </label>
                  <input
                    type="number"
                    min={64}
                    max={8192}
                    value={maxWidth}
                    onChange={(e) => setMaxWidth(Number(e.target.value))}
                    className="w-full h-9 px-3 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Altura máx. (px)
                  </label>
                  <input
                    type="number"
                    min={64}
                    max={8192}
                    value={maxHeight}
                    onChange={(e) => setMaxHeight(Number(e.target.value))}
                    className="w-full h-9 px-3 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Os arquivos convertidos serão salvos na pasta atual mantendo os originais intactos.
          </p>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImageDown className="w-3.5 h-3.5" />
              )}
              <span>{busy ? 'Processando...' : 'Converter imagens'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
