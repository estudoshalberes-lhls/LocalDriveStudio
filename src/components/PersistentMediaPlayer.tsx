import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Disc3,
  ListMusic,
  ListVideo,
  Maximize2,
  Minimize2,
  MonitorUp,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { readEntryFile } from '../services/fileSystem';
import type { LocalEntry } from '../types/files';

export type MusicSurfaceMode = 'dock' | 'pip' | 'closed';

export interface PersistentMusicState {
  activeTrack: LocalEntry | null;
  queue: LocalEntry[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  loopTrack: boolean;
  autoPlayNext: boolean;
  shuffle: boolean;
  surfaceMode: MusicSurfaceMode;
  loading: boolean;
  error: string | null;
  systemPipActive: boolean;
}

export interface PersistentMusicControls {
  playTrack: (
    entry: LocalEntry,
    queue?: LocalEntry[],
    opts?: { surfaceMode?: MusicSurfaceMode; autoPlay?: boolean }
  ) => void;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  playPrev: () => void;
  playNext: () => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setPlaybackRate: (rate: number) => void;
  toggleLoopTrack: () => void;
  toggleAutoPlayNext: () => void;
  toggleShuffle: () => void;
  setSurfaceMode: (mode: MusicSurfaceMode) => void;
  openInEditor: () => void;
  closePlayer: () => void;
  toggleSystemPip: () => Promise<void>;
}

export interface VideoPipState {
  entry: LocalEntry;
  queue: LocalEntry[];
  initialTime: number;
  autoPlay: boolean;
  volume: number;
  muted: boolean;
  playbackRate: number;
  loopMedia: boolean;
}

export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getNextQueueIndex(
  queue: LocalEntry[],
  currentPath: string,
  direction: -1 | 1,
  shuffle: boolean
): number {
  if (queue.length <= 1) return queue.length === 1 ? 0 : -1;
  const currentIdx = queue.findIndex((item) => item.path === currentPath);
  if (shuffle && queue.length > 2) {
    let candidate = Math.floor(Math.random() * queue.length);
    if (candidate === currentIdx) {
      candidate = (currentIdx + 1) % queue.length;
    }
    return candidate;
  }
  if (currentIdx < 0) return 0;
  return (currentIdx + direction + queue.length) % queue.length;
}

interface UsePersistentMusicPlayerArgs {
  onOpenTrackInEditor: (entry: LocalEntry) => void;
  onNotify: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
  }) => void;
}

