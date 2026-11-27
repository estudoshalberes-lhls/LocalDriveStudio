import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Download,
  Film,
  FolderOpen,
  Globe,
  Loader2,
  Music,
  Scissors,
  Server,
  Sparkles,
  Terminal,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  downloadYouTubeMediaOnServer,
  fetchYouTubeVideoInfo,
  getMediaApiBaseUrl,
  setMediaApiBaseUrl,
  YouTubeApiError,
  type YouTubeMetadataStrategy,
  type YouTubeVideoInfo,
} from '../services/serverApi';
import {
  decodeMediaAudioBuffer,
  encodeAudioBufferToMp3Blob,
} from '../services/audioTools';
import { formatBytes } from '../utils/fileHelpers';
import {
  preflightYouTubeOEmbedBeforeBackend,
  YouTubeConnectivityDiagnostic,
} from './YouTubeConnectivityDiagnostic';
import { YouTubeDiagnostic } from './YouTubeDiagnostic';

function toSafeErrorText(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    const msg = err.message?.trim();
    if (msg && msg !== '[object Object]') return msg;
  }
  if (typeof err === 'string') {
    const trimmed = err.trim();
    if (trimmed && trimmed !== '[object Object]') return trimmed;
  }
  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message.trim() && obj.message !== '[object Object]') {
      return obj.message.trim();
    }
    if (typeof obj.error === 'string' && obj.error.trim() && obj.error !== '[object Object]') {
      return obj.error.trim();
    }
  }
  return fallback;
}

interface YouTubeToMp3ModalProps {
  rootName: string | null;
  currentPath: string;
  availableFolders?: string[];
  canWriteDirectly: boolean;
  onSaveToFolder: (
    fileName: string,
    data: Blob,
    mimeType: string,
    targetDirPath: string
  ) => Promise<void>;
  onClose: () => void;
}

