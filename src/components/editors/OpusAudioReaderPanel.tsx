import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Download,
  FastForward,
  Info,
  Loader2,
  Rewind,
  Tag,
} from 'lucide-react';
import {
  decodeMediaAudioBuffer,
  encodeAudioBufferToMp3Blob,
  encodeAudioBufferToWavBlob,
} from '../../services/audioTools';
import { downloadBlobAsFile, readEntryFile } from '../../services/fileSystem';
import {
  extractAudioWaveformPeaks,
  parseOpusMetadata,
  type OpusAudioInfo,
  type OpusWaveformData,
} from '../../services/opusAudio';
import {
  decodeAudioToWavWithBrowserWasm,
  extractAudioWithBrowserWasm,
} from '../../services/videoPlayerEngine';
import type { LocalEntry } from '../../types/files';
import { formatMediaTime } from './mediaViewerHelpers';

interface OpusAudioReaderPanelProps {
  entry: LocalEntry;
  currentTime: number;
  duration: number;
  playbackRate: number;
  onSeek: (seconds: number) => void;
  onSetPlaybackRate: (rate: number) => void;
  onSaveCompanionFile?: (
    fileName: string,
    data: Blob | Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onError?: (msg: string) => void;
}

const OPUS_QUICK_SPEEDS = [1, 1.25, 1.5, 1.75, 2] as const;

export function OpusAudioReaderPanel({
  entry,
  currentTime,
  duration,
  playbackRate,
  onSeek,
  onSetPlaybackRate,
  onSaveCompanionFile,
  onError,
}: OpusAudioReaderPanelProps) {
  const [opusInfo, setOpusInfo] = useState<OpusAudioInfo | null>(null);
  const [waveform, setWaveform] = useState<OpusWaveformData | null>(null);
  const [loadingAnalysis, setLoadingAnalysis] = useState(true);
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const [showTagsDrawer, setShowTagsDrawer] = useState(false);
  const [convertingFormat, setConvertingFormat] = useState<'mp3' | 'wav' | null>(
    null
  );
  const [convertStatus, setConvertStatus] = useState<string | null>(null);
  const [convertSuccessMsg, setConvertSuccessMsg] = useState<string | null>(null);
  const waveContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingAnalysis(true);
    setOpusInfo(null);
    setWaveform(null);
    setConvertSuccessMsg(null);
    setConvertStatus(null);

    void readEntryFile(entry)
      .then(async (file) => {
        const [meta, wave] = await Promise.all([
          parseOpusMetadata(file),
          extractAudioWaveformPeaks(file, 72),
        ]);
        if (cancelled) return;
        setOpusInfo(meta);
        setWaveform(wave);
        setLoadingAnalysis(false);
      })
      .catch(() => {
        if (!cancelled) setLoadingAnalysis(false);
      });

    return () => {
      cancelled = true;
    };
  }, [entry]);

  const effectiveDuration = useMemo(() => {
    if (Number.isFinite(duration) && duration > 0) return duration;
    if (waveform && Number.isFinite(waveform.duration) && waveform.duration > 0) {
      return waveform.duration;
    }
    if (opusInfo?.durationSec && opusInfo.durationSec > 0) {
      return opusInfo.durationSec;
    }
    return 0;
  }, [duration, opusInfo?.durationSec, waveform]);

  const progressPct =
    effectiveDuration > 0
      ? Math.max(0, Math.min(100, (currentTime / effectiveDuration) * 100))
      : 0;

  const seekFromPointer = useCallback(
    (clientX: number) => {
      const el = waveContainerRef.current;
      if (!el || effectiveDuration <= 0) return;
      const rect = el.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onSeek(pct * effectiveDuration);
    },
    [effectiveDuration, onSeek]
  );

  const handleSkipBy = useCallback(
    (deltaSec: number) => {
      const target = Math.max(
        0,
        effectiveDuration > 0
          ? Math.min(effectiveDuration, currentTime + deltaSec)
          : currentTime + deltaSec
      );
      onSeek(target);
    },
    [currentTime, effectiveDuration, onSeek]
  );

  const handleConvertOpus = useCallback(
    async (format: 'mp3' | 'wav') => {
      if (convertingFormat) return;
      setConvertingFormat(format);
      setConvertSuccessMsg(null);
      setConvertStatus(
        format === 'mp3'
          ? 'Decodificando Opus para MP3...'
          : 'Decodificando Opus para WAV...'
      );
      try {
        const file = await readEntryFile(entry);
        const baseName = entry.name.replace(/\.[^.]+$/, '') || 'audio_opus';
        const targetName = `${baseName}.${format}`;
        const mimeType = format === 'mp3' ? 'audio/mpeg' : 'audio/wav';

        let outBlob: Blob;
        try {
          const audioBuffer = await decodeMediaAudioBuffer(file);
          if (format === 'mp3') {
            setConvertStatus('Codificando MP3 localmente...');
            outBlob = await encodeAudioBufferToMp3Blob(audioBuffer, {
              kbps: 192,
              onProgress: (pct) =>
                setConvertStatus(`Codificando MP3 (${pct}%)...`),
            });
          } else {
            outBlob = encodeAudioBufferToWavBlob(audioBuffer);
          }
        } catch {
          // Fallback to local FFmpeg.wasm if browser Web Audio API cannot decode this Opus stream
          if (format === 'mp3') {
            const res = await extractAudioWithBrowserWasm(file, {
              bitrate: '192',
              onProgress: ({ message }) => setConvertStatus(message),
            });
            outBlob = res.blob;
          } else {
            const res = await decodeAudioToWavWithBrowserWasm(file, {
              onProgress: ({ message }) => setConvertStatus(message),
            });
            outBlob = res.blob;
          }
        }

        if (onSaveCompanionFile) {
          await onSaveCompanionFile(targetName, outBlob, mimeType);
          setConvertSuccessMsg(`Salvo na pasta local como "${targetName}".`);
        } else {
          downloadBlobAsFile(outBlob, targetName, mimeType);
          setConvertSuccessMsg(`Download iniciado: "${targetName}".`);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível converter este áudio Opus.';
        onError?.(msg);
      } finally {
        setConvertingFormat(null);
        setConvertStatus(null);
      }
    },
    [convertingFormat, entry, onError, onSaveCompanionFile]
  );

  const tagEntries = useMemo(() => {
    if (!opusInfo?.tags) return [];
    return Object.entries(opusInfo.tags);
  }, [opusInfo?.tags]);

  const sampleRateKhz = useMemo(() => {
    const rate = opusInfo?.inputSampleRate || waveform?.sampleRate || 48000;
    return `${(rate / 1000).toFixed(rate % 1000 === 0 ? 0 : 1)} kHz`;
  }, [opusInfo?.inputSampleRate, waveform?.sampleRate]);

  return (
    <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5 space-y-3">
      {/* Header row with Opus badge + quick voice/podcast controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold tracking-wider uppercase shrink-0">
            <AudioLines className="w-3 h-3" />
            OPUS
          </span>
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
            Leitor de Áudio Opus
          </span>
          {opusInfo?.container && (
            <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-slate-400">
              ({opusInfo.container === 'webm-opus' ? 'WebM/Opus' : 'Ogg Opus'})
            </span>
          )}
        </div>

        {/* Quick -10s / +10s & Speed buttons (ideal for WhatsApp voice notes & podcasts) */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => handleSkipBy(-10)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            title="Voltar 10 segundos"
          >
            <Rewind className="w-3 h-3" />
            <span>-10s</span>
          </button>
          <button
            type="button"
            onClick={() => handleSkipBy(10)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            title="Avançar 10 segundos"
          >
            <span>+10s</span>
            <FastForward className="w-3 h-3" />
          </button>
          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" />
          {OPUS_QUICK_SPEEDS.map((spd) => (
            <button
              key={spd}
              type="button"
              onClick={() => onSetPlaybackRate(spd)}
              className={`px-1.5 py-1 rounded-md text-[11px] font-mono tabular-nums transition-colors ${
                Math.abs(playbackRate - spd) < 0.01
                  ? 'bg-emerald-600 text-white font-semibold'
                  : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
              title={`Reproduzir a ${spd}x`}
            >
              {spd}x
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Clickable Waveform Scrubber */}
      <div className="space-y-1">
        <div
          ref={waveContainerRef}
          role="slider"
          tabIndex={0}
          aria-label="Forma de onda do áudio Opus"
          aria-valuemin={0}
          aria-valuemax={Math.round(effectiveDuration)}
          aria-valuenow={Math.round(currentTime)}
          onClick={(e) => seekFromPointer(e.clientX)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const pct = Math.max(
              0,
              Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)
            );
            setHoverPct(pct);
          }}
          onMouseLeave={() => setHoverPct(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              handleSkipBy(5);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              handleSkipBy(-5);
            }
          }}
          className="relative h-16 w-full rounded-lg bg-white dark:bg-slate-900 border border-emerald-200/70 dark:border-slate-800 px-2.5 flex items-center gap-[2px] cursor-pointer select-none overflow-hidden"
        >
          {loadingAnalysis ? (
            <div className="w-full flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
              <span>Analisando forma de onda Opus...</span>
            </div>
          ) : waveform && waveform.peaks.length > 0 ? (
            waveform.peaks.map((amp, idx) => {
              const barPct = ((idx + 0.5) / waveform.peaks.length) * 100;
              const isPlayed = barPct <= progressPct;
              const isHovered = hoverPct !== null && barPct <= hoverPct;
              const heightPct = Math.max(12, Math.round(amp * 88));
              return (
                <div
                  key={idx}
                  className={`flex-1 rounded-full transition-colors duration-75 ${
                    isPlayed
                      ? 'bg-emerald-600 dark:bg-emerald-400'
                      : isHovered
                        ? 'bg-emerald-300 dark:bg-emerald-700'
                        : 'bg-slate-200 dark:bg-slate-700'
                  }`}
                  style={{ height: `${heightPct}%` }}
                />
              );
            })
          ) : (
            <div className="w-full text-center text-[11px] text-slate-400">
              Clique na barra de progresso acima para navegar neste áudio Opus.
            </div>
          )}

          {/* Hover timestamp pill */}
          {hoverPct !== null && effectiveDuration > 0 && (
            <div
              className="pointer-events-none absolute top-1 px-1.5 py-0.5 rounded bg-slate-900/90 text-white text-[10px] font-mono tabular-nums -translate-x-1/2"
              style={{
                left: `${Math.max(8, Math.min(92, hoverPct))}%`,
              }}
            >
              {formatMediaTime((hoverPct / 100) * effectiveDuration)}
            </div>
          )}
        </div>
      </div>

      {/* Opus Stream Metadata Strip + Export Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300 tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Info className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
            <span>{opusInfo?.channelLabel || (waveform?.channels === 1 ? 'Mono' : 'Estéreo')}</span>
          </span>
          <span>{sampleRateKhz}</span>
          {opusInfo?.bitrateKbps && <span>~{opusInfo.bitrateKbps} kbps</span>}
          {effectiveDuration > 0 && (
            <span>{formatMediaTime(effectiveDuration)}</span>
          )}
          {opusInfo?.vendor && (
            <span
              className="max-w-[170px] truncate text-slate-400 dark:text-slate-500"
              title={`Codificador: ${opusInfo.vendor}`}
            >
              {opusInfo.vendor}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {tagEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowTagsDrawer((s) => !s)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                showTagsDrawer
                  ? 'border-emerald-500 bg-emerald-100/70 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Tag className="w-3 h-3" />
              <span>Tags ({tagEntries.length})</span>
            </button>
          )}
          <button
            type="button"
            disabled={convertingFormat !== null}
            onClick={() => void handleConvertOpus('mp3')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
            title="Converter este arquivo Opus para MP3 localmente"
          >
            {convertingFormat === 'mp3' ? (
              <Loader2 className="w-3 h-3 animate-spin text-emerald-600" />
            ) : (
              <Download className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
            )}
            <span>Converter p/ MP3</span>
          </button>
          <button
            type="button"
            disabled={convertingFormat !== null}
            onClick={() => void handleConvertOpus('wav')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
            title="Converter este arquivo Opus para WAV sem perdas localmente"
          >
            {convertingFormat === 'wav' ? (
              <Loader2 className="w-3 h-3 animate-spin text-emerald-600" />
            ) : (
              <Download className="w-3 h-3 text-blue-600 dark:text-blue-400" />
            )}
            <span>WAV</span>
          </button>
        </div>
      </div>

      {convertStatus && (
        <div className="text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
          <Loader2 className="w-3 h-3 animate-spin" />
          <span>{convertStatus}</span>
        </div>
      )}

      {convertSuccessMsg && !convertStatus && (
        <div className="text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-100/70 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg px-2.5 py-1.5">
          {convertSuccessMsg}
        </div>
      )}

      {/* Vorbis Comments / OpusTags Drawer */}
      {showTagsDrawer && tagEntries.length > 0 && (
        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Metadados OpusTags (Vorbis Comments)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
            {tagEntries.map(([k, v]) => (
              <div
                key={k}
                className="flex items-baseline gap-2 bg-slate-50 dark:bg-slate-800/60 rounded px-2 py-1 min-w-0"
              >
                <span className="text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                  {k}:
                </span>
                <span className="text-slate-700 dark:text-slate-200 truncate" title={v}>
                  {v}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