export function usePersistentMusicPlayer({
  onOpenTrackInEditor,
  onNotify,
}: UsePersistentMusicPlayerArgs): {
  musicState: PersistentMusicState;
  musicControls: PersistentMusicControls;
  audioElement: ReactNode;
} {
  const audioRef = useRef<HTMLAudioElement>(null);
  const osPipVideoRef = useRef<HTMLVideoElement | null>(null);
  const osPipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const osPipStreamRef = useRef<MediaStream | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const shouldAutoPlayRef = useRef<boolean>(false);

  const [activeTrack, setActiveTrack] = useState<LocalEntry | null>(null);
  const [queue, setQueue] = useState<LocalEntry[]>([]);
  const [audioSrc, setAudioSrc] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [loopTrack, setLoopTrack] = useState(false);
  const [autoPlayNext, setAutoPlayNext] = useState<boolean>(() => {
    try {
      return localStorage.getItem('localdrive_autoplay_music') !== 'false';
    } catch {
      return true;
    }
  });
  const [shuffle, setShuffle] = useState(false);
  const [surfaceMode, setSurfaceMode] = useState<MusicSurfaceMode>('closed');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [systemPipActive, setSystemPipActive] = useState(false);

  // Refs for callbacks inside native DOM / MediaSession listeners
  const stateSnapshotRef = useRef({
    activeTrack,
    queue,
    isPlaying,
    currentTime,
    duration,
    loopTrack,
    autoPlayNext,
    shuffle,
  });
  stateSnapshotRef.current = {
    activeTrack,
    queue,
    isPlaying,
    currentTime,
    duration,
    loopTrack,
    autoPlayNext,
    shuffle,
  };

  // Load real local File blob URL when activeTrack changes
  useEffect(() => {
    if (!activeTrack) {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
      setAudioSrc(null);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setCurrentTime(0);
    setDuration(0);

    void readEntryFile(activeTrack)
      .then((file) => {
        if (cancelled) return;
        const url = URL.createObjectURL(file);
        if (activeUrlRef.current) {
          URL.revokeObjectURL(activeUrlRef.current);
        }
        activeUrlRef.current = url;
        setAudioSrc(url);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível ler o arquivo de áudio.';
        setError(msg);
        setLoading(false);
        setIsPlaying(false);
        onNotify({
          type: 'error',
          title: 'Erro ao reproduzir música',
          description: msg,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [activeTrack, onNotify]);

  // Cleanup blob URL & OS PiP stream on full unmount
  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
      if (osPipStreamRef.current) {
        osPipStreamRef.current.getTracks().forEach((t) => t.stop());
        osPipStreamRef.current = null;
      }
    };
  }, []);

  // Sync volume, mute, rate, and loop on root <audio>
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
    audio.playbackRate = playbackRate;
    audio.loop = loopTrack;
  }, [loopTrack, muted, playbackRate, volume, audioSrc]);

  const playTrack = useCallback(
    (
      entry: LocalEntry,
      nextQueue?: LocalEntry[],
      opts?: { surfaceMode?: MusicSurfaceMode; autoPlay?: boolean }
    ) => {
      const autoPlay = opts?.autoPlay ?? true;
      if (nextQueue && nextQueue.length > 0) {
        const hasEntry = nextQueue.some((item) => item.path === entry.path);
        setQueue(hasEntry ? nextQueue : [entry, ...nextQueue]);
      } else {
        setQueue((prev) => {
          if (prev.some((item) => item.path === entry.path)) return prev;
          return [entry, ...prev];
        });
      }

      if (opts?.surfaceMode) {
        setSurfaceMode(opts.surfaceMode);
      } else {
        setSurfaceMode((prev) => (prev === 'closed' ? 'dock' : prev));
      }

      if (stateSnapshotRef.current.activeTrack?.path === entry.path) {
        const audio = audioRef.current;
        if (audio && autoPlay && audio.paused) {
          void audio.play().catch(() => {});
        }
        return;
      }

      shouldAutoPlayRef.current = autoPlay;
      setActiveTrack(entry);
    },
    []
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !stateSnapshotRef.current.activeTrack) return;
    if (audio.paused) {
      shouldAutoPlayRef.current = true;
      void audio.play().catch(() => {});
    } else {
      shouldAutoPlayRef.current = false;
      audio.pause();
    }
  }, []);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(seconds)) return;
    const maxDur = Number.isFinite(audio.duration) ? audio.duration : seconds;
    const clamped = Math.max(0, Math.min(maxDur, seconds));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const stepQueue = useCallback(
    (direction: -1 | 1, autoPlay = true) => {
      const snap = stateSnapshotRef.current;
      if (!snap.activeTrack || snap.queue.length === 0) return;
      if (snap.queue.length === 1) {
        const audio = audioRef.current;
        if (audio) {
          audio.currentTime = 0;
          setCurrentTime(0);
          if (autoPlay) void audio.play().catch(() => {});
        }
        return;
      }
      const nextIdx = getNextQueueIndex(
        snap.queue,
        snap.activeTrack.path,
        direction,
        snap.shuffle
      );
      const target = snap.queue[nextIdx];
      if (!target) return;
      shouldAutoPlayRef.current = autoPlay;
      setActiveTrack(target);
    },
    []
  );

  const playPrev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    stepQueue(-1, true);
  }, [stepQueue]);

  const playNext = useCallback(() => {
    stepQueue(1, true);
  }, [stepQueue]);

  const setVolume = useCallback((nextVolume: number) => {
    const clamped = Math.max(0, Math.min(1, nextVolume));
    setVolumeState(clamped);
    setMuted(clamped === 0);
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((m) => !m);
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    setPlaybackRateState(rate);
  }, []);

  const toggleLoopTrack = useCallback(() => {
    setLoopTrack((l) => !l);
  }, []);

  const toggleAutoPlayNext = useCallback(() => {
    setAutoPlayNext((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('localdrive_autoplay_music', String(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffle((s) => !s);
  }, []);

  const closePlayer = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    if (document.pictureInPictureElement && document.pictureInPictureElement === osPipVideoRef.current) {
      void document.exitPictureInPicture().catch(() => {});
    }
    shouldAutoPlayRef.current = false;
    setActiveTrack(null);
    setQueue([]);
    setSurfaceMode('closed');
  }, []);

  const openInEditor = useCallback(() => {
    if (stateSnapshotRef.current.activeTrack) {
      onOpenTrackInEditor(stateSnapshotRef.current.activeTrack);
    }
  }, [onOpenTrackInEditor]);

  // Draw Music OS PiP Canvas frame when System PiP is active
  const drawMusicCanvasFrame = useCallback(() => {
    const canvas = osPipCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const snap = stateSnapshotRef.current;
    const w = canvas.width;
    const h = canvas.height;

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e293b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle accent bar
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(0, 0, w, 4);

    // Disc badge
    ctx.fillStyle = '#1d4ed8';
    ctx.beginPath();
    ctx.arc(54, 82, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(snap.isPlaying ? '♪' : '❚❚', 54, 83);

    // Track title & path
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    const rawTitle = snap.activeTrack?.name ?? 'Reprodutor de Música';
    const title = rawTitle.length > 32 ? `${rawTitle.slice(0, 31)}…` : rawTitle;
    ctx.fillText(title, 98, 74);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '400 13px system-ui, -apple-system, sans-serif';
    const idx = snap.activeTrack
      ? snap.queue.findIndex((q) => q.path === snap.activeTrack?.path) + 1
      : 0;
    const sub =
      snap.queue.length > 0 && idx > 0
        ? `Faixa ${idx} de ${snap.queue.length} · ${snap.isPlaying ? 'Reproduzindo' : 'Pausado'}`
        : snap.isPlaying
          ? 'Reproduzindo áudio local'
          : 'Pausado';
    ctx.fillText(sub, 98, 98);

    // Progress bar
    const padX = 28;
    const barW = w - padX * 2;
    const barY = 148;
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(padX, barY, barW, 6);

    const pct =
      snap.duration > 0 ? Math.max(0, Math.min(1, snap.currentTime / snap.duration)) : 0;
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(padX, barY, barW * pct, 6);

    // Timecodes
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 13px monospace';
    ctx.fillText(formatPlayerTime(snap.currentTime), padX, 180);
    ctx.textAlign = 'right';
    ctx.fillText(formatPlayerTime(snap.duration), w - padX, 180);
  }, []);

  useEffect(() => {
    if (!systemPipActive) return;
    drawMusicCanvasFrame();
    const timer = window.setInterval(drawMusicCanvasFrame, 250);
    return () => window.clearInterval(timer);
  }, [drawMusicCanvasFrame, systemPipActive]);

  const toggleSystemPip = useCallback(async () => {
    try {
      if (
        document.pictureInPictureElement &&
        document.pictureInPictureElement === osPipVideoRef.current
      ) {
        await document.exitPictureInPicture();
        setSystemPipActive(false);
        return;
      }

      if (!('pictureInPictureEnabled' in document) || !document.pictureInPictureEnabled) {
        onNotify({
          type: 'info',
          title: 'PiP nativo do sistema indisponível',
          description: 'Use a janela flutuante Picture-in-Picture integrada do aplicativo.',
        });
        return;
      }

      if (!osPipCanvasRef.current) {
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = 210;
        osPipCanvasRef.current = canvas;
      }
      drawMusicCanvasFrame();

      let video = osPipVideoRef.current;
      if (!video) {
        video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.width = 480;
        video.height = 210;
        video.style.position = 'fixed';
        video.style.left = '-9999px';
        video.style.top = '-9999px';
        video.style.width = '1px';
        video.style.height = '1px';
        video.addEventListener('leavepictureinpicture', () => {
          setSystemPipActive(false);
          if (osPipStreamRef.current) {
            osPipStreamRef.current.getTracks().forEach((t) => t.stop());
            osPipStreamRef.current = null;
          }
        });
        document.body.appendChild(video);
        osPipVideoRef.current = video;
      }

      if (!osPipStreamRef.current && 'captureStream' in osPipCanvasRef.current) {
        const stream = osPipCanvasRef.current.captureStream(10);
        osPipStreamRef.current = stream;
        video.srcObject = stream;
      }

      await video.play();
      await video.requestPictureInPicture();
      setSystemPipActive(true);
    } catch {
      setSystemPipActive(false);
      onNotify({
        type: 'info',
        title: 'PiP do sistema bloqueado pelo navegador',
        description:
          'A janela flutuante Picture-in-Picture interna já está ativa na tela.',
      });
    }
  }, [drawMusicCanvasFrame, onNotify]);

  // Cleanup offscreen OS PiP video element on unmount
  useEffect(() => {
    return () => {
      if (osPipVideoRef.current) {
        osPipVideoRef.current.remove();
        osPipVideoRef.current = null;
      }
    };
  }, []);

  // Browser MediaSession integration (OS lock-screen / hardware media keys / browser audio tab controls)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!activeTrack) {
      ms.metadata = null;
      ms.playbackState = 'none';
      return;
    }

    try {
      ms.metadata = new MediaMetadata({
        title: activeTrack.name.replace(/\.[^.]+$/, ''),
        artist: activeTrack.parentPath || 'Disco Local',
        album: 'Reprodutor Local',
      });
      ms.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore MediaMetadata restriction
    }

    const safeSet = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported MediaSession action
      }
    };

    safeSet('play', () => togglePlay());
    safeSet('pause', () => togglePlay());
    safeSet('previoustrack', () => playPrev());
    safeSet('nexttrack', () => playNext());
    safeSet('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        seekTo(details.seekTime);
      }
    });
    safeSet('seekbackward', (details) => {
      const offset = details.seekOffset ?? 10;
      seekTo(Math.max(0, stateSnapshotRef.current.currentTime - offset));
    });
    safeSet('seekforward', (details) => {
      const offset = details.seekOffset ?? 10;
      seekTo(stateSnapshotRef.current.currentTime + offset);
    });

    return () => {
      safeSet('play', null);
      safeSet('pause', null);
      safeSet('previoustrack', null);
      safeSet('nexttrack', null);
      safeSet('seekto', null);
      safeSet('seekbackward', null);
      safeSet('seekforward', null);
    };
  }, [activeTrack, isPlaying, playNext, playPrev, seekTo, togglePlay]);

  const musicState: PersistentMusicState = useMemo(
    () => ({
      activeTrack,
      queue,
      isPlaying,
      currentTime,
      duration,
      volume,
      muted,
      playbackRate,
      loopTrack,
      autoPlayNext,
      shuffle,
      surfaceMode,
      loading,
      error,
      systemPipActive,
    }),
    [
      activeTrack,
      autoPlayNext,
      currentTime,
      duration,
      error,
      isPlaying,
      loading,
      loopTrack,
      muted,
      playbackRate,
      queue,
      shuffle,
      surfaceMode,
      systemPipActive,
      volume,
    ]
  );

  const musicControls: PersistentMusicControls = useMemo(
    () => ({
      playTrack,
      togglePlay,
      seekTo,
      playPrev,
      playNext,
      setVolume,
      toggleMute,
      setPlaybackRate,
      toggleLoopTrack,
      toggleAutoPlayNext,
      toggleShuffle,
      setSurfaceMode,
      openInEditor,
      closePlayer,
      toggleSystemPip,
    }),
    [
      closePlayer,
      openInEditor,
      playNext,
      playPrev,
      playTrack,
      seekTo,
      setPlaybackRate,
      setVolume,
      toggleAutoPlayNext,
      toggleLoopTrack,
      toggleMute,
      togglePlay,
      toggleShuffle,
      toggleSystemPip,
    ]
  );

  const audioElement = (
    <audio
      ref={audioRef}
      src={audioSrc ?? undefined}
      preload="metadata"
      onLoadedMetadata={(e) => {
        const audio = e.currentTarget;
        setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
        audio.volume = volume;
        audio.muted = muted;
        audio.playbackRate = playbackRate;
        audio.loop = loopTrack;
        if (shouldAutoPlayRef.current) {
          void audio.play().catch(() => {});
        }
      }}
      onTimeUpdate={(e) => {
        setCurrentTime(e.currentTarget.currentTime);
      }}
      onPlay={() => setIsPlaying(true)}
      onPause={() => setIsPlaying(false)}
      onEnded={() => {
        setIsPlaying(false);
        const snap = stateSnapshotRef.current;
        if (!snap.loopTrack && snap.autoPlayNext && snap.queue.length > 1) {
          stepQueue(1, true);
        }
      }}
      className="hidden"
    />
  );

  return { musicState, musicControls, audioElement };
}