interface CompletedDownloadItem {
  id: string;
  fileName: string;
  targetPath: string;
  size: number;
  format: 'mp3' | 'mp4';
  source?: string;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${mins}:${String(s).padStart(2, '0')}`;
}

function parseTimeInput(raw: string): number {
  const clean = raw.trim();
  if (!clean) return 0;
  if (clean.includes(':')) {
    const parts = clean.split(':').map((p) => Number.parseFloat(p) || 0);
    if (parts.length === 3) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
    if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    }
  }
  return Math.max(0, Number.parseFloat(clean) || 0);
}

function hasValidYouTubeSessionCookie(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.includes('\t')) {
    return /\t(?:SAPISID|__Secure-3PAPISID|__Secure-1PAPISID)\t\S+/.test(trimmed);
  }
  return /(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID|__Secure-1PAPISID)=[^;\s]+/.test(trimmed);
}

export function YouTubeToMp3Modal({
  rootName,
  currentPath,
  availableFolders = [],
  canWriteDirectly,
  onSaveToFolder,
  onClose,
}: YouTubeToMp3ModalProps) {
  const [url, setUrl] = useState('');
  const [targetFolder, setTargetFolder] = useState(currentPath);
  const [format, setFormat] = useState<'mp3' | 'mp4'>('mp3');
  const [bitrate, setBitrate] = useState<'128' | '192' | '320'>('320');
  const [videoQuality, setVideoQuality] = useState<'360' | '720' | '1080'>('720');
  const [customFileName, setCustomFileName] = useState('');
  const [normalizeAudio, setNormalizeAudio] = useState(false);
  const [useTrim, setUseTrim] = useState(false);
  const [startInput, setStartInput] = useState('0:00');
  const [endInput, setEndInput] = useState('');
  const [showAdvancedAuth, setShowAdvancedAuth] = useState(false);
  const [ytCookie, setYtCookie] = useState<string>(() => {
    try {
      return window.localStorage.getItem('localdrive_yt_cookie') || '';
    } catch {
      return '';
    }
  });
  const [mediaApiBase, setMediaApiBaseState] = useState<string>(() =>
    getMediaApiBaseUrl()
  );

  const [metadataStrategy, setMetadataStrategy] =
    useState<YouTubeMetadataStrategy>('auto');
  const [videoInfo, setVideoInfo] = useState<YouTubeVideoInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgressText, setDownloadProgressText] = useState<string | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [completedItems, setCompletedItems] = useState<CompletedDownloadItem[]>(
    []
  );

  const hasCookieText = ytCookie.trim().length > 0;
  const isCookieSignedOut = hasCookieText && !hasValidYouTubeSessionCookie(ytCookie);
  const effectiveYtCookie =
    hasCookieText && !isCookieSignedOut ? ytCookie.trim() : undefined;

  const inspectAbortRef = useRef<AbortController | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const localConvertInputRef = useRef<HTMLInputElement | null>(null);

  const handleCookieChange = (nextVal: string) => {
    setYtCookie(nextVal);
    try {
      if (nextVal.trim()) {
        window.localStorage.setItem('localdrive_yt_cookie', nextVal.trim());
      } else {
        window.localStorage.removeItem('localdrive_yt_cookie');
      }
    } catch {
      // ignore storage error
    }
  };

  const handleMediaApiBaseChange = (nextVal: string) => {
    setMediaApiBaseState(nextVal);
    setMediaApiBaseUrl(nextVal);
  };

  const handleLocalFileToMp3 = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    downloadAbortRef.current?.abort();
    const ac = new AbortController();
    downloadAbortRef.current = ac;

    setDownloading(true);
    setErrorMsg(null);
    setDownloadProgressText(`Decodificando "${file.name}" no navegador...`);
    try {
      const startSec = useTrim ? parseTimeInput(startInput) : 0;
      const endSec = useTrim ? parseTimeInput(endInput) : 0;
      const audioBuffer = await decodeMediaAudioBuffer(file);
      const kbps = Number(bitrate) || 320;
      const mp3Blob = await encodeAudioBufferToMp3Blob(audioBuffer, {
        startSec: startSec > 0 ? startSec : undefined,
        endSec: endSec > startSec + 0.5 ? endSec : undefined,
        kbps,
        signal: ac.signal,
        onProgress: (pct) => {
          setDownloadProgressText(
            `Convertendo arquivo local para MP3 ${kbps} kbps (${pct}%)...`
          );
        },
      });
      const baseName =
        (customFileName.trim() || file.name.replace(/\.[^.]+$/, ''))
          .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() || 'Audio_Convertido';
      const finalFileName = `${baseName}.mp3`;
      await onSaveToFolder(finalFileName, mp3Blob, 'audio/mpeg', targetFolder);
      setCompletedItems((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: finalFileName,
          targetPath: targetFolder,
          size: mp3Blob.size,
          format: 'mp3',
        },
        ...prev,
      ]);
    } catch (err) {
      if (ac.signal.aborted) return;
      setErrorMsg(
        toSafeErrorText(
          err,
          'Não foi possível converter o arquivo local para MP3.'
        )
      );
    } finally {
      if (!ac.signal.aborted) {
        setDownloading(false);
        setDownloadProgressText(null);
      }
    }
  };

  const inspectUrl = useCallback(
    async (
      candidateUrl: string,
      currentCookie?: string,
      strategy: YouTubeMetadataStrategy = 'auto'
    ) => {
      const trimmed = candidateUrl.trim();
      if (!trimmed) {
        setVideoInfo(null);
        setErrorMsg(null);
        return;
      }
      const looksLikeYt =
        trimmed.includes('youtube.com/') ||
        trimmed.includes('youtu.be/') ||
        trimmed.includes('youtube-nocookie.com/') ||
        /^[a-zA-Z0-9_-]{11}$/.test(trimmed);
      if (!looksLikeYt) {
        return;
      }

      inspectAbortRef.current?.abort();
      const ac = new AbortController();
      inspectAbortRef.current = ac;

      setLoadingInfo(true);
      setErrorMsg(null);
      try {
        // When using default auto strategy, run lightweight client-side oEmbed pre-flight
        // before routing to backend. When user explicitly chooses Invidious or yt-dlp bypass,
        // route directly to the requested alternative backend strategy.
        if (strategy === 'auto') {
          const preflight = await preflightYouTubeOEmbedBeforeBackend(
            trimmed,
            ac.signal
          );
          if (ac.signal.aborted) return;

          if (!preflight.shouldRouteToBackend && preflight.blockingMessage) {
            setVideoInfo(null);
            setErrorMsg(preflight.blockingMessage);
            return;
          }
        }

        const info = await fetchYouTubeVideoInfo(
          trimmed,
          ac.signal,
          currentCookie,
          strategy
        );
        if (ac.signal.aborted) return;
        setVideoInfo(info);
        setCustomFileName(info.suggestedFileName);
        if (info.durationSeconds > 0) {
          setEndInput(formatDuration(info.durationSeconds));
        }
      } catch (err) {
        if (ac.signal.aborted) return;
        setVideoInfo(null);
        if (err instanceof YouTubeApiError) {
          setErrorMsg(
            toSafeErrorText(
              err,
              'Não foi possível ler os dados deste link do YouTube.'
            )
          );
          if (err.errorCode === 'BOT_CHECK' || err.errorCode === 'AGE_RESTRICTED') {
            setShowAdvancedAuth(true);
          }
        } else {
          setErrorMsg(
            toSafeErrorText(
              err,
              'Não foi possível ler os dados deste link do YouTube.'
            )
          );
        }
      } finally {
        if (!ac.signal.aborted) {
          setLoadingInfo(false);
        }
      }
    },
    []
  );

  const handleSelectAlternativeStrategy = useCallback(
    (nextStrategy: YouTubeMetadataStrategy) => {
      setMetadataStrategy(nextStrategy);
      if (url.trim()) {
        void inspectUrl(url, effectiveYtCookie, nextStrategy);
      }
    },
    [effectiveYtCookie, inspectUrl, url]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (url.trim()) {
        void inspectUrl(url, effectiveYtCookie, metadataStrategy);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [effectiveYtCookie, inspectUrl, url, metadataStrategy]);

  useEffect(() => {
    return () => {
      inspectAbortRef.current?.abort();
      downloadAbortRef.current?.abort();
    };
  }, []);

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setUrl(text.trim());
        void inspectUrl(text.trim(), effectiveYtCookie, metadataStrategy);
      }
    } catch {
      setErrorMsg(
        'Não foi possível ler a área de transferência automaticamente. Use Ctrl+V no campo abaixo.'
      );
    }
  };

  const handleDownloadAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      setErrorMsg('Cole um link válido do YouTube primeiro.');
      return;
    }

    downloadAbortRef.current?.abort();
    const ac = new AbortController();
    downloadAbortRef.current = ac;

    setDownloading(true);
    setDownloadProgressText(`Preparando download .${format.toUpperCase()}...`);
    setErrorMsg(null);

    try {
      // Only run oEmbed preflight if we don't already have verified video metadata
      if (!videoInfo) {
        const preflight = await preflightYouTubeOEmbedBeforeBackend(
          trimmedUrl,
          ac.signal
        );
        if (ac.signal.aborted) return;

        if (!preflight.shouldRouteToBackend && preflight.blockingMessage) {
          setErrorMsg(preflight.blockingMessage);
          return;
        }
      }

      const startSec = useTrim ? parseTimeInput(startInput) : 0;
      const endSec = useTrim ? parseTimeInput(endInput) : 0;

      const result = await downloadYouTubeMediaOnServer({
        url: trimmedUrl,
        format,
        bitrate,
        videoQuality,
        customFileName: customFileName.trim() || videoInfo?.suggestedFileName,
        startTime: startSec,
        endTime: endSec,
        normalizeAudio: format === 'mp3' ? normalizeAudio : false,
        cookie: effectiveYtCookie,
        signal: ac.signal,
        onProgress: (statusText) => setDownloadProgressText(statusText),
      });

      const cleanBase =
        (customFileName.trim() || result.fileName.replace(/\.[^.]+$/, ''))
          .replace(/\.[^.]+$/, '')
          .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() || 'YouTube_Audio';
      const finalFileName = `${cleanBase}.${format}`;

      setDownloadProgressText('Gravando arquivo na pasta selecionada...');
      await onSaveToFolder(
        finalFileName,
        result.blob,
        result.mimeType,
        targetFolder
      );

      setCompletedItems((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          fileName: finalFileName,
          targetPath: targetFolder,
          size: result.blob.size,
          format,
          source: result.source,
        },
        ...prev,
      ]);
      setUrl('');
      setVideoInfo(null);
      setCustomFileName('');
    } catch (err) {
      if (ac.signal.aborted) return;
      if (err instanceof YouTubeApiError) {
        setErrorMsg(
          toSafeErrorText(
            err,
            'Falha ao baixar e converter vídeo do YouTube.'
          )
        );
        if (
          err.errorCode === 'BOT_CHECK' ||
          err.errorCode === 'AGE_RESTRICTED' ||
          err.errorCode === 'BACKEND_ROUTE_404'
        ) {
          setShowAdvancedAuth(true);
        }
      } else {
        setErrorMsg(
          toSafeErrorText(
            err,
            'Falha ao baixar e converter vídeo do YouTube.'
          )
        );
      }
    } finally {
      if (!ac.signal.aborted) {
        setDownloading(false);
        setDownloadProgressText(null);
      }
    }
  };

  const folderDisplay = targetFolder
    ? `${rootName || 'Pasta Raiz'} / ${targetFolder}`
    : `${rootName || 'Pasta Raiz'} (Raiz)`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Baixar e Converter YouTube em MP3 na Pasta Atual"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-red-50/70 via-white to-rose-50/50 dark:from-red-950/30 dark:via-slate-900 dark:to-rose-950/20">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-red-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Music className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                YouTube → MP3 / MP4 Direto na Pasta
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Baixa, converte com FFmpeg e grava diretamente na pasta selecionada do seu HD
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form
          onSubmit={(e) => void handleDownloadAndSave(e)}
          className="flex-1 overflow-y-auto p-6 space-y-5"
        >
          {/* Active Destination Folder Badge & Selector */}
          <div className="p-3.5 rounded-xl border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                  Pasta de destino selecionada
                </div>
                <div className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {folderDisplay}
                </div>
              </div>
            </div>

            {availableFolders.length > 0 && (
              <select
                value={targetFolder}
                onChange={(e) => setTargetFolder(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 max-w-[220px]"
                title="Trocar pasta onde o arquivo MP3 será salvo"
              >
                <option value="">
                  {rootName || 'Raiz'} (Pasta raiz)
                </option>
                {availableFolders.map((dir) => (
                  <option key={dir} value={dir}>
                    /{dir}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* YouTube Link Input */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Link do Vídeo ou Música do YouTube
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... ou https://youtu.be/..."
                disabled={downloading}
                className="flex-1 h-10 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500"
                autoFocus
              />
              <button
                type="button"
                onClick={() => void handlePasteClipboard()}
                disabled={downloading}
                className="h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                title="Colar link da área de transferência"
              >
                <ClipboardPaste className="w-4 h-4 text-red-600 dark:text-red-400" />
                <span>Colar link</span>
              </button>
            </div>
            {/* Metadata Retrieval Source Selector (Primary ytdl-core + Invidious/Piped + yt-dlp secondary) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Método de extração de metadados:
              </span>
              <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900">
                {(
                  [
                    {
                      id: 'auto',
                      label: 'Auto (ytdl-core + Fallback)',
                      icon: Server,
                    },
                    {
                      id: 'invidious',
                      label: 'Invidious / Piped API',
                      icon: Globe,
                    },
                    {
                      id: 'yt-dlp',
                      label: 'yt-dlp (Secundário)',
                      icon: Terminal,
                    },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = metadataStrategy === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={downloading || loadingInfo}
                      onClick={() => handleSelectAlternativeStrategy(opt.id)}
                      className={`h-7 px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                        active
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Loading Metadata Indicator */}
          {loadingInfo && (
            <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-600 dark:text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin text-red-600" />
              <span>
                {metadataStrategy === 'invidious'
                  ? 'Consultando metadados via API pública Invidious / Piped...'
                  : metadataStrategy === 'yt-dlp'
                    ? 'Executando comando secundário yt-dlp para obter metadados...'
                    : 'Consultando informações do vídeo no YouTube (ytdl-core com fallback automático)...'}
              </span>
            </div>
          )}

          {/* Video Metadata Preview Card */}
          {videoInfo && !loadingInfo && (
            <div className="flex flex-col sm:flex-row gap-3.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
              <div className="relative w-full sm:w-40 aspect-video rounded-lg overflow-hidden bg-slate-900 shrink-0">
                <img
                  src={videoInfo.thumbnailUrl}
                  alt={videoInfo.title}
                  className="w-full h-full object-cover"
                />
                {videoInfo.durationSeconds > 0 && (
                  <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono font-semibold text-white">
                    {formatDuration(videoInfo.durationSeconds)}
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 line-clamp-2">
                    {videoInfo.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Canal: <span className="font-medium">{videoInfo.author}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Vídeo identificado e pronto para conversão local</span>
                  </div>
                  {(videoInfo.metadataProvider || videoInfo.metadataSource) && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-[10px] font-mono font-semibold text-slate-600 dark:text-slate-300">
                      Fonte: {videoInfo.metadataProvider || videoInfo.metadataSource}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Output Filename + Format & Quality Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2 space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Nome do arquivo a ser salvo na pasta (sem extensão)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customFileName}
                  onChange={(e) => setCustomFileName(e.target.value)}
                  placeholder="Nome automático pelo título do vídeo..."
                  disabled={downloading}
                  className="flex-1 h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <span className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-mono font-semibold text-slate-600 dark:text-slate-300">
                  .{format}
                </span>
              </div>
            </div>

            {/* Format selector: MP3 vs MP4 */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Formato de Conversão
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFormat('mp3')}
                  disabled={downloading}
                  className={`h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all ${
                    format === 'mp3'
                      ? 'border-red-600 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 ring-1 ring-red-500'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <Music className="w-3.5 h-3.5" />
                  <span>Áudio MP3</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFormat('mp4')}
                  disabled={downloading}
                  className={`h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all ${
                    format === 'mp4'
                      ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>Vídeo MP4</span>
                </button>
              </div>
            </div>

            {/* Bitrate selector (for MP3) */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {format === 'mp3' ? 'Qualidade do Áudio (Bitrate)' : 'Qualidade do Vídeo'}
              </label>
              {format === 'mp3' ? (
                <div className="grid grid-cols-3 gap-1.5">
                  {(['128', '192', '320'] as const).map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setBitrate(b)}
                      disabled={downloading}
                      className={`h-9 px-2 rounded-lg border text-xs font-semibold transition-all ${
                        bitrate === b
                          ? 'border-red-600 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {b} kbps
                    </button>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {(['360', '720', '1080'] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setVideoQuality(q)}
                      disabled={downloading}
                      className={`h-9 px-2 rounded-lg border text-xs font-semibold transition-all ${
                        videoQuality === q
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {q === '1080' ? '1080p Full HD' : q === '720' ? '720p HD' : '360p Leve'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Optional Trim & Audio Normalization */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useTrim}
                onChange={(e) => setUseTrim(e.target.checked)}
                disabled={downloading}
                className="rounded border-slate-300 text-red-600 focus:ring-red-500"
              />
              <Scissors className="w-3.5 h-3.5 text-slate-500" />
              <span>Recortar apenas um trecho específico (início / fim)</span>
            </label>

            {format === 'mp3' && (
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={normalizeAudio}
                  onChange={(e) => setNormalizeAudio(e.target.checked)}
                  disabled={downloading}
                  className="rounded border-slate-300 text-red-600 focus:ring-red-500"
                />
                <Volume2 className="w-3.5 h-3.5 text-slate-500" />
                <span>Normalizar volume de estúdio (Loudnorm)</span>
              </label>
            )}
          </div>

          {useTrim && (
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Início (ex.: 0:30)
                </label>
                <div className="relative">
                  <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={startInput}
                    onChange={(e) => setStartInput(e.target.value)}
                    placeholder="0:00"
                    className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Fim (ex.: 3:45)
                </label>
                <div className="relative">
                  <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={endInput}
                    onChange={(e) => setEndInput(e.target.value)}
                    placeholder="Fim do vídeo"
                    className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Optional YouTube Cookie Authentication, Server URL & Local File-to-MP3 Fallback */}
          <div className="pt-1 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowAdvancedAuth((prev) => !prev)}
                className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline underline-offset-2"
              >
                {showAdvancedAuth
                  ? 'Ocultar opções avançadas (Servidor / Cookies)'
                  : 'Opções avançadas Anti-Bot / Servidor / Cookies'}
              </button>

              <input
                ref={localConvertInputRef}
                type="file"
                accept="audio/*,video/*"
                onChange={(e) => void handleLocalFileToMp3(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={downloading}
                onClick={() => localConvertInputRef.current?.click()}
                className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors"
                title="Converter qualquer arquivo de vídeo ou áudio local para MP3 diretamente no navegador"
              >
                <Upload className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                <span>Converter vídeo/áudio local para MP3</span>
              </button>
            </div>

            {isCookieSignedOut && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/40 text-[11px] text-amber-800 dark:text-amber-200">
                <span>
                  Cookie salvo sem sessão ativa (falta <code className="font-mono">SAPISID</code> / <code className="font-mono">__Secure-3PAPISID</code>) — ignorado automaticamente para não causar erro.
                </span>
                <button
                  type="button"
                  onClick={() => handleCookieChange('')}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0"
                >
                  Limpar cookie
                </button>
              </div>
            )}

            {showAdvancedAuth && (
              <div className="mt-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    URL do servidor de download (opcional — deixe em branco para usar o servidor atual)
                  </label>
                  <input
                    type="url"
                    value={mediaApiBase}
                    onChange={(e) => handleMediaApiBaseChange(e.target.value)}
                    placeholder="Ex.: http://localhost:3000 (vazio = padrão /api)"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Cookie de sessão logada do YouTube (opcional — deve conter SAPISID / __Secure-3PAPISID)
                    </label>
                    {hasCookieText && (
                      <button
                        type="button"
                        onClick={() => handleCookieChange('')}
                        className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline"
                      >
                        Limpar
                      </button>
                    )}
                  </div>
                  <textarea
                    value={ytCookie}
                    onChange={(e) => handleCookieChange(e.target.value)}
                    rows={2}
                    placeholder="Opcional: cole aqui o cabeçalho Cookie de uma aba LOGADA no YouTube ou conteúdo Netscape cookies.txt..."
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Error Banner with 1-click Alternative Metadata Fallbacks */}
          {errorMsg && (
            <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {url.trim() && (
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <button
                    type="button"
                    disabled={loadingInfo || downloading}
                    onClick={() => handleSelectAlternativeStrategy('invidious')}
                    className="h-7 px-2.5 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 hover:bg-red-100/60 dark:hover:bg-red-950/60 text-[11px] font-semibold text-red-800 dark:text-red-200 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Globe className="w-3 h-3" />
                    <span>Tentar metadados via Invidious / Piped API</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingInfo || downloading}
                    onClick={() => handleSelectAlternativeStrategy('yt-dlp')}
                    className="h-7 px-2.5 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 hover:bg-red-100/60 dark:hover:bg-red-950/60 text-[11px] font-semibold text-red-800 dark:text-red-200 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Terminal className="w-3 h-3" />
                    <span>Tentar via comando secundário yt-dlp</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* YouTube Diagnostic Utility: Client-side Page Title (CORS Proxy / Lightweight Fetch) */}
          <YouTubeDiagnostic
            currentUrl={url}
            backendError={errorMsg}
            videoInfo={videoInfo}
            activeStrategy={metadataStrategy}
            onSelectAlternativeStrategy={handleSelectAlternativeStrategy}
          />

          {/* Client-side YouTube oEmbed Connectivity Diagnostic (CORS vs IP Ban vs 404) */}
          <YouTubeConnectivityDiagnostic
            currentUrl={url}
            cookie={effectiveYtCookie || ''}
          />

          {/* Completed Downloads in this session */}
          {completedItems.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                <span>Arquivos salvos na pasta nesta sessão ({completedItems.length})</span>
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40">
                {completedItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                        {item.fileName}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono shrink-0">
                      {formatBytes(item.size)} · /{item.targetPath || 'Raiz'}
                      {item.source ? ` · ${item.source}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer Submit */}
          <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
              {canWriteDirectly
                ? 'Gravação direta via File System Access API na pasta selecionada'
                : 'Modo navegador: o arquivo convertido será baixado imediatamente'}
            </span>
            <div className="flex items-center gap-2">
              {downloading ? (
                <button
                  type="button"
                  onClick={() => {
                    downloadAbortRef.current?.abort();
                    setDownloading(false);
                    setDownloadProgressText(null);
                  }}
                  className="h-10 px-4 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors"
                >
                  Cancelar download
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Fechar
                </button>
              )}
              <button
                type="submit"
                disabled={downloading || !url.trim()}
                className="h-10 px-5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-sm transition-all"
              >
                {downloading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {downloadProgressText ||
                        `Baixando e Convertendo em .${format.toUpperCase()}...`}
                    </span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>
                      Baixar .{format.toUpperCase()} na Pasta Selecionada
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
