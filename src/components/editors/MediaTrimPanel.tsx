import { Film, Loader2, X } from 'lucide-react';
import { formatMediaTime } from './mediaViewerHelpers';

export interface VideoStoryboardStripProps {
  loading: boolean;
  frames: { timeSec: number; dataUrl: string }[];
  onSeekToFrame: (timeSec: number) => void;
  onClose: () => void;
}

export function VideoStoryboardStrip({
  loading,
  frames,
  onSeekToFrame,
  onClose,
}: VideoStoryboardStripProps) {
  return (
    <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5">
          <Film className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          <span>Tira de cenas (clique para ir ao momento)</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          aria-label="Fechar tira de cenas"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {loading ? (
        <div className="py-5 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Capturando quadros ao longo do vídeo...</span>
        </div>
      ) : frames.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
          Não foi possível gerar miniaturas de cenas para este vídeo.
        </p>
      ) : (
        <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
          {frames.map((frame) => (
            <button
              key={frame.timeSec}
              type="button"
              onClick={() => onSeekToFrame(frame.timeSec)}
              className="group relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 hover:border-blue-500 transition-colors bg-black text-left"
              title={`Ir para ${formatMediaTime(frame.timeSec)}`}
            >
              <img
                src={frame.dataUrl}
                alt={`Cena ${formatMediaTime(frame.timeSec)}`}
                className="w-full aspect-video object-cover group-hover:scale-105 transition-transform"
              />
              <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums text-white">
                {formatMediaTime(frame.timeSec)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export type MediaTrimMode =
  | 'full-mp3'
  | 'trim-mp3'
  | 'trim-wav'
  | 'trim-mp4'
  | 'trim-webm'
  | 'trim-gif'
  | 'trim-mute';

export interface MediaTrimPanelProps {
  variant: 'video' | 'audio';
  showPanel: boolean;
  maxDuration: number;
  currentTime: number;
  trimStartSec: number;
  trimEndSec: number;
  trimBitrate: 128 | 192 | 320;
  exportBusy: boolean;
  exportPct: number;
  exportLabel: string;
  exportDoneMsg: string | null;
  onChangeTrimStart: (val: number) => void;
  onChangeTrimEnd: (val: number) => void;
  onChangeTrimBitrate: (val: 128 | 192 | 320) => void;
  onRunAction: (mode: MediaTrimMode) => void;
  onCancelExport: () => void;
  onDismissDoneMsg: () => void;
}

export function MediaTrimPanel({
  variant,
  showPanel,
  maxDuration,
  currentTime,
  trimStartSec,
  trimEndSec,
  trimBitrate,
  exportBusy,
  exportPct,
  exportLabel,
  exportDoneMsg,
  onChangeTrimStart,
  onChangeTrimEnd,
  onChangeTrimBitrate,
  onRunAction,
  onCancelExport,
  onDismissDoneMsg,
}: MediaTrimPanelProps) {
  const isVideoVariant = variant === 'video';

  return (
    <div
      className={
        isVideoVariant
          ? 'p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs'
          : 'p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3 text-xs'
      }
    >
      {showPanel && (
        <div
          className={`flex flex-wrap items-end justify-between ${
            isVideoVariant ? 'gap-3' : 'gap-2.5'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
              <span>{isVideoVariant ? 'Início (seg)' : 'Início (s)'}</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, maxDuration)}
                  step={0.1}
                  value={trimStartSec}
                  onChange={(e) =>
                    onChangeTrimStart(Math.max(0, Number(e.target.value) || 0))
                  }
                  className={`${
                    isVideoVariant
                      ? 'w-20 h-7 px-2 bg-white dark:bg-slate-800'
                      : 'w-16 h-7 px-1.5 bg-white dark:bg-slate-900'
                  } rounded border border-slate-200 dark:border-slate-700 font-mono tabular-nums`}
                />
                <button
                  type="button"
                  onClick={() => onChangeTrimStart(Math.round(currentTime * 10) / 10)}
                  className={`${
                    isVideoVariant
                      ? 'h-7 px-2 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100'
                      : 'h-7 px-1.5 bg-white dark:bg-slate-900'
                  } rounded border border-slate-200 dark:border-slate-700 text-[11px]`}
                  title="Usar tempo atual como início"
                >
                  Atual
                </button>
              </div>
            </label>

            <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
              <span>{isVideoVariant ? 'Fim (seg)' : 'Fim (s)'}</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, maxDuration)}
                  step={0.1}
                  value={trimEndSec || Math.round(maxDuration * 10) / 10}
                  onChange={(e) =>
                    onChangeTrimEnd(Math.max(0, Number(e.target.value) || 0))
                  }
                  className={`${
                    isVideoVariant
                      ? 'w-20 h-7 px-2 bg-white dark:bg-slate-800'
                      : 'w-16 h-7 px-1.5 bg-white dark:bg-slate-900'
                  } rounded border border-slate-200 dark:border-slate-700 font-mono tabular-nums`}
                />
                <button
                  type="button"
                  onClick={() => onChangeTrimEnd(Math.round(currentTime * 10) / 10)}
                  className={`${
                    isVideoVariant
                      ? 'h-7 px-2 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100'
                      : 'h-7 px-1.5 bg-white dark:bg-slate-900'
                  } rounded border border-slate-200 dark:border-slate-700 text-[11px]`}
                  title="Usar tempo atual como fim"
                >
                  Atual
                </button>
              </div>
            </label>

            <label className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
              <span>{isVideoVariant ? 'Bitrate MP3' : 'Qualidade'}</span>
              <select
                value={trimBitrate}
                onChange={(e) =>
                  onChangeTrimBitrate(Number(e.target.value) as 128 | 192 | 320)
                }
                className={`h-7 ${
                  isVideoVariant
                    ? 'px-2 bg-white dark:bg-slate-800'
                    : 'px-1.5 bg-white dark:bg-slate-900'
                } rounded border border-slate-200 dark:border-slate-700 font-mono`}
              >
                <option value={128}>{isVideoVariant ? '128 kbps' : '128k'}</option>
                <option value={192}>{isVideoVariant ? '192 kbps' : '192k'}</option>
                <option value={320}>{isVideoVariant ? '320 kbps' : '320k'}</option>
              </select>
            </label>
          </div>

          {isVideoVariant ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => onRunAction('trim-mp4')}
                className="h-7 px-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:opacity-45 text-white font-medium"
                title="Salvar trecho recortado em .MP4 (FFmpeg / WASM) direto na pasta"
              >
                Salvar trecho .MP4
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => onRunAction('trim-mp3')}
                className="h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white font-medium"
              >
                Extrair trecho .MP3
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => onRunAction('trim-wav')}
                className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-medium"
              >
                Trecho .WAV
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => onRunAction('trim-webm')}
                className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-medium"
              >
                Clipe .WebM
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => onRunAction('trim-gif')}
                className="h-7 px-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 font-medium"
                title="Gerar GIF animado (.gif) do trecho selecionado (até 15s) direto na pasta"
              >
                Criar GIF (.gif)
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => onRunAction('trim-mute')}
                className="h-7 px-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 font-medium"
                title="Remover faixa de áudio e salvar vídeo mudo (.mp4) na pasta"
              >
                Vídeo sem áudio (Mudo)
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => onRunAction('trim-mp3')}
                className="h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white font-medium"
              >
                Salvar trecho .MP3
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => onRunAction('trim-wav')}
                className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 font-medium"
              >
                Trecho .WAV
              </button>
            </div>
          )}
        </div>
      )}

      {exportBusy && (
        <div className={isVideoVariant ? 'space-y-1.5' : 'space-y-1'}>
          <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
            <span>{exportLabel}</span>
            <div className="flex items-center gap-2">
              <span className="font-mono">{exportPct}%</span>
              {isVideoVariant && (
                <button
                  type="button"
                  onClick={onCancelExport}
                  className="text-red-600 hover:underline"
                >
                  Cancelar
                </button>
              )}
            </div>
          </div>
          <div
            className={`h-1.5 w-full rounded-full overflow-hidden ${
              isVideoVariant
                ? 'bg-slate-100 dark:bg-slate-800'
                : 'bg-slate-200 dark:bg-slate-800'
            }`}
          >
            <div
              className={`h-full transition-[width] duration-150 ${
                isVideoVariant ? 'bg-emerald-600' : 'bg-blue-600'
              }`}
              style={{ width: `${Math.max(4, exportPct)}%` }}
            />
          </div>
        </div>
      )}

      {exportDoneMsg && !exportBusy && (
        <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-400">
          <span>{exportDoneMsg}</span>
          <button
            type="button"
            onClick={onDismissDoneMsg}
            className="text-slate-400 hover:text-slate-700"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