interface MusicDockProps {
  musicState: PersistentMusicState;
  musicControls: PersistentMusicControls;
}

export function MusicDock({ musicState, musicControls }: MusicDockProps) {
  const track = musicState.activeTrack;
  if (!track || musicState.surfaceMode !== 'dock') return null;

  const currentIdx = musicState.queue.findIndex((q) => q.path === track.path);
  const progressPct =
    musicState.duration > 0
      ? Math.max(0, Math.min(100, (musicState.currentTime / musicState.duration) * 100))
      : 0;

  return (
    <section
      aria-label="Reprodutor de música em segundo plano"
      className="shrink-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-4 py-2.5"
    >
      <div className="max-w-full flex flex-col sm:flex-row items-center gap-3">
        {/* Track Identity */}
        <div className="flex items-center gap-3 min-w-0 w-full sm:w-64 lg:w-72 shrink-0">
          <div className="w-10 h-10 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 border border-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Disc3
              className={`w-5 h-5 ${musicState.isPlaying ? 'animate-spin' : ''}`}
              style={musicState.isPlaying ? { animationDuration: '5s' } : undefined}
            />
          </div>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={musicControls.openInEditor}
              className="block w-full text-left text-xs font-semibold text-slate-900 dark:text-slate-100 truncate hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
              title="Abrir reprodutor completo"
            >
              {track.name}
            </button>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              <span className="truncate">{track.parentPath || 'Pasta raiz'}</span>
              {musicState.queue.length > 1 && currentIdx >= 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">
                    {currentIdx + 1}/{musicState.queue.length}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Center Transport + Interactive Scrubber */}
        <div className="flex-1 w-full min-w-0 flex flex-col gap-1">
          <div className="flex items-center justify-center gap-1.5">
            <button
              type="button"
              onClick={musicControls.toggleShuffle}
              className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                musicState.shuffle
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Ordem aleatória"
              aria-label="Ordem aleatória"
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={musicControls.playPrev}
              className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              title="Música anterior"
              aria-label="Música anterior"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={musicControls.togglePlay}
              className="w-8 h-8 rounded-full bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shadow-xs transition-colors shrink-0"
              title={musicState.isPlaying ? 'Pausar música' : 'Reproduzir música'}
              aria-label={musicState.isPlaying ? 'Pausar música' : 'Reproduzir música'}
            >
              {musicState.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={musicControls.playNext}
              className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              title="Próxima música"
              aria-label="Próxima música"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={musicControls.toggleLoopTrack}
              className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                musicState.loopTrack
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Repetir faixa atual"
              aria-label="Repetir faixa atual"
            >
              <Repeat className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={musicControls.toggleAutoPlayNext}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                musicState.autoPlayNext
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
              }`}
              title="Continuar tocando próximas faixas automaticamente"
            >
              <ListMusic className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Auto</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span className="w-10 text-right shrink-0">
              {formatPlayerTime(musicState.currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(0.1, musicState.duration)}
              step={0.25}
              value={Math.min(musicState.currentTime, musicState.duration || 0)}
              onChange={(e) => musicControls.seekTo(Number(e.target.value))}
              aria-label="Progresso da música"
              style={{
                background: `linear-gradient(to right, rgb(37 99 235) ${progressPct}%, rgba(148,163,184,0.3) ${progressPct}%)`,
              }}
              className="flex-1 h-1.5 rounded-full appearance-none cursor-pointer accent-blue-600"
            />
            <span className="w-10 shrink-0">
              {formatPlayerTime(musicState.duration)}
            </span>
          </div>
        </div>

        {/* Right Volume + Surface Mode Controls */}
        <div className="flex items-center justify-end gap-1.5 shrink-0 w-full sm:w-auto">
          <div className="hidden md:flex items-center gap-1.5 mr-1">
            <button
              type="button"
              onClick={musicControls.toggleMute}
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title={musicState.muted ? 'Ativar som' : 'Silenciar'}
              aria-label={musicState.muted ? 'Ativar som' : 'Silenciar'}
            >
              {musicState.muted || musicState.volume === 0 ? (
                <VolumeX className="w-4 h-4 text-red-500" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={musicState.muted ? 0 : musicState.volume}
              onChange={(e) => musicControls.setVolume(Number(e.target.value))}
              aria-label="Volume da música"
              className="w-16 accent-blue-600 cursor-pointer"
            />
          </div>

          <button
            type="button"
            onClick={() => musicControls.setSurfaceMode('pip')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            title="Abrir modo Picture-in-Picture de música"
          >
            <PictureInPicture2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="hidden lg:inline">PiP</span>
          </button>

          <button
            type="button"
            onClick={musicControls.openInEditor}
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            title="Expandir player de música"
            aria-label="Expandir player de música"
          >
            <Maximize2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={musicControls.closePlayer}
            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
            title="Encerrar reprodutor de música"
            aria-label="Encerrar reprodutor de música"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </section>
  );
}

interface FloatingMediaPipProps {
  musicState: PersistentMusicState;
  musicControls: PersistentMusicControls;
  videoPip: VideoPipState | null;
  autoPlayNextVideo: boolean;
  onToggleAutoPlayNextVideo: () => void;
  onChangeVideoPipEntry: (entry: LocalEntry, opts?: { autoPlay?: boolean }) => void;
  onExpandVideoPip: (payload: {
    entry: LocalEntry;
    currentTime: number;
    isPlaying: boolean;
  }) => void;
  onCloseVideoPip: () => void;
  onNotify: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
  }) => void;
}

function useDraggablePipPosition(
  width: number,
  heightEstimate: number,
  defaultOffsetLeftFromRight: number
) {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 24 };
    return {
      x: Math.max(16, window.innerWidth - width - defaultOffsetLeftFromRight),
      y: Math.max(16, window.innerHeight - heightEstimate - 24),
    };
  });

  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const maxX = Math.max(16, window.innerWidth - width - 12);
      const maxY = Math.max(16, window.innerHeight - 80);
      const nx = Math.max(12, Math.min(maxX, drag.origX + (e.clientX - drag.startX)));
      const ny = Math.max(12, Math.min(maxY, drag.origY + (e.clientY - drag.startY)));
      setPos({ x: nx, y: ny });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [width]);

  const startDrag = useCallback(
    (e: React.PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: pos.x,
        origY: pos.y,
      };
    },
    [pos.x, pos.y]
  );

  return { pos, startDrag };
}

export function FloatingMediaPip({
  musicState,
  musicControls,
  videoPip,
  autoPlayNextVideo,
  onToggleAutoPlayNextVideo,
  onChangeVideoPipEntry,
  onExpandVideoPip,
  onCloseVideoPip,
  onNotify,
}: FloatingMediaPipProps) {
  const showMusicPip = Boolean(musicState.activeTrack && musicState.surfaceMode === 'pip');
  const showVideoPip = Boolean(videoPip);

  const musicDrag = useDraggablePipPosition(344, 210, showVideoPip ? 420 : 20);
  const videoDrag = useDraggablePipPosition(384, 300, 20);

  // Floating Video PiP player state
  const pipVideoRef = useRef<HTMLVideoElement>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoCurrent, setVideoCurrent] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoVolume, setVideoVolume] = useState(1);
  const [videoLoading, setVideoLoading] = useState(false);
  const initialSeekAppliedRef = useRef(false);

  useEffect(() => {
    if (!videoPip) {
      setVideoSrc(null);
      setVideoPlaying(false);
      setVideoCurrent(0);
      setVideoDuration(0);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    initialSeekAppliedRef.current = false;
    setVideoLoading(true);
    setVideoMuted(videoPip.muted);
    setVideoVolume(videoPip.volume);
    setVideoCurrent(videoPip.initialTime);

    void readEntryFile(videoPip.entry)
      .then((file) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(file);
        setVideoSrc(objectUrl);
        setVideoLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setVideoLoading(false);
        onNotify({
          type: 'error',
          title: 'Falha ao carregar vídeo em PiP',
          description: err instanceof Error ? err.message : 'Erro de leitura.',
        });
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [onNotify, videoPip]);

  useEffect(() => {
    const v = pipVideoRef.current;
    if (!v || !videoPip) return;
    v.volume = videoVolume;
    v.muted = videoMuted;
    v.playbackRate = videoPip.playbackRate;
    v.loop = videoPip.loopMedia;
  }, [videoMuted, videoPip, videoVolume]);

  const videoIdx = useMemo(() => {
    if (!videoPip) return -1;
    return videoPip.queue.findIndex((q) => q.path === videoPip.entry.path);
  }, [videoPip]);

  const handlePipVideoStep = useCallback(
    (direction: -1 | 1, autoPlay = true) => {
      if (!videoPip || videoPip.queue.length <= 1) return;
      const idx = videoPip.queue.findIndex((q) => q.path === videoPip.entry.path);
      const nextIdx =
        idx < 0
          ? 0
          : (idx + direction + videoPip.queue.length) % videoPip.queue.length;
      const target = videoPip.queue[nextIdx];
      if (target) {
        onChangeVideoPipEntry(target, { autoPlay });
      }
    },
    [onChangeVideoPipEntry, videoPip]
  );

  const handleVideoNativeOsPip = useCallback(async () => {
    const v = pipVideoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement === v) {
        await document.exitPictureInPicture();
      } else if ('pictureInPictureEnabled' in document && document.pictureInPictureEnabled) {
        await v.requestPictureInPicture();
      } else {
        onNotify({
          type: 'info',
          title: 'PiP nativo indisponível',
          description: 'A janela Picture-in-Picture integrada já está flutuando na tela.',
        });
      }
    } catch {
      onNotify({
        type: 'info',
        title: 'PiP nativo bloqueado',
        description: 'Continue usando a janela flutuante Picture-in-Picture integrada.',
      });
    }
  }, [onNotify]);

  const togglePipVideoPlay = useCallback(() => {
    const v = pipVideoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, []);

  if (!showMusicPip && !showVideoPip) return null;

  return (
    <>
      {/* Draggable Floating Music PiP Window */}
      {showMusicPip && musicState.activeTrack && (() => {
        const track = musicState.activeTrack;
        const idx = musicState.queue.findIndex((q) => q.path === track.path);
        const pct =
          musicState.duration > 0
            ? Math.max(0, Math.min(100, (musicState.currentTime / musicState.duration) * 100))
            : 0;

        return (
          <aside
            aria-label="Picture-in-Picture de Música"
            style={{ left: musicDrag.pos.x, top: musicDrag.pos.y }}
            className="fixed z-[60] w-[344px] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-lg shadow-2xl overflow-hidden select-none"
          >
            {/* Drag Header */}
            <div
              onPointerDown={musicDrag.startDrag}
              className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 cursor-grab active:cursor-grabbing"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Music2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
                  Música · PiP
                </span>
                {musicState.queue.length > 1 && idx >= 0 && (
                  <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {idx + 1}/{musicState.queue.length}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void musicControls.toggleSystemPip()}
                  className={`p-1 rounded-md transition-colors ${
                    musicState.systemPipActive
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                  title="Janela PiP do navegador (visível fora da aba)"
                  aria-label="PiP do sistema"
                >
                  <MonitorUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => musicControls.setSurfaceMode('dock')}
                  className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                  title="Fixar na barra inferior"
                  aria-label="Fixar na barra inferior"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={musicControls.openInEditor}
                  className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                  title="Expandir player completo"
                  aria-label="Expandir player completo"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={musicControls.closePlayer}
                  className="p-1 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                  title="Fechar reprodutor"
                  aria-label="Fechar reprodutor"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="p-3.5 space-y-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-end justify-center gap-0.5 p-2.5 shrink-0 shadow-xs">
                  <span
                    className={`w-1 rounded-full bg-white transition-all ${
                      musicState.isPlaying ? 'h-5 animate-bounce' : 'h-2 opacity-75'
                    }`}
                    style={musicState.isPlaying ? { animationDuration: '0.65s' } : undefined}
                  />
                  <span
                    className={`w-1 rounded-full bg-white transition-all ${
                      musicState.isPlaying ? 'h-6 animate-bounce' : 'h-3.5 opacity-85'
                    }`}
                    style={
                      musicState.isPlaying
                        ? { animationDuration: '0.55s', animationDelay: '0.15s' }
                        : undefined
                    }
                  />
                  <span
                    className={`w-1 rounded-full bg-white transition-all ${
                      musicState.isPlaying ? 'h-4 animate-bounce' : 'h-2 opacity-75'
                    }`}
                    style={
                      musicState.isPlaying
                        ? { animationDuration: '0.75s', animationDelay: '0.3s' }
                        : undefined
                    }
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {track.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {track.parentPath || 'Pasta raiz'}
                  </p>
                </div>
              </div>

              {/* Scrubber */}
              <div className="space-y-1">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, musicState.duration)}
                  step={0.25}
                  value={Math.min(musicState.currentTime, musicState.duration || 0)}
                  onChange={(e) => musicControls.seekTo(Number(e.target.value))}
                  aria-label="Progresso da música"
                  style={{
                    background: `linear-gradient(to right, rgb(37 99 235) ${pct}%, rgba(148,163,184,0.3) ${pct}%)`,
                  }}
                  className="w-full h-1.5 rounded-full appearance-none cursor-pointer accent-blue-600"
                />
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>{formatPlayerTime(musicState.currentTime)}</span>
                  <span>{formatPlayerTime(musicState.duration)}</span>
                </div>
              </div>

              {/* Transport */}
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={musicControls.toggleShuffle}
                    className={`p-1.5 rounded-lg transition-colors ${
                      musicState.shuffle
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Ordem aleatória"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={musicControls.toggleLoopTrack}
                    className={`p-1.5 rounded-lg transition-colors ${
                      musicState.loopTrack
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Repetir faixa"
                  >
                    <Repeat className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={musicControls.playPrev}
                    className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="Faixa anterior"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={musicControls.togglePlay}
                    className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shadow-xs transition-colors"
                    title={musicState.isPlaying ? 'Pausar' : 'Reproduzir'}
                  >
                    {musicState.isPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={musicControls.playNext}
                    className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="Próxima faixa"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={musicControls.toggleAutoPlayNext}
                    className={`px-1.5 py-1 rounded-lg text-[10px] font-semibold transition-colors whitespace-nowrap ${
                      musicState.autoPlayNext
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    title="Reprodução automática da fila"
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    onClick={musicControls.toggleMute}
                    className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title={musicState.muted ? 'Ativar som' : 'Silenciar'}
                  >
                    {musicState.muted || musicState.volume === 0 ? (
                      <VolumeX className="w-3.5 h-3.5 text-red-500" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </aside>
        );
      })()}

      {/* Draggable Floating Video PiP Window */}
      {showVideoPip && videoPip && (
        <aside
          aria-label="Picture-in-Picture de Vídeo"
          style={{ left: videoDrag.pos.x, top: videoDrag.pos.y }}
          className="fixed z-[60] w-[384px] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-700 bg-slate-950 text-white shadow-2xl overflow-hidden select-none"
        >
          {/* Drag Header */}
          <div
            onPointerDown={videoDrag.startDrag}
            className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-900 border-b border-slate-800 cursor-grab active:cursor-grabbing"
          >
            <div className="flex items-center gap-2 min-w-0">
              <PictureInPicture2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span className="text-[11px] font-semibold text-slate-100 truncate">
                {videoPip.entry.name}
              </span>
              {videoPip.queue.length > 1 && videoIdx >= 0 && (
                <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                  {videoIdx + 1}/{videoPip.queue.length}
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleVideoNativeOsPip()}
                className="p-1 rounded-md text-slate-300 hover:bg-white/10 transition-colors"
                title="Abrir PiP nativo do navegador"
                aria-label="PiP nativo do navegador"
              >
                <MonitorUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  onExpandVideoPip({
                    entry: videoPip.entry,
                    currentTime: pipVideoRef.current?.currentTime ?? videoCurrent,
                    isPlaying: pipVideoRef.current ? !pipVideoRef.current.paused : videoPlaying,
                  })
                }
                className="p-1 rounded-md text-slate-300 hover:bg-white/10 transition-colors"
                title="Voltar ao player completo"
                aria-label="Voltar ao player completo"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onCloseVideoPip}
                className="p-1 rounded-md text-slate-400 hover:text-red-400 hover:bg-white/10 transition-colors"
                title="Fechar PiP de vídeo"
                aria-label="Fechar PiP de vídeo"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Video Surface */}
          <div className="relative aspect-video bg-black flex items-center justify-center">
            {videoLoading || !videoSrc ? (
              <div className="text-xs text-slate-400">Carregando vídeo...</div>
            ) : (
              <video
                ref={pipVideoRef}
                src={videoSrc}
                playsInline
                onClick={togglePipVideoPlay}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setVideoDuration(Number.isFinite(v.duration) ? v.duration : 0);
                  v.volume = videoVolume;
                  v.muted = videoMuted;
                  v.playbackRate = videoPip.playbackRate;
                  v.loop = videoPip.loopMedia;
                  if (
                    !initialSeekAppliedRef.current &&
                    videoPip.initialTime > 0 &&
                    Number.isFinite(v.duration)
                  ) {
                    initialSeekAppliedRef.current = true;
                    v.currentTime = Math.min(videoPip.initialTime, v.duration);
                  }
                  if (videoPip.autoPlay) {
                    void v.play().catch(() => {});
                  }
                }}
                onTimeUpdate={(e) => setVideoCurrent(e.currentTarget.currentTime)}
                onPlay={() => setVideoPlaying(true)}
                onPause={() => setVideoPlaying(false)}
                onEnded={() => {
                  setVideoPlaying(false);
                  if (
                    !videoPip.loopMedia &&
                    autoPlayNextVideo &&
                    videoPip.queue.length > 1
                  ) {
                    handlePipVideoStep(1, true);
                  }
                }}
                className="w-full h-full object-contain cursor-pointer"
              />
            )}

            {!videoPlaying && videoSrc && !videoLoading && (
              <button
                type="button"
                onClick={togglePipVideoPlay}
                aria-label="Reproduzir vídeo"
                className="absolute inset-0 m-auto w-11 h-11 rounded-full bg-black/65 hover:bg-blue-600/90 text-white flex items-center justify-center transition-colors"
              >
                <Play className="w-5 h-5 fill-current ml-0.5" />
              </button>
            )}
          </div>

          {/* Controls Strip */}
          <div className="px-3 py-2 bg-slate-900/95 space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={Math.max(0.1, videoDuration)}
                step={0.25}
                value={Math.min(videoCurrent, videoDuration || 0)}
                onChange={(e) => {
                  const t = Number(e.target.value);
                  if (pipVideoRef.current) pipVideoRef.current.currentTime = t;
                  setVideoCurrent(t);
                }}
                aria-label="Progresso do vídeo em PiP"
                className="flex-1 h-1 accent-blue-500 cursor-pointer"
              />
              <span className="text-[10px] font-mono tabular-nums text-slate-300 shrink-0">
                {formatPlayerTime(videoCurrent)} / {formatPlayerTime(videoDuration)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={videoPip.queue.length <= 1}
                  onClick={() => handlePipVideoStep(-1, true)}
                  className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-35 transition-colors"
                  title="Vídeo anterior"
                  aria-label="Vídeo anterior"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={togglePipVideoPlay}
                  className="p-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                  title={videoPlaying ? 'Pausar' : 'Reproduzir'}
                  aria-label={videoPlaying ? 'Pausar' : 'Reproduzir'}
                >
                  {videoPlaying ? (
                    <Pause className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                </button>
                <button
                  type="button"
                  disabled={videoPip.queue.length <= 1}
                  onClick={() => handlePipVideoStep(1, true)}
                  className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-35 transition-colors"
                  title="Próximo vídeo"
                  aria-label="Próximo vídeo"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onToggleAutoPlayNextVideo}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold transition-colors whitespace-nowrap ${
                    autoPlayNextVideo
                      ? 'bg-blue-600 text-white'
                      : 'bg-white/10 text-slate-300 hover:bg-white/20'
                  }`}
                  title="Reprodução automática do próximo vídeo"
                >
                  <ListVideo className="w-3.5 h-3.5" />
                  <span>Auto</span>
                </button>

                <button
                  type="button"
                  onClick={() => setVideoMuted((m) => !m)}
                  className="p-1.5 rounded-lg hover:bg-white/10 transition-colors"
                  title={videoMuted ? 'Ativar som' : 'Silenciar'}
                >
                  {videoMuted || videoVolume === 0 ? (
                    <VolumeX className="w-3.5 h-3.5 text-red-400" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}
    </>
  );
}
