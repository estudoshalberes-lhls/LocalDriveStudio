import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Film,
  Loader2,
  Music,
  Play,
  Square,
  X,
} from 'lucide-react';
import type { LocalEntry } from '../types/files';
import { readEntryFile } from '../services/fileSystem';
import { getExtension, formatBytes } from '../utils/fileHelpers';
import {
  extractAudioWithBrowserWasm,
  transcodeVideoInBrowserWasm,
} from '../services/videoPlayerEngine';
import { runVideoToolOnServer } from '../services/serverApi';

export interface BatchVideoModalProps {
  entries: LocalEntry[];
  onSaveConvertedFile: (
    sourceEntry: LocalEntry,
    outputFileName: string,
    blob: Blob,
    mimeType: string
  ) => Promise<void>;
  onClose: () => void;
}

type ItemStatus = 'pending' | 'running' | 'done' | 'error' | 'cancelled';

interface BatchItemState {
  entry: LocalEntry;
  status: ItemStatus;
  progress: number;
  detail: string;
  outputName?: string;
}

export function BatchVideoModal({
  entries,
  onSaveConvertedFile,
  onClose,
}: BatchVideoModalProps) {
  const [targetFormat, setTargetFormat] = useState<'mp4' | 'mp3'>('mp4');
  const [audioBitrate, setAudioBitrate] = useState<'128' | '192' | '320'>('192');
  const [enginePreference, setEnginePreference] = useState<'auto' | 'wasm'>('auto');
  const [running, setRunning] = useState(false);
  const [items, setItems] = useState<BatchItemState[]>(() =>
    entries.map((entry) => ({
      entry,
      status: 'pending',
      progress: 0,
      detail: 'Na fila',
    }))
  );

  const abortRef = useRef<AbortController | null>(null);

  const updateItem = (path: string, patch: Partial<BatchItemState>) => {
    setItems((prev) =>
      prev.map((it) => (it.entry.path === path ? { ...it, ...patch } : it))
    );
  };

  const handleStartBatch = async () => {
    if (running || items.length === 0) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setRunning(true);

    for (const item of items) {
      if (ac.signal.aborted) {
        updateItem(item.entry.path, {
          status: 'cancelled',
          detail: 'Cancelado',
        });
        continue;
      }
      if (item.status === 'done') continue;

      updateItem(item.entry.path, {
        status: 'running',
        progress: 5,
        detail: 'Lendo arquivo do HD local...',
      });

      try {
        const file = await readEntryFile(item.entry);

        const baseName = item.entry.name.replace(/\.[^.]+$/, '') || 'video';
        let outBlob: Blob;
        let outName: string;
        let outMime: string;

        if (targetFormat === 'mp3') {
          let doneByServer = false;
          if (enginePreference === 'auto' && file.size <= 350 * 1024 * 1024) {
            try {
              updateItem(item.entry.path, {
                progress: 25,
                detail: 'Extraindo MP3 via FFmpeg do servidor...',
              });
              const res = await runVideoToolOnServer({
                file,
                fileName: item.entry.name,
                mode: 'audio',
                startTime: 0,
                endTime: 0,
                bitrate: audioBitrate,
                signal: ac.signal,
              });
              outBlob = res.blob;
              outName = `${baseName}.mp3`;
              outMime = 'audio/mpeg';
              doneByServer = true;
            } catch (serverErr) {
              if (ac.signal.aborted) throw serverErr;
              // Fallback to browser FFmpeg.wasm
            }
          }

          if (!doneByServer) {
            const wasmAudio = await extractAudioWithBrowserWasm(file, {
              bitrate: audioBitrate,
              signal: ac.signal,
              onProgress: ({ progress, message }) => {
                updateItem(item.entry.path, { progress, detail: message });
              },
            });
            outBlob = wasmAudio.blob;
            outName = `${baseName}.mp3`;
            outMime = wasmAudio.mimeType;
          }
        } else {
          const ext = getExtension(item.entry.name);
          const wasmResult = await transcodeVideoInBrowserWasm(file, ext, {
            signal: ac.signal,
            strategy: 'auto',
            onProgress: (pct, msg) => {
              updateItem(item.entry.path, { progress: pct, detail: msg });
            },
          });
          URL.revokeObjectURL(wasmResult.blobUrl);
          outBlob = wasmResult.blob;
          outName = wasmResult.suggestedFileName;
          outMime = wasmResult.mimeType;
        }

        updateItem(item.entry.path, {
          progress: 96,
          detail: 'Gravando arquivo convertido na pasta...',
        });

        await onSaveConvertedFile(item.entry, outName!, outBlob!, outMime!);

        updateItem(item.entry.path, {
          status: 'done',
          progress: 100,
          outputName: outName!,
          detail: `Salvo como ${outName!}`,
        });
      } catch (err) {
        if (ac.signal.aborted) {
          updateItem(item.entry.path, {
            status: 'cancelled',
            detail: 'Cancelado pelo usuário',
          });
          break;
        }
        updateItem(item.entry.path, {
          status: 'error',
          detail:
            err instanceof Error
              ? err.message
              : 'Falha ao converter este vídeo.',
        });
      }
    }

    setRunning(false);
  };

  const completedCount = items.filter((i) => i.status === 'done').length;
  const totalPct =
    items.length > 0
      ? Math.round(items.reduce((acc, it) => acc + it.progress, 0) / items.length)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Conversor de Vídeos em Lote"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-violet-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <Film className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                Conversor de Vídeos em Lote ({items.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Converte .FLV, .AVI, .WMV, .MKV e outros para MP4 universal ou extrai MP3 direto na pasta
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              onClose();
            }}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Options */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white dark:bg-slate-900">
          <div className="space-y-1">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Formato de Saída
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={running}
                onClick={() => setTargetFormat('mp4')}
                className={`h-9 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                  targetFormat === 'mp4'
                    ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>MP4</span>
              </button>
              <button
                type="button"
                disabled={running}
                onClick={() => setTargetFormat('mp3')}
                className={`h-9 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                  targetFormat === 'mp3'
                    ? 'border-rose-600 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Music className="w-3.5 h-3.5" />
                <span>MP3</span>
              </button>
            </div>
          </div>

          {targetFormat === 'mp3' ? (
            <div className="space-y-1">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Bitrate Áudio
              </label>
              <select
                value={audioBitrate}
                disabled={running}
                onChange={(e) => setAudioBitrate(e.target.value as '128' | '192' | '320')}
                className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
              >
                <option value="128">128 kbps (Compacto)</option>
                <option value="192">192 kbps (Padrão)</option>
                <option value="320">320 kbps (Estúdio)</option>
              </select>
            </div>
          ) : (
            <div className="space-y-1">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Perfil de Vídeo
              </label>
              <div className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-600 dark:text-slate-300 flex items-center">
                H.264 + AAC (Universal)
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Motor
            </label>
            <select
              value={enginePreference}
              disabled={running}
              onChange={(e) => setEnginePreference(e.target.value as 'auto' | 'wasm')}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
            >
              <option value="auto">Automático (Servidor + WASM)</option>
              <option value="wasm">100% Navegador (FFmpeg.wasm)</option>
            </select>
          </div>
        </div>

        {/* Overall Progress */}
        {running && (
          <div className="px-6 py-2.5 bg-violet-50/70 dark:bg-violet-950/30 border-b border-violet-200/70 dark:border-violet-900/50">
            <div className="flex items-center justify-between text-xs font-medium text-violet-900 dark:text-violet-200 mb-1.5">
              <span className="inline-flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 animate-pulse" />
                Processando lote ({completedCount}/{items.length} concluídos)
              </span>
              <span className="font-mono">{totalPct}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-violet-200/80 dark:bg-violet-900 overflow-hidden">
              <div
                className="h-full bg-violet-600 transition-all duration-200"
                style={{ width: `${totalPct}%` }}
              />
            </div>
          </div>
        )}

        {/* Queue list */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {items.map((item) => (
            <div
              key={item.entry.path}
              className="px-6 py-3 flex items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  {item.status === 'running' ? (
                    <Loader2 className="w-4 h-4 animate-spin text-violet-600 shrink-0" />
                  ) : item.status === 'done' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : item.status === 'error' ? (
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                  ) : (
                    <Film className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {item.entry.name}
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono shrink-0">
                    {formatBytes(item.entry.size)}
                  </span>
                </div>
                <div className="pl-6 mt-1 flex items-center gap-2">
                  <span
                    className={`text-[11px] truncate ${
                      item.status === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : item.status === 'done'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {item.detail}
                  </span>
                </div>
              </div>
              <div className="w-16 text-right font-mono text-[11px] text-slate-500 shrink-0">
                {item.progress}%
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Os arquivos convertidos são gravados ao lado dos originais no HD local.
          </span>
          <div className="flex items-center gap-2">
            {running ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="h-9 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Cancelar lote</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  onClick={() => void handleStartBatch()}
                  disabled={completedCount === items.length}
                  className="h-9 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {completedCount === items.length
                      ? 'Lote concluído'
                      : `Converter ${items.length - completedCount} vídeo(s)`}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
