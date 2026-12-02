import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Clock,
  Disc3,
  FolderInput,
  GripVertical,
  Library,
  ListMusic,
  ListVideo,
  Maximize2,
  Minimize2,
  MonitorUp,
  MoreHorizontal,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { readEntryFile } from '../services/fileSystem';
import { readMp3Tags } from '../services/mp3Tags';
import { readFlacTags } from '../services/audioLibraryTags';
import {
  parseOpusMetadata,
  prepareOpusPlaybackBlob,
} from '../services/opusAudio';
import { decodeAudioToWavWithBrowserWasm } from '../services/videoPlayerEngine';
import {
  releaseUniversalVideoStream,
  requestUniversalVideoStream,
} from '../services/serverApi';
import {
  DEFAULT_EQ_SETTINGS,
  loadMusicEqSettings,
  loadMusicPlaylists,
  saveMusicEqSettings,
  saveMusicPlaylists,
} from '../services/storage';
import type {
  AudioEqPresetId,
  AudioEqSettings,
  LocalEntry,
  MediaResumeRecord,
  Mp3Id3Metadata,
  MusicPlaylist,
} from '../types/files';
import { isTranscodeRecommendedVideoExtension } from '../utils/fileHelpers';
import {
  analyzeTrackWaveform,
  loadStudioDspSettings,
  recordAudioTrackPlay,
  saveStudioDspSettings,
  type MusicStudioDspSettings,
} from './editors/MediaPlayerProTools';
import { useQueueTouchGestures } from '../hooks/useQueueTouchGestures';
import {
  clearMusicSession,
  loadMusicSession,
  saveMusicSession,
} from '../services/musicSession';

export type MusicSurfaceMode = 'dock' | 'pip' | 'closed';

const SLEEP_FADE_SEC = 15;
/** A play counts after 30 s or half the track, like most music apps. */
const PLAY_COUNT_MIN_SEC = 30;

interface SpotifySliderProps {
  value: number;
  min?: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  ariaLabel: string;
  className?: string;
  alwaysGreen?: boolean;
  /** Waveform peaks (0..1). When given, the track is drawn as bars. */
  peaks?: number[] | null;
  /** Accessible text for the current value, e.g. "1:02 de 3:45". */
  valueText?: string;
}

export function SpotifySlider({
  value,
  min = 0,
  max,
  step = 0.01,
  onChange,
  ariaLabel,
  className = 'w-full',
  alwaysGreen = false,
  peaks,
  valueText,
}: SpotifySliderProps) {
  const safeMax = max > min ? max : min + 0.1;
  const clamped = Math.max(min, Math.min(safeMax, value));
  const pct = ((clamped - min) / (safeMax - min)) * 100;

  if (peaks && peaks.length > 0) {
    return (
      <div className={`relative h-7 flex items-center cursor-pointer select-none ${className}`}>
        <div className="w-full h-full flex items-center gap-[1px]" aria-hidden="true">
          {peaks.map((p, i) => {
            const played = ((i + 0.5) / peaks.length) * 100 <= pct;
            return (
              <span
                key={i}
                className={`flex-1 min-w-[1px] rounded-full ${
                  played ? 'bg-emerald-600 dark:bg-[var(--ld-player-accent)]' : 'bg-slate-300 dark:bg-white/25'
                }`}
                style={{ height: `${Math.max(12, Math.round(p * 100))}%` }}
              />
            );
          })}
        </div>
        <input
          type="range"
          min={min}
          max={safeMax}
          step={step}
          value={clamped}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={ariaLabel}
          aria-valuetext={valueText}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer m-0 peer"
        />
        <span className="pointer-events-none absolute -inset-0.5 rounded-md ring-2 ring-emerald-600 opacity-0 peer-focus-visible:opacity-100" />
      </div>
    );
  }

  return (
    <div
      className={`relative h-4 flex items-center cursor-pointer group/slider select-none ${className}`}
    >
      <div className="w-full h-1 rounded-full bg-slate-200 dark:bg-white/20 relative">
        <div
          className={`h-full rounded-full transition-colors duration-150 ${
            alwaysGreen
              ? 'bg-[var(--ld-player-accent)]'
              : 'bg-slate-800 dark:bg-white group-hover/slider:bg-[var(--ld-player-accent)] group-focus-within/slider:bg-[var(--ld-player-accent)]'
          }`}
          style={{ width: `${pct}%` }}
        />
        <div
          className="w-3 h-3 rounded-full bg-white border border-slate-300 dark:border-transparent shadow-[0_2px_6px_rgba(0,0,0,0.28)] dark:shadow-[0_2px_6px_rgba(0,0,0,0.6)] absolute top-1/2 -translate-y-1/2 -translate-x-1/2 opacity-0 group-hover/slider:opacity-100 group-focus-within/slider:opacity-100 transition-opacity duration-150 pointer-events-none"
          style={{ left: `${pct}%` }}
        />
      </div>
      <input
        type="range"
        min={min}
        max={safeMax}
        step={step}
        value={clamped}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={ariaLabel}
        aria-valuetext={valueText}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer m-0"
      />
    </div>
  );
}

export function SpotifyEqBars({
  isPlaying,
  className = '',
}: {
  isPlaying: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-end justify-center gap-[2px] w-3.5 h-3.5 shrink-0 ${className}`}
      aria-hidden="true"
    >
      <span
        className={`w-[2.5px] rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)] transition-all ${
          isPlaying ? 'h-3 animate-bounce' : 'h-1.5 opacity-80'
        }`}
        style={isPlaying ? { animationDuration: '0.68s' } : undefined}
      />
      <span
        className={`w-[2.5px] rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)] transition-all ${
          isPlaying ? 'h-3.5 animate-bounce' : 'h-2.5 opacity-90'
        }`}
        style={
          isPlaying
            ? { animationDuration: '0.52s', animationDelay: '0.14s' }
            : undefined
        }
      />
      <span
        className={`w-[2.5px] rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)] transition-all ${
          isPlaying ? 'h-2.5 animate-bounce' : 'h-1.5 opacity-80'
        }`}
        style={
          isPlaying
            ? { animationDuration: '0.76s', animationDelay: '0.28s' }
            : undefined
        }
      />
    </span>
  );
}

export const EQ_BANDS: { freq: number; label: string; group: 'sub' | 'bass' | 'mid' | 'high' }[] = [
  { freq: 32, label: '32Hz', group: 'sub' },
  { freq: 64, label: '64Hz', group: 'sub' },
  { freq: 125, label: '125Hz', group: 'bass' },
  { freq: 250, label: '250Hz', group: 'bass' },
  { freq: 500, label: '500Hz', group: 'mid' },
  { freq: 1000, label: '1k', group: 'mid' },
  { freq: 2000, label: '2k', group: 'mid' },
  { freq: 4000, label: '4k', group: 'high' },
  { freq: 8000, label: '8k', group: 'high' },
  { freq: 16000, label: '16k', group: 'high' },
];

export const EQ_PRESETS: Record<
  Exclude<AudioEqPresetId, 'custom'>,
  { label: string; bands: number[]; preamp?: number }
> = {
  flat: { label: 'Neutro', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0 },
  bass: { label: 'Graves+', bands: [7, 6.5, 5, 2.5, 0, -0.5, 0, 1, 1.5, 1.5], preamp: -1.5 },
  electronic: { label: 'Eletrônica', bands: [5.5, 4.5, 2, 0, -2, 1.5, 1, 3.5, 5, 5.5], preamp: -1 },
  pop: { label: 'Pop', bands: [-1, 1.5, 3.5, 4, 2.5, 0, -1, 1.5, 2.5, 2], preamp: 0 },
  rock: { label: 'Rock', bands: [4.5, 3.5, 2, 0.5, -1.5, -1, 1.5, 3.5, 4.5, 4.5], preamp: -1 },
  hiphop: { label: 'Hip-Hop', bands: [6, 5.5, 3, 1.5, -1, -0.5, 1, 2, 3, 3.5], preamp: -1.5 },
  acoustic: { label: 'Acústico', bands: [2.5, 2, 1, 0.5, 1.5, 1.5, 2.5, 3, 3, 2], preamp: 0 },
  jazz: { label: 'Jazz', bands: [3, 2, 1, 2, -1.5, -1.5, 0, 1.5, 2.5, 3], preamp: 0 },
  classical: { label: 'Clássica', bands: [3.5, 2.5, 1.5, 0.5, -1, -1, 0, 2, 3, 3.5], preamp: 0 },
  vocal: { label: 'Vocal', bands: [-3, -2, -1, 1, 3.5, 5, 4.5, 2.5, 0.5, -1], preamp: 0 },
  loudness: { label: 'Loudness', bands: [5.5, 4, 1.5, 0, -1.5, -1, 0, 1.5, 4.5, 5.5], preamp: -1.5 },
};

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
  eq: AudioEqSettings;
  sleepRemainingSec: number | null;
  playlists: MusicPlaylist[];
  resumedFromSec: number | null;
  activeTrackMeta: Mp3Id3Metadata | null;
  dsp: MusicStudioDspSettings;
  /** Pause when the current track ends (sleep timer "fim da faixa"). */
  sleepAtTrackEnd: boolean;
  /** ReplayGain applied to the current track, in dB (null when the file has none). */
  replayGainDb: number | null;
}

export interface PersistentMusicControls {
  playTrack: (
    entry: LocalEntry,
    queue?: LocalEntry[],
    opts?: {
      surfaceMode?: MusicSurfaceMode;
      autoPlay?: boolean;
      seekTime?: number | null;
    }
  ) => void;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  playPrev: () => void;
  playNext: () => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  enqueueTracks: (
    tracks: LocalEntry[],
    opts?: { position?: 'next' | 'end' }
  ) => void;
  removeTrackByPath: (path: string) => void;
  remapMovedTracks: (remaps: Array<{ oldPath: string; newEntry: LocalEntry }>) => void;
  refreshActiveTrackMeta: () => void;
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
  setEqEnabled: (enabled: boolean) => void;
  setEqPreset: (preset: Exclude<AudioEqPresetId, 'custom'>) => void;
  setEqBandGain: (bandIndex: number, gainDb: number) => void;
  setEqPreamp: (gainDb: number) => void;
  setEqLimiter: (enabled: boolean) => void;
  resetEq: () => void;
  setSleepTimerMinutes: (minutes: number | null) => void;
  setSleepAtTrackEnd: (enabled: boolean) => void;
  /** Creates a saved playlist from paths (used by .m3u import). */
  createPlaylist: (name: string, trackPaths: string[]) => Promise<void>;
  saveCurrentQueueAsPlaylist: (name: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, track: LocalEntry) => Promise<void>;
  loadPlaylist: (playlist: MusicPlaylist) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  dismissResumedHint: () => void;
  getFrequencyBins: () => Uint8Array | null;
  setDsp: (next: MusicStudioDspSettings) => void;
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
  overrideStreamUrl?: string;
  overrideStreamSessionId?: string;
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
  workspaceKey: string;
  resolveTrackByPath?: (path: string) => Promise<LocalEntry | null> | LocalEntry | null;
  mediaResumeMap?: Record<string, MediaResumeRecord>;
  onSaveMediaResume?: (input: MediaResumeRecord | { path: string; remove: true }) => void;
  onOpenTrackInEditor: (entry: LocalEntry) => void;
  onNotify: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
  }) => void;
}

export function usePersistentMusicPlayer({
  workspaceKey,
  resolveTrackByPath,
  mediaResumeMap,
  onSaveMediaResume,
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
  const explicitSeekTimeRef = useRef<number | null>(null);
  const lastResumeSavedAtRef = useRef<number>(0);

  // Web Audio API 10-Band ISO EQ, Pre-Amp, Anti-Clipping Limiter, DSP & Spectrum Analyser
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const preampNodeRef = useRef<GainNode | null>(null);
  const eqFiltersRef = useRef<BiquadFilterNode[]>([]);
  const bassBoostFilterRef = useRef<BiquadFilterNode | null>(null);
  const stereoPannerRef = useRef<StereoPannerNode | null>(null);
  const crossfadeGainRef = useRef<GainNode | null>(null);
  const limiterNodeRef = useRef<DynamicsCompressorNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const replayGainNodeRef = useRef<GainNode | null>(null);
  const flacCoverUrlRef = useRef<string | null>(null);
  const swapFlacCoverUrl = (url: string) => {
    if (flacCoverUrlRef.current) URL.revokeObjectURL(flacCoverUrlRef.current);
    flacCoverUrlRef.current = url;
    return url;
  };
  const playCountedPathRef = useRef<string | null>(null);
  const preloadRef = useRef<{ path: string; url: string } | null>(null);
  const preloadingPathRef = useRef<string | null>(null);
  const sessionRestoredKeyRef = useRef<string | null>(null);
  const lastSessionSaveRef = useRef(0);
  const playerClosedRef = useRef(false);
  const freqBinsRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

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
  const [eq, setEq] = useState<AudioEqSettings>(DEFAULT_EQ_SETTINGS);
  const [dsp, setDspState] = useState<MusicStudioDspSettings>(() =>
    loadStudioDspSettings()
  );
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [sleepAtTrackEnd, setSleepAtTrackEndState] = useState(false);
  const sleepAtTrackEndRef = useRef(false);
  sleepAtTrackEndRef.current = sleepAtTrackEnd;
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [resumedFromSec, setResumedFromSec] = useState<number | null>(null);
  const [activeTrackMeta, setActiveTrackMeta] = useState<Mp3Id3Metadata | null>(null);
  const [metaRefreshSeq, setMetaRefreshSeq] = useState(0);
  const opusDurationFallbackRef = useRef<number | null>(null);
  const opusWavFallbackAttemptedRef = useRef<string | null>(null);
  const suppressAudioReloadForPathRef = useRef<string | null>(null);
  const suppressMetaReloadForPathRef = useRef<string | null>(null);
  const crossfadeAdvancedTrackRef = useRef<string | null>(null);

  const mediaResumeMapRef = useRef(mediaResumeMap);
  mediaResumeMapRef.current = mediaResumeMap;
  const replayGainDb =
    typeof activeTrackMeta?.replayGainDb === 'number' ? activeTrackMeta.replayGainDb : null;
  const eqRef = useRef(eq);
  eqRef.current = eq;
  const dspRef = useRef(dsp);
  dspRef.current = dsp;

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

  // Load persisted EQ settings & workspace playlists
  useEffect(() => {
    void loadMusicEqSettings().then((saved) => setEq(saved));
  }, []);

  useEffect(() => {
    void loadMusicPlaylists(workspaceKey).then((list) => setPlaylists(list));
  }, [workspaceKey]);

  const applyEqToFilters = useCallback(
    (settings: AudioEqSettings, dspSettings: MusicStudioDspSettings) => {
      const ctx = audioCtxRef.current;
      const filters = eqFiltersRef.current;
      const now = ctx ? ctx.currentTime : 0;

      if (preampNodeRef.current) {
        const basePreampDb = settings.enabled ? (settings.preamp ?? 0) : 0;
        const normMakeupDb = dspSettings.normalizerEnabled ? 3.5 : 0;
        const linearGain = Math.pow(10, (basePreampDb + normMakeupDb) / 20);
        if (ctx) {
          preampNodeRef.current.gain.setTargetAtTime(linearGain, now, 0.015);
        } else {
          preampNodeRef.current.gain.value = linearGain;
        }
      }

      if (filters.length === EQ_BANDS.length) {
        for (let i = 0; i < EQ_BANDS.length; i++) {
          const target = settings.enabled ? (settings.bands[i] ?? 0) : 0;
          if (ctx) {
            filters[i].gain.setTargetAtTime(target, now, 0.015);
          } else {
            filters[i].gain.value = target;
          }
        }
      }

      if (bassBoostFilterRef.current) {
        const boostDb = dspSettings.bassBoostDb ?? 0;
        if (ctx) {
          bassBoostFilterRef.current.gain.setTargetAtTime(boostDb, now, 0.02);
        } else {
          bassBoostFilterRef.current.gain.value = boostDb;
        }
      }

      if (limiterNodeRef.current) {
        const limActive =
          dspSettings.normalizerEnabled ||
          (settings.enabled && settings.limiter !== false);
        const threshold = dspSettings.normalizerEnabled
          ? -14
          : limActive
            ? -2.5
            : 0;
        const ratio = dspSettings.normalizerEnabled ? 4.5 : limActive ? 6 : 1;
        const knee = dspSettings.normalizerEnabled ? 12 : limActive ? 8 : 0;
        if (ctx) {
          limiterNodeRef.current.threshold.setTargetAtTime(threshold, now, 0.02);
          limiterNodeRef.current.ratio.setTargetAtTime(ratio, now, 0.02);
          limiterNodeRef.current.knee.setTargetAtTime(knee, now, 0.02);
        } else {
          limiterNodeRef.current.threshold.value = threshold;
          limiterNodeRef.current.ratio.value = ratio;
          limiterNodeRef.current.knee.value = knee;
        }
      }
    },
    []
  );

  const ensureAudioGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || typeof window === 'undefined') return;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtxCtor) return;

    if (!audioCtxRef.current) {
      try {
        const ctx = new AudioCtxCtor();
        const source = ctx.createMediaElementSource(audio);
        const preamp = ctx.createGain();
        const initPreampDb =
          (eqRef.current.enabled ? (eqRef.current.preamp ?? 0) : 0) +
          (dspRef.current.normalizerEnabled ? 3.5 : 0);
        preamp.gain.value = Math.pow(10, initPreampDb / 20);

        const filters = EQ_BANDS.map((band, idx) => {
          const filter = ctx.createBiquadFilter();
          filter.type =
            idx === 0
              ? 'lowshelf'
              : idx === EQ_BANDS.length - 1
                ? 'highshelf'
                : 'peaking';
          filter.frequency.value = band.freq;
          if (filter.type === 'peaking') {
            filter.Q.value = 1.41;
          }
          filter.gain.value = eqRef.current.enabled
            ? (eqRef.current.bands[idx] ?? 0)
            : 0;
          return filter;
        });

        const bassBoost = ctx.createBiquadFilter();
        bassBoost.type = 'lowshelf';
        bassBoost.frequency.value = 68;
        bassBoost.gain.value = dspRef.current.bassBoostDb ?? 0;

        const stereoPanner =
          typeof ctx.createStereoPanner === 'function'
            ? ctx.createStereoPanner()
            : null;

        const crossfadeGain = ctx.createGain();
        crossfadeGain.gain.value = 1;

        const limiter = ctx.createDynamicsCompressor();
        const limActive =
          dspRef.current.normalizerEnabled ||
          (eqRef.current.enabled && eqRef.current.limiter !== false);
        limiter.threshold.value = dspRef.current.normalizerEnabled
          ? -14
          : limActive
            ? -2.5
            : 0;
        limiter.knee.value = dspRef.current.normalizerEnabled
          ? 12
          : limActive
            ? 8
            : 0;
        limiter.ratio.value = dspRef.current.normalizerEnabled
          ? 4.5
          : limActive
            ? 6
            : 1;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.14;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.8;

        const replayGainNode = ctx.createGain();
        replayGainNode.gain.value = 1;

        let node: AudioNode = source;
        node.connect(replayGainNode);
        node = replayGainNode;
        node.connect(preamp);
        node = preamp;
        for (const f of filters) {
          node.connect(f);
          node = f;
        }
        node.connect(bassBoost);
        node = bassBoost;
        if (stereoPanner) {
          node.connect(stereoPanner);
          node = stereoPanner;
        }
        node.connect(crossfadeGain);
        node = crossfadeGain;
        node.connect(limiter);
        limiter.connect(analyser);
        analyser.connect(ctx.destination);

        audioCtxRef.current = ctx;
        mediaSourceRef.current = source;
        replayGainNodeRef.current = replayGainNode;
        preampNodeRef.current = preamp;
        eqFiltersRef.current = filters;
        bassBoostFilterRef.current = bassBoost;
        stereoPannerRef.current = stereoPanner;
        crossfadeGainRef.current = crossfadeGain;
        limiterNodeRef.current = limiter;
        analyserRef.current = analyser;
        freqBinsRef.current = new Uint8Array(
          new ArrayBuffer(analyser.frequencyBinCount)
        );
      } catch {
        // Fallback gracefully to direct HTML5 audio if AudioContext blocked
      }
    }

    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      void audioCtxRef.current.resume().catch(() => {});
    }
  }, []);

  useEffect(() => {
    applyEqToFilters(eq, dsp);
  }, [applyEqToFilters, dsp, eq]);

  // 8D Spatial Audio LFO Panner
  useEffect(() => {
    const panner = stereoPannerRef.current;
    if (!dsp.spatial8dEnabled || !isPlaying) {
      if (panner) panner.pan.value = 0;
      return;
    }
    let phase = 0;
    const id = window.setInterval(() => {
      phase += 0.07;
      if (stereoPannerRef.current) {
        stereoPannerRef.current.pan.value = Math.sin(phase) * 0.82;
      }
    }, 60);
    return () => {
      window.clearInterval(id);
      if (stereoPannerRef.current) {
        stereoPannerRef.current.pan.value = 0;
      }
    };
  }, [dsp.spatial8dEnabled, isPlaying]);

  // ReplayGain: level each track using the gain stored in its tags.
  useEffect(() => {
    const node = replayGainNodeRef.current;
    const ctx = audioCtxRef.current;
    if (!node) return;
    const db = dsp.replayGainEnabled && replayGainDb !== null ? Math.max(-15, Math.min(6, replayGainDb)) : 0;
    const linear = Math.pow(10, db / 20);
    if (ctx) node.gain.setTargetAtTime(linear, ctx.currentTime, 0.05);
    else node.gain.value = linear;
  }, [dsp.replayGainEnabled, replayGainDb, isPlaying]);

  // Sleep timer fade-out: lower the volume over the last 15 seconds.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (sleepRemainingSec !== null && sleepRemainingSec > 0 && sleepRemainingSec <= SLEEP_FADE_SEC) {
      audio.volume = Math.max(0, volume * (sleepRemainingSec / SLEEP_FADE_SEC));
    } else if (sleepRemainingSec === null) {
      audio.volume = volume;
    }
  }, [sleepRemainingSec, volume]);

  // Sleep Timer 1s countdown
  useEffect(() => {
    if (sleepRemainingSec === null) return;
    if (sleepRemainingSec <= 0) {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        shouldAutoPlayRef.current = false;
        audio.pause();
      }
      if (audio) audio.volume = volume;
      setSleepRemainingSec(null);
      onNotify({
        type: 'info',
        title: 'Temporizador encerrado',
        description: 'A reprodução de música foi pausada automaticamente.',
      });
      return;
    }
    const id = window.setTimeout(() => {
      setSleepRemainingSec((prev) =>
        prev === null ? null : Math.max(0, prev - 1)
      );
    }, 1000);
    return () => window.clearTimeout(id);
  }, [onNotify, sleepRemainingSec, volume]);

  // Load real local File blob URL when activeTrack changes
  useEffect(() => {
    if (!activeTrack) {
      suppressAudioReloadForPathRef.current = null;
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

    if (
      suppressAudioReloadForPathRef.current &&
      suppressAudioReloadForPathRef.current === activeTrack.path &&
      activeUrlRef.current
    ) {
      suppressAudioReloadForPathRef.current = null;
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setCurrentTime(0);
    setDuration(0);
    opusDurationFallbackRef.current = null;
    opusWavFallbackAttemptedRef.current = null;
    playCountedPathRef.current = null;

    // Next track was read ahead of time: switch without waiting for the disk.
    const preloaded = preloadRef.current;
    if (preloaded && preloaded.path === activeTrack.path) {
      preloadRef.current = null;
      if (activeUrlRef.current) URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = preloaded.url;
      setAudioSrc(preloaded.url);
      setLoading(false);
      return;
    }

    void readEntryFile(activeTrack)
      .then(async (file) => {
        const ext = activeTrack.extension.toLowerCase();
        const playableBlob =
          ext === 'opus' || ext === 'oga' || ext === 'weba'
            ? (await prepareOpusPlaybackBlob(file)).blob
            : file;
        if (cancelled) return;
        const url = URL.createObjectURL(playableBlob);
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

  // Hydrate embedded ID3v2 (MP3) or OpusTags (RFC 7845 Opus) cover & tags for active track
  useEffect(() => {
    if (!activeTrack) {
      suppressMetaReloadForPathRef.current = null;
      setActiveTrackMeta(null);
      return;
    }
    if (
      suppressMetaReloadForPathRef.current &&
      suppressMetaReloadForPathRef.current === activeTrack.path
    ) {
      suppressMetaReloadForPathRef.current = null;
      return;
    }
    const ext = activeTrack.extension.toLowerCase();
    if (ext !== 'mp3' && ext !== 'opus' && ext !== 'flac') {
      setActiveTrackMeta(null);
      return;
    }
    let cancelled = false;
    void readEntryFile(activeTrack)
      .then(async (file): Promise<Mp3Id3Metadata | null> => {
        if (ext === 'mp3') {
          return await readMp3Tags(file);
        }
        if (ext === 'flac') {
          const { tags, coverBlob } = await readFlacTags(file);
          const coverBytes = coverBlob ? new Uint8Array(await coverBlob.arrayBuffer()) : null;
          return {
            title: tags.title ?? '',
            artist: tags.artist ?? '',
            album: tags.album ?? '',
            year: tags.year ?? '',
            track: tags.track ?? '',
            lyrics: '',
            coverDataUrl: coverBlob ? swapFlacCoverUrl(URL.createObjectURL(coverBlob)) : null,
            coverMime: coverBlob?.type ?? null,
            coverBytes,
            genre: tags.genre,
            replayGainDb: tags.replayGainDb ?? null,
          };
        }
        const opusInfo = await parseOpusMetadata(file);
        if (!opusInfo) return null;
        if (opusInfo.durationSec && opusInfo.durationSec > 0) {
          opusDurationFallbackRef.current = opusInfo.durationSec;
          setDuration((prev) => (prev > 0 ? prev : opusInfo.durationSec!));
        }
        if (
          !opusInfo.title &&
          !opusInfo.artist &&
          !opusInfo.album &&
          !opusInfo.coverDataUrl
        ) {
          return null;
        }
        const mapped: Mp3Id3Metadata = {
          title: opusInfo.title ?? '',
          artist: opusInfo.artist ?? '',
          album: opusInfo.album ?? '',
          year: opusInfo.date ?? '',
          track: opusInfo.tags.TRACKNUMBER ?? '',
          lyrics: opusInfo.tags.LYRICS ?? '',
          coverDataUrl: opusInfo.coverDataUrl ?? null,
          coverMime: null,
          coverBytes: null,
          genre: opusInfo.genre,
          replayGainDb: (() => {
            const rg = parseFloat(opusInfo.tags.REPLAYGAIN_TRACK_GAIN ?? '');
            if (Number.isFinite(rg)) return rg;
            const r128 = Number(opusInfo.tags.R128_TRACK_GAIN);
            return Number.isFinite(r128) && opusInfo.tags.R128_TRACK_GAIN ? r128 / 256 + 5 : null;
          })(),
        };
        return mapped;
      })
      .then((meta) => {
        if (!cancelled) setActiveTrackMeta(meta);
      })
      .catch(() => {
        if (!cancelled) setActiveTrackMeta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTrack, metaRefreshSeq]);

  const refreshActiveTrackMeta = useCallback(() => {
    setMetaRefreshSeq((s) => s + 1);
  }, []);

  // Cleanup blob URL, Web Audio context & OS PiP stream on full unmount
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
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  // Sync volume, mute, rate, preservesPitch and loop on root <audio>
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
    audio.playbackRate = playbackRate;
    audio.loop = loopTrack;
    const anyAudio = audio as HTMLAudioElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    anyAudio.preservesPitch = dsp.preservePitch;
    anyAudio.mozPreservesPitch = dsp.preservePitch;
    anyAudio.webkitPreservesPitch = dsp.preservePitch;
  }, [dsp.preservePitch, loopTrack, muted, playbackRate, volume, audioSrc]);

  const playTrack = useCallback(
    (
      entry: LocalEntry,
      nextQueue?: LocalEntry[],
      opts?: {
        surfaceMode?: MusicSurfaceMode;
        autoPlay?: boolean;
        seekTime?: number | null;
      }
    ) => {
      const autoPlay = opts?.autoPlay ?? true;
      playerClosedRef.current = false;
      explicitSeekTimeRef.current =
        typeof opts?.seekTime === 'number' ? opts.seekTime : null;
      setResumedFromSec(null);
      lastResumeSavedAtRef.current = 0;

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
        if (audio) {
          if (typeof opts?.seekTime === 'number' && Number.isFinite(opts.seekTime)) {
            audio.currentTime = Math.max(0, opts.seekTime);
          }
          if (autoPlay && audio.paused) {
            ensureAudioGraph();
            void audio.play().catch(() => {});
          }
        }
        return;
      }

      shouldAutoPlayRef.current = autoPlay;
      setActiveTrack(entry);
    },
    [ensureAudioGraph]
  );

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !stateSnapshotRef.current.activeTrack) return;
    if (audio.paused) {
      ensureAudioGraph();
      shouldAutoPlayRef.current = true;
      void audio.play().catch(() => {});
    } else {
      shouldAutoPlayRef.current = false;
      audio.pause();
    }
  }, [ensureAudioGraph]);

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

  const reorderQueue = useCallback((fromIndex: number, toIndex: number) => {
    setQueue((prev) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const enqueueTracks = useCallback(
    (
      tracks: LocalEntry[],
      opts?: { position?: 'next' | 'end' }
    ) => {
      if (tracks.length === 0) return;
      const position = opts?.position ?? 'end';
      let addedCount = 0;

      setQueue((prev) => {
        const existingPaths = new Set(prev.map((q) => q.path));
        const uniqueNew = tracks.filter((t) => {
          if (existingPaths.has(t.path)) return false;
          existingPaths.add(t.path);
          return true;
        });
        addedCount = uniqueNew.length;
        if (uniqueNew.length === 0) return prev;

        if (position === 'next') {
          const activePath = stateSnapshotRef.current.activeTrack?.path;
          const activeIdx = activePath
            ? prev.findIndex((q) => q.path === activePath)
            : -1;
          if (activeIdx >= 0) {
            return [
              ...prev.slice(0, activeIdx + 1),
              ...uniqueNew,
              ...prev.slice(activeIdx + 1),
            ];
          }
        }
        return [...prev, ...uniqueNew];
      });

      if (addedCount > 0) {
        onNotify({
          type: 'success',
          title:
            addedCount === 1
              ? 'Adicionada à fila de reprodução'
              : `${addedCount} músicas adicionadas à fila`,
          description:
            tracks.length === 1
              ? `"${tracks[0].name}"`
              : position === 'next'
                ? 'Inseridas para tocar a seguir.'
                : 'Adicionadas ao final da fila.',
        });
      } else {
        onNotify({
          type: 'info',
          title:
            tracks.length === 1
              ? 'Faixa já está na fila'
              : 'Faixas já estão na fila',
          description:
            tracks.length === 1
              ? `"${tracks[0].name}" já consta na fila atual.`
              : 'Todas as músicas desta seleção já constam na fila.',
        });
      }
    },
    [onNotify]
  );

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
    playerClosedRef.current = true;
    clearMusicSession(workspaceKey);
    setActiveTrack(null);
    setQueue([]);
    setSurfaceMode('closed');
  }, [workspaceKey]);

  const openInEditor = useCallback(() => {
    if (stateSnapshotRef.current.activeTrack) {
      onOpenTrackInEditor(stateSnapshotRef.current.activeTrack);
    }
  }, [onOpenTrackInEditor]);

  const removeTrackByPath = useCallback((targetPath: string) => {
    const snap = stateSnapshotRef.current;
    const oldIdx = snap.queue.findIndex((q) => q.path === targetPath);
    const remaining = snap.queue.filter((q) => q.path !== targetPath);
    setQueue(remaining);

    if (snap.activeTrack?.path === targetPath) {
      if (remaining.length > 0) {
        const nextIdx = Math.min(Math.max(0, oldIdx), remaining.length - 1);
        const nextTrack = remaining[nextIdx];
        shouldAutoPlayRef.current = snap.isPlaying || snap.autoPlayNext;
        setActiveTrack(nextTrack);
      } else {
        const audio = audioRef.current;
        if (audio) {
          audio.pause();
          audio.currentTime = 0;
        }
        if (
          document.pictureInPictureElement &&
          document.pictureInPictureElement === osPipVideoRef.current
        ) {
          void document.exitPictureInPicture().catch(() => {});
        }
        shouldAutoPlayRef.current = false;
        setActiveTrack(null);
        setSurfaceMode('closed');
      }
    }
  }, []);

  const remapMovedTracks = useCallback(
    (remaps: Array<{ oldPath: string; newEntry: LocalEntry }>) => {
      if (remaps.length === 0) return;
      const byOldPath = new Map(remaps.map((r) => [r.oldPath, r.newEntry]));
      setQueue((prev) =>
        prev.map((q) => byOldPath.get(q.path) ?? q)
      );
      const currentActive = stateSnapshotRef.current.activeTrack;
      if (currentActive) {
        const movedActive = byOldPath.get(currentActive.path);
        if (movedActive) {
          suppressAudioReloadForPathRef.current = movedActive.path;
          suppressMetaReloadForPathRef.current = movedActive.path;
          setActiveTrack(movedActive);
        }
      }
    },
    []
  );

  // Draw Music OS PiP Canvas frame when System PiP is active
  const drawMusicCanvasFrame = useCallback(() => {
    const canvas = osPipCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const snap = stateSnapshotRef.current;
    const w = canvas.width;
    const h = canvas.height;

    const accentColor =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--ld-player-accent')
        .trim() || '#84cfa6';

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#181818');
    grad.addColorStop(1, '#090909');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Theme accent strip
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 0, w, 4);

    // Disc / Play badge
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.arc(54, 82, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(snap.isPlaying ? '♪' : '❚❚', 54, 83);

    // Track title & subtitle
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    const rawTitle = snap.activeTrack?.name ?? 'Reprodutor de Música';
    const title = rawTitle.length > 32 ? `${rawTitle.slice(0, 31)}…` : rawTitle;
    ctx.fillText(title, 98, 74);

    ctx.fillStyle = '#b3b3b3';
    ctx.font = '400 13px system-ui, -apple-system, sans-serif';
    const idx = snap.activeTrack
      ? snap.queue.findIndex((q) => q.path === snap.activeTrack?.path) + 1
      : 0;
    const sub =
      snap.queue.length > 0 && idx > 0
        ? `Faixa ${idx} de ${snap.queue.length} · ${snap.isPlaying ? 'Tocando agora' : 'Pausado'}`
        : snap.isPlaying
          ? 'Tocando áudio local'
          : 'Pausado';
    ctx.fillText(sub, 98, 98);

    // Progress bar
    const padX = 28;
    const barW = w - padX * 2;
    const barY = 148;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.roundRect(padX, barY, barW, 5, 3);
    ctx.fill();

    const pct =
      snap.duration > 0 ? Math.max(0, Math.min(1, snap.currentTime / snap.duration)) : 0;
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.roundRect(padX, barY, Math.max(4, barW * pct), 5, 3);
    ctx.fill();

    // White thumb dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(padX + barW * pct, barY + 2.5, 5, 0, Math.PI * 2);
    ctx.fill();

    // Timecodes
    ctx.fillStyle = '#b3b3b3';
    ctx.font = '500 12px monospace';
    ctx.fillText(formatPlayerTime(snap.currentTime), padX, 178);
    ctx.textAlign = 'right';
    ctx.fillText(formatPlayerTime(snap.duration), w - padX, 178);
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
        title:
          activeTrackMeta?.title || activeTrack.name.replace(/\.[^.]+$/, ''),
        artist:
          activeTrackMeta?.artist || activeTrack.parentPath || 'Disco Local',
        album: activeTrackMeta?.album || 'Reprodutor Local',
        artwork: activeTrackMeta?.coverDataUrl
          ? [{ src: activeTrackMeta.coverDataUrl, sizes: '512x512', type: 'image/jpeg' }]
          : undefined,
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
  }, [activeTrack, activeTrackMeta, isPlaying, playNext, playPrev, seekTo, togglePlay]);

  const setEqEnabled = useCallback((enabled: boolean) => {
    ensureAudioGraph();
    setEq((prev) => {
      const next: AudioEqSettings = { ...prev, enabled };
      void saveMusicEqSettings(next);
      return next;
    });
  }, [ensureAudioGraph]);

  const setEqPreset = useCallback(
    (preset: Exclude<AudioEqPresetId, 'custom'>) => {
      ensureAudioGraph();
      const target = EQ_PRESETS[preset];
      setEq((prev) => {
        const next: AudioEqSettings = {
          enabled: preset !== 'flat',
          preset,
          bands: [...target.bands],
          preamp: target.preamp ?? 0,
          limiter: prev.limiter !== false,
        };
        void saveMusicEqSettings(next);
        return next;
      });
    },
    [ensureAudioGraph]
  );

  const setEqBandGain = useCallback(
    (bandIndex: number, gainDb: number) => {
      ensureAudioGraph();
      const clamped = Math.max(-12, Math.min(12, Math.round(gainDb * 2) / 2));
      setEq((prev) => {
        const nextBands = Array.from(
          { length: EQ_BANDS.length },
          (_, i) => prev.bands[i] ?? 0
        );
        if (bandIndex >= 0 && bandIndex < EQ_BANDS.length) {
          nextBands[bandIndex] = clamped;
        }
        const next: AudioEqSettings = {
          ...prev,
          enabled: true,
          preset: 'custom',
          bands: nextBands,
        };
        void saveMusicEqSettings(next);
        return next;
      });
    },
    [ensureAudioGraph]
  );

  const setEqPreamp = useCallback(
    (gainDb: number) => {
      ensureAudioGraph();
      const clamped = Math.max(-12, Math.min(12, Math.round(gainDb * 2) / 2));
      setEq((prev) => {
        const next: AudioEqSettings = {
          ...prev,
          enabled: true,
          preamp: clamped,
        };
        void saveMusicEqSettings(next);
        return next;
      });
    },
    [ensureAudioGraph]
  );

  const setEqLimiter = useCallback(
    (enabled: boolean) => {
      ensureAudioGraph();
      setEq((prev) => {
        const next: AudioEqSettings = {
          ...prev,
          limiter: enabled,
        };
        void saveMusicEqSettings(next);
        return next;
      });
    },
    [ensureAudioGraph]
  );

  const resetEq = useCallback(() => {
    ensureAudioGraph();
    setEq((prev) => {
      const next: AudioEqSettings = {
        enabled: prev.enabled,
        preset: 'flat',
        bands: Array.from({ length: EQ_BANDS.length }, () => 0),
        preamp: 0,
        limiter: true,
      };
      void saveMusicEqSettings(next);
      return next;
    });
  }, [ensureAudioGraph]);

  const setSleepTimerMinutes = useCallback(
    (minutes: number | null) => {
      if (minutes === null || minutes <= 0) {
        setSleepRemainingSec(null);
        return;
      }
      setSleepAtTrackEndState(false);
      setSleepRemainingSec(Math.round(minutes * 60));
      onNotify({
        type: 'info',
        title: `Temporizador definido (${minutes} min)`,
        description: 'O volume baixa aos poucos e a música pausa ao zerar.',
      });
    },
    [onNotify]
  );

  const setSleepAtTrackEnd = useCallback(
    (enabled: boolean) => {
      setSleepAtTrackEndState(enabled);
      if (enabled) {
        setSleepRemainingSec(null);
        onNotify({
          type: 'info',
          title: 'Parar no fim da faixa',
          description: 'A música será pausada quando a faixa atual terminar.',
        });
      }
    },
    [onNotify]
  );

  const createPlaylist = useCallback(
    async (rawName: string, trackPaths: string[]) => {
      const name = rawName.trim() || 'Playlist importada';
      if (trackPaths.length === 0) return;
      const now = Date.now();
      const created: MusicPlaylist = {
        id: `pl-${now}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        trackPaths: [...new Set(trackPaths)],
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => {
        const next = [created, ...prev].slice(0, 50);
        void saveMusicPlaylists(workspaceKey, next);
        return next;
      });
    },
    [workspaceKey]
  );

  const saveCurrentQueueAsPlaylist = useCallback(
    async (rawName: string) => {
      const name = rawName.trim();
      const snap = stateSnapshotRef.current;
      const paths = snap.queue.map((t) => t.path);
      if (!name || paths.length === 0) return;
      const now = Date.now();
      const created: MusicPlaylist = {
        id: `pl-${now}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        trackPaths: paths,
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => {
        const next = [created, ...prev].slice(0, 50);
        void saveMusicPlaylists(workspaceKey, next);
        return next;
      });
      onNotify({
        type: 'success',
        title: 'Playlist salva',
        description: `"${name}" (${paths.length} ${paths.length === 1 ? 'faixa' : 'faixas'}).`,
      });
    },
    [onNotify, workspaceKey]
  );

  const loadPlaylist = useCallback(
    async (playlist: MusicPlaylist) => {
      if (!resolveTrackByPath || playlist.trackPaths.length === 0) return;
      const resolved: LocalEntry[] = [];
      for (const p of playlist.trackPaths) {
        const found = await resolveTrackByPath(p);
        if (found) resolved.push(found);
      }
      if (resolved.length === 0) {
        onNotify({
          type: 'warning',
          title: 'Faixas da playlist não encontradas',
          description: 'Os arquivos podem ter sido movidos ou renomeados.',
        });
        return;
      }
      playTrack(resolved[0], resolved, { autoPlay: true });
      if (resolved.length < playlist.trackPaths.length) {
        onNotify({
          type: 'info',
          title: `Playlist "${playlist.name}" carregada`,
          description: `${resolved.length} de ${playlist.trackPaths.length} faixas encontradas.`,
        });
      }
    },
    [onNotify, playTrack, resolveTrackByPath]
  );

  const addTrackToPlaylist = useCallback(
    async (playlistId: string, track: LocalEntry) => {
      let targetName = '';
      let added = false;
      setPlaylists((prev) => {
        const next = prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          targetName = pl.name;
          if (pl.trackPaths.includes(track.path)) return pl;
          added = true;
          return {
            ...pl,
            trackPaths: [...pl.trackPaths, track.path],
            updatedAt: Date.now(),
          };
        });
        if (added) {
          void saveMusicPlaylists(workspaceKey, next);
        }
        return next;
      });
      if (targetName) {
        onNotify({
          type: added ? 'success' : 'info',
          title: added ? 'Adicionada à playlist' : 'Faixa já está na playlist',
          description: `"${track.name}" → "${targetName}".`,
        });
      }
    },
    [onNotify, workspaceKey]
  );

  const deletePlaylist = useCallback(
    async (playlistId: string) => {
      setPlaylists((prev) => {
        const next = prev.filter((p) => p.id !== playlistId);
        void saveMusicPlaylists(workspaceKey, next);
        return next;
      });
    },
    [workspaceKey]
  );

  const dismissResumedHint = useCallback(() => {
    setResumedFromSec(null);
  }, []);

  const setDsp = useCallback(
    (next: MusicStudioDspSettings) => {
      ensureAudioGraph();
      setDspState(next);
      saveStudioDspSettings(next);
    },
    [ensureAudioGraph]
  );

  const getFrequencyBins = useCallback((): Uint8Array | null => {
    const analyser = analyserRef.current;
    const bins = freqBinsRef.current;
    if (!analyser || !bins) return null;
    analyser.getByteFrequencyData(bins);
    return bins;
  }, []);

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
      eq,
      sleepRemainingSec,
      playlists,
      resumedFromSec,
      activeTrackMeta,
      dsp,
      sleepAtTrackEnd,
      replayGainDb,
    }),
    [
      sleepAtTrackEnd,
      replayGainDb,
      activeTrack,
      activeTrackMeta,
      autoPlayNext,
      currentTime,
      dsp,
      duration,
      eq,
      error,
      isPlaying,
      loading,
      loopTrack,
      muted,
      playbackRate,
      playlists,
      queue,
      resumedFromSec,
      shuffle,
      sleepRemainingSec,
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
      reorderQueue,
      enqueueTracks,
      removeTrackByPath,
      remapMovedTracks,
      refreshActiveTrackMeta,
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
      setEqEnabled,
      setEqPreset,
      setEqBandGain,
      setEqPreamp,
      setEqLimiter,
      resetEq,
      setSleepTimerMinutes,
      setSleepAtTrackEnd,
      createPlaylist,
      saveCurrentQueueAsPlaylist,
      addTrackToPlaylist,
      loadPlaylist,
      deletePlaylist,
      dismissResumedHint,
      getFrequencyBins,
      setDsp,
    }),
    [
      addTrackToPlaylist,
      closePlayer,
      deletePlaylist,
      dismissResumedHint,
      enqueueTracks,
      getFrequencyBins,
      loadPlaylist,
      openInEditor,
      playNext,
      playPrev,
      playTrack,
      refreshActiveTrackMeta,
      remapMovedTracks,
      removeTrackByPath,
      reorderQueue,
      resetEq,
      saveCurrentQueueAsPlaylist,
      seekTo,
      setDsp,
      setEqBandGain,
      setEqEnabled,
      setEqLimiter,
      setEqPreamp,
      setEqPreset,
      setPlaybackRate,
      setSleepTimerMinutes,
      setSleepAtTrackEnd,
      createPlaylist,
      setVolume,
      toggleAutoPlayNext,
      toggleLoopTrack,
      toggleMute,
      togglePlay,
      toggleShuffle,
      toggleSystemPip,
    ]
  );

  // --- Session, play counts and read-ahead -------------------------------
  const persistSession = useCallback(
    (force = false) => {
      const snap = stateSnapshotRef.current;
      if (!snap.activeTrack || !workspaceKey || playerClosedRef.current) return;
      const now = Date.now();
      if (!force && now - lastSessionSaveRef.current < 5000) return;
      lastSessionSaveRef.current = now;
      saveMusicSession(workspaceKey, {
        queuePaths: snap.queue.map((t) => t.path),
        activePath: snap.activeTrack.path,
        positionSec: audioRef.current?.currentTime ?? snap.currentTime,
        savedAt: now,
      });
    },
    [workspaceKey]
  );

  const preloadNextTrack = useCallback(() => {
    const snap = stateSnapshotRef.current;
    if (!snap.activeTrack || snap.shuffle || snap.loopTrack || !snap.autoPlayNext) return;
    if (snap.queue.length < 2) return;
    const idx = getNextQueueIndex(snap.queue, snap.activeTrack.path, 1, false);
    const next = snap.queue[idx];
    if (!next || next.path === snap.activeTrack.path) return;
    if (preloadRef.current?.path === next.path || preloadingPathRef.current === next.path) return;
    preloadingPathRef.current = next.path;
    void readEntryFile(next)
      .then(async (file) => {
        const ext = next.extension.toLowerCase();
        const blob =
          ext === 'opus' || ext === 'oga' || ext === 'weba'
            ? (await prepareOpusPlaybackBlob(file)).blob
            : file;
        if (preloadingPathRef.current !== next.path) return;
        if (preloadRef.current) URL.revokeObjectURL(preloadRef.current.url);
        preloadRef.current = { path: next.path, url: URL.createObjectURL(blob) };
      })
      .catch(() => {})
      .finally(() => {
        if (preloadingPathRef.current === next.path) preloadingPathRef.current = null;
      });
  }, []);

  const onPlaybackProgress = (cur: number, dur: number) => {
    const track = stateSnapshotRef.current.activeTrack;
    if (!track) return;
    if (
      playCountedPathRef.current !== track.path &&
      (cur >= PLAY_COUNT_MIN_SEC || (Number.isFinite(dur) && dur > 0 && cur >= dur / 2))
    ) {
      playCountedPathRef.current = track.path;
      recordAudioTrackPlay(track.path);
    }
    if (Number.isFinite(dur) && dur > 0 && dur - cur < 25) preloadNextTrack();
    persistSession();
  };

  // Drop a read-ahead that no longer matches the queue.
  useEffect(() => {
    const pre = preloadRef.current;
    if (pre && !queue.some((t) => t.path === pre.path)) {
      URL.revokeObjectURL(pre.url);
      preloadRef.current = null;
    }
  }, [queue]);

  useEffect(
    () => () => {
      if (preloadRef.current) URL.revokeObjectURL(preloadRef.current.url);
      preloadRef.current = null;
    },
    []
  );

  // Save the session whenever the track or queue changes.
  useEffect(() => {
    if (activeTrack) persistSession(true);
  }, [activeTrack, queue, persistSession]);

  // Pick up where the music stopped the last time this folder was open.
  useEffect(() => {
    if (!workspaceKey || !resolveTrackByPath) return;
    if (sessionRestoredKeyRef.current === workspaceKey) return;
    const saved = loadMusicSession(workspaceKey);
    if (!saved) {
      sessionRestoredKeyRef.current = workspaceKey;
      return;
    }
    let cancelled = false;
    const timers: number[] = [];
    const attempt = async (left: number) => {
      if (cancelled || stateSnapshotRef.current.activeTrack) {
        sessionRestoredKeyRef.current = workspaceKey;
        return;
      }
      const active = await resolveTrackByPath(saved.activePath);
      if (cancelled) return;
      if (!active) {
        if (left > 0) timers.push(window.setTimeout(() => void attempt(left - 1), 2500));
        else sessionRestoredKeyRef.current = workspaceKey;
        return;
      }
      sessionRestoredKeyRef.current = workspaceKey;
      const resolved: LocalEntry[] = [];
      for (const p of saved.queuePaths) {
        if (p === active.path) {
          resolved.push(active);
          continue;
        }
        const found = await resolveTrackByPath(p);
        if (found) resolved.push(found);
        if (cancelled) return;
      }
      if (cancelled || stateSnapshotRef.current.activeTrack) return;
      playTrack(active, resolved, {
        autoPlay: false,
        surfaceMode: 'dock',
        seekTime: saved.positionSec,
      });
      if (saved.positionSec > 5) setResumedFromSec(saved.positionSec);
    };
    timers.push(window.setTimeout(() => void attempt(4), 800));
    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [playTrack, resolveTrackByPath, workspaceKey]);

  const audioElement = (
    <audio
      ref={audioRef}
      src={audioSrc ?? undefined}
      preload="metadata"
      onLoadedMetadata={(e) => {
        const audio = e.currentTarget;
        const dur =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : opusDurationFallbackRef.current ?? 0;
        setDuration(dur);
        audio.volume = volume;
        audio.muted = muted;
        audio.playbackRate = playbackRate;
        audio.loop = loopTrack;
        crossfadeAdvancedTrackRef.current = null;
        if (crossfadeGainRef.current) {
          crossfadeGainRef.current.gain.value = 1;
        }

        const track = stateSnapshotRef.current.activeTrack;
        if (
          explicitSeekTimeRef.current !== null &&
          Number.isFinite(explicitSeekTimeRef.current)
        ) {
          audio.currentTime = Math.max(
            0,
            Math.min(dur || explicitSeekTimeRef.current, explicitSeekTimeRef.current)
          );
          explicitSeekTimeRef.current = null;
        } else {
          // Songs always start from the beginning
          audio.currentTime = 0;
          setCurrentTime(0);
          setResumedFromSec(null);
          if (track && onSaveMediaResume && mediaResumeMapRef.current?.[track.path]) {
            onSaveMediaResume({ path: track.path, remove: true });
          }
        }

        if (shouldAutoPlayRef.current) {
          ensureAudioGraph();
          void audio.play().catch(() => {});
        }
      }}
      onTimeUpdate={(e) => {
        const cur = e.currentTarget.currentTime;
        setCurrentTime(cur);
        onPlaybackProgress(cur, e.currentTarget.duration);
        // Smooth Crossfade gain envelope at track boundaries
        const cfSec = dspRef.current.crossfadeSec;
        const snap = stateSnapshotRef.current;
        if (cfSec > 0 && snap.duration > cfSec * 2 && crossfadeGainRef.current) {
          const rem = snap.duration - cur;
          if (cur < cfSec) {
            crossfadeGainRef.current.gain.value = Math.max(
              0.15,
              Math.min(1, cur / cfSec)
            );
          } else if (rem <= cfSec && !snap.loopTrack && snap.autoPlayNext) {
            crossfadeGainRef.current.gain.value = Math.max(
              0.08,
              Math.min(1, rem / cfSec)
            );
            if (
              rem <= 0.35 &&
              snap.queue.length > 1 &&
              snap.activeTrack &&
              crossfadeAdvancedTrackRef.current !== snap.activeTrack.path &&
              !sleepAtTrackEndRef.current
            ) {
              crossfadeAdvancedTrackRef.current = snap.activeTrack.path;
              stepQueue(1, true);
            }
          } else {
            crossfadeGainRef.current.gain.value = 1;
          }
        }
      }}
      onPlay={() => {
        ensureAudioGraph();
        setIsPlaying(true);
      }}
      onPause={() => {
        setIsPlaying(false);
        persistSession(true);
      }}
      onEnded={() => {
        setIsPlaying(false);
        const snap = stateSnapshotRef.current;
        if (snap.activeTrack && playCountedPathRef.current !== snap.activeTrack.path) {
          playCountedPathRef.current = snap.activeTrack.path;
          recordAudioTrackPlay(snap.activeTrack.path);
        }
        if (sleepAtTrackEndRef.current) {
          setSleepAtTrackEndState(false);
          onNotify({
            type: 'info',
            title: 'Faixa terminou',
            description: 'A reprodução foi pausada como você pediu.',
          });
          return;
        }
        if (!snap.loopTrack && snap.autoPlayNext && snap.queue.length > 1) {
          stepQueue(1, true);
        }
      }}
      onError={() => {
        const track = stateSnapshotRef.current.activeTrack;
        if (
          !track ||
          !['opus', 'oga', 'weba'].includes(track.extension.toLowerCase()) ||
          opusWavFallbackAttemptedRef.current === track.path
        ) {
          return;
        }
        opusWavFallbackAttemptedRef.current = track.path;
        setLoading(true);
        void readEntryFile(track)
          .then((file) => decodeAudioToWavWithBrowserWasm(file))
          .then((res) => {
            if (stateSnapshotRef.current.activeTrack?.path !== track.path) return;
            const wavUrl = URL.createObjectURL(res.blob);
            if (activeUrlRef.current) {
              URL.revokeObjectURL(activeUrlRef.current);
            }
            activeUrlRef.current = wavUrl;
            setAudioSrc(wavUrl);
            setError(null);
            setLoading(false);
          })
          .catch(() => {
            if (stateSnapshotRef.current.activeTrack?.path !== track.path) return;
            setLoading(false);
            setError('Este navegador não conseguiu decodificar o áudio Opus.');
          });
      }}
      className="hidden"
    />
  );

  return { musicState, musicControls, audioElement };
}

interface MusicDockProps {
  musicState: PersistentMusicState;
  musicControls: PersistentMusicControls;
  canMutate?: boolean;
  onMoveTrack?: (entry: LocalEntry) => void;
  onDeleteTrack?: (entry: LocalEntry) => void;
  onOpenLibrary?: () => void;
  onOpenNowPlaying?: () => void;
}

export function MusicDock({
  musicState,
  musicControls,
  canMutate = false,
  onMoveTrack,
  onDeleteTrack,
  onOpenLibrary,
  onOpenNowPlaying,
}: MusicDockProps) {
  const queueGestures = useQueueTouchGestures({
    onReorder: musicControls.reorderQueue,
    onRemove: (index) => {
      const item = musicState.queue[index];
      if (item) musicControls.removeTrackByPath(item.path);
    },
  });
  const [dockPeaks, setDockPeaks] = useState<number[] | null>(null);
  const dockTrack = musicState.surfaceMode === 'dock' ? musicState.activeTrack : null;
  useEffect(() => {
    setDockPeaks(null);
    if (!dockTrack) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void analyzeTrackWaveform(dockTrack, 120)
        .then((res) => {
          if (!cancelled && res) setDockPeaks(res.peaks);
        })
        .catch(() => {});
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [dockTrack]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'queue' | 'playlists'>('queue');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflowRef = useRef<HTMLDivElement>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    index: number;
    position: 'before' | 'after';
  } | null>(null);
  const [dockCtxMenu, setDockCtxMenu] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!overflowOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverflowOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [overflowOpen]);

  useEffect(() => {
    if (!dockCtxMenu) return;
    const dismiss = () => setDockCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDockCtxMenu(null);
    };
    window.addEventListener('mousedown', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, [dockCtxMenu]);

  const track = musicState.activeTrack;
  if (!track || musicState.surfaceMode !== 'dock') return null;

  const currentIdx = musicState.queue.findIndex((q) => q.path === track.path);
  const coverUrl = musicState.activeTrackMeta?.coverDataUrl;
  const displayTitle = musicState.activeTrackMeta?.title || track.name;
  const displayArtist =
    musicState.activeTrackMeta?.artist || track.parentPath || 'Pasta raiz';

  return (
    <section
      aria-label="Reprodutor de música em segundo plano"
      onContextMenu={(e) => {
        e.preventDefault();
        setDockCtxMenu({ x: e.clientX, y: e.clientY });
      }}
      className="relative shrink-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white px-4 py-2.5 select-none shadow-[0_-8px_24px_rgba(15,23,42,0.08)] dark:shadow-[0_-8px_28px_rgba(0,0,0,0.45)]"
    >
      {/* Floating Queue & Playlists Popover */}
      {queueOpen && (musicState.queue.length > 0 || musicState.playlists.length > 0) && (
        <div
          className="absolute right-4 bottom-full mb-3 w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-[0_20px_50px_rgba(15,23,42,0.18)] dark:shadow-[0_20px_50px_rgba(0,0,0,0.75)] overflow-hidden z-40"
          role="region"
          aria-label="Fila de reprodução e playlists"
        >
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 p-0.5">
              <button
                type="button"
                onClick={() => setDrawerTab('queue')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                  drawerTab === 'queue'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Fila ({musicState.queue.length})
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('playlists')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                  drawerTab === 'playlists'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-[var(--ld-player-accent)] shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Playlists ({musicState.playlists.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setQueueOpen(false)}
              className="p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
              aria-label="Fechar painel de música"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {drawerTab === 'queue' ? (
            <div className="max-h-72 overflow-y-auto overflow-x-hidden py-1.5" data-queue-scroll>
              {musicState.queue.length > 1 && (
                <p className="px-4 pb-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Arraste pela alça para reordenar · no celular, deslize para a esquerda para tirar da fila
                </p>
              )}
            {musicState.queue.map((qItem, qIdx) => {
              const isActive = qItem.path === track.path;
              const isDragging = dragIdx === qIdx;
              const indicatorBefore =
                dropTarget?.index === qIdx && dropTarget.position === 'before';
              const indicatorAfter =
                dropTarget?.index === qIdx && dropTarget.position === 'after';

              const touchOver =
                queueGestures.touchDrag &&
                queueGestures.touchDrag.over === qIdx &&
                queueGestures.touchDrag.from !== qIdx;
              const gesture = queueGestures.rowProps(qIdx);
              return (
                <div
                  key={qItem.path}
                  {...gesture}
                  draggable={musicState.queue.length > 1}
                  onDragStart={(e) => {
                    setDragIdx(qIdx);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(qIdx));
                  }}
                  onDragOver={(e) => {
                    if (dragIdx === null || dragIdx === qIdx) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position =
                      e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
                    setDropTarget((prev) =>
                      prev?.index === qIdx && prev.position === position
                        ? prev
                        : { index: qIdx, position }
                    );
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropTarget((prev) => (prev?.index === qIdx ? null : prev));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const rawFrom =
                      dragIdx ?? Number(e.dataTransfer.getData('text/plain'));
                    const pos = dropTarget?.position ?? 'before';
                    setDragIdx(null);
                    setDropTarget(null);
                    if (!Number.isInteger(rawFrom) || rawFrom === qIdx) return;
                    const rawTarget = pos === 'after' ? qIdx + 1 : qIdx;
                    const finalTarget =
                      rawFrom < rawTarget ? rawTarget - 1 : rawTarget;
                    musicControls.reorderQueue(rawFrom, finalTarget);
                  }}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setDropTarget(null);
                  }}
                  onClick={() => {
                    if (queueGestures.shouldSuppressClick()) return;
                    musicControls.playTrack(qItem, musicState.queue, {
                      autoPlay: true,
                    });
                  }}
                  className={`group/qrow mx-1.5 flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left cursor-pointer transition-colors ${
                    isDragging || queueGestures.touchDrag?.from === qIdx ? 'opacity-40 bg-slate-200 dark:bg-white/10' : ''
                  } ${
                    touchOver ? 'ring-2 ring-emerald-600 dark:ring-[var(--ld-player-accent)]' : ''
                  } ${
                    indicatorBefore ? 'border-t-2 border-t-[var(--ld-player-accent)]' : ''
                  } ${
                    indicatorAfter ? 'border-b-2 border-b-[var(--ld-player-accent)]' : ''
                  } ${
                    isActive
                      ? 'bg-slate-100 dark:bg-white/10'
                      : 'hover:bg-slate-100/80 dark:hover:bg-white/10'
                  }`}
                >
                  {musicState.queue.length > 1 && (
                    <span
                      {...queueGestures.handleProps(qIdx)}
                      className="-m-1.5 p-1.5 text-slate-400 dark:text-white/40 group-hover/qrow:text-slate-600 dark:group-hover/qrow:text-white/70 cursor-grab active:cursor-grabbing shrink-0"
                      title="Arrastar para reordenar"
                    >
                      <GripVertical className="w-3.5 h-3.5" />
                    </span>
                  )}
                  <span className="w-5 flex items-center justify-center shrink-0">
                    {isActive ? (
                      <SpotifyEqBars isPlaying={musicState.isPlaying} />
                    ) : (
                      <span className="text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                        {qIdx + 1}
                      </span>
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-xs font-medium truncate ${
                        isActive
                          ? 'text-emerald-600 dark:text-[var(--ld-player-accent)] font-semibold'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {qItem.name}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {qItem.parentPath || 'Pasta raiz'}
                    </p>
                  </div>
                </div>
              );
            })}
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto p-3 space-y-2.5">
              {musicState.queue.length > 0 && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmed = newPlaylistName.trim();
                    if (!trimmed) return;
                    void musicControls.saveCurrentQueueAsPlaylist(trimmed);
                    setNewPlaylistName('');
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder="Nome da nova playlist..."
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    disabled={!newPlaylistName.trim()}
                    className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-medium shrink-0"
                  >
                    Salvar fila
                  </button>
                </form>
              )}

              {musicState.playlists.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-6">
                  Nenhuma playlist salva neste espaço ainda.
                </p>
              ) : (
                <div className="space-y-1">
                  {musicState.playlists.map((pl) => (
                    <div
                      key={pl.id}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => void musicControls.loadPlaylist(pl)}
                        className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                        title={`Tocar playlist "${pl.name}"`}
                      >
                        <Play className="w-3.5 h-3.5 text-emerald-600 dark:text-[var(--ld-player-accent)] shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {pl.name}
                          </p>
                          <p className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                            {pl.trackPaths.length} {pl.trackPaths.length === 1 ? 'faixa' : 'faixas'}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void musicControls.addTrackToPlaylist(pl.id, track)}
                        className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-[var(--ld-player-accent)] hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors shrink-0"
                        title={`Adicionar "${displayTitle}" a esta playlist`}
                        aria-label={`Adicionar faixa atual à playlist ${pl.name}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void musicControls.deletePlaylist(pl.id)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-white/10 transition-colors shrink-0"
                        title="Excluir playlist"
                        aria-label={`Excluir playlist ${pl.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3-Column Bottom Player Bar */}
      <div className="max-w-full flex flex-col sm:flex-row items-center justify-between gap-3">
        {/* Left: Cover Art & Track Identity */}
        <div className="flex items-center gap-3 min-w-0 w-full sm:w-[28%] sm:min-w-[200px] sm:max-w-[340px]">
          <button
            type="button"
            onClick={onOpenNowPlaying ?? musicControls.openInEditor}
            className="relative w-12 h-12 rounded-md overflow-hidden shrink-0 group/art focus:outline-none focus:ring-2 focus:ring-[var(--ld-player-accent)]"
            title={onOpenNowPlaying ? 'Tocando agora (tela cheia)' : 'Abrir player completo'}
            aria-label={onOpenNowPlaying ? 'Tocando agora (tela cheia)' : 'Abrir player completo'}
          >
            {coverUrl ? (
              <img
                src={coverUrl}
                alt=""
                className="w-full h-full object-cover shadow-md group-hover/art:brightness-90 transition"
              />
            ) : (
              <div className="w-full h-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center border border-slate-200 dark:border-slate-700">
                <Disc3
                  className={`w-6 h-6 text-emerald-600 dark:text-[var(--ld-player-accent)] ${musicState.isPlaying ? 'animate-spin' : ''}`}
                  style={musicState.isPlaying ? { animationDuration: '6s' } : undefined}
                />
              </div>
            )}
            <span className="absolute inset-0 bg-black/45 opacity-0 group-hover/art:opacity-100 transition-opacity flex items-center justify-center">
              <Maximize2 className="w-4 h-4 text-white" />
            </span>
          </button>

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={musicControls.openInEditor}
              className="block w-full text-left text-[13px] font-semibold text-slate-900 dark:text-white truncate hover:underline transition-colors"
              title="Abrir player completo"
            >
              {displayTitle}
            </button>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate mt-0.5">
              <span className="truncate">{displayArtist}</span>
              {musicState.queue.length > 1 && currentIdx >= 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0 text-slate-400 dark:text-slate-500">
                    {currentIdx + 1}/{musicState.queue.length}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Center: Transport + Hover-Green Scrubber */}
        <div className="flex-1 w-full sm:max-w-[580px] min-w-0 flex flex-col items-center gap-1">
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={musicControls.toggleShuffle}
              className={`relative p-1.5 rounded-full transition-colors shrink-0 ${
                musicState.shuffle
                  ? 'text-emerald-600 dark:text-[var(--ld-player-accent)]'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Ordem aleatória"
              aria-label="Ordem aleatória"
            >
              <Shuffle className="w-4 h-4" />
              {musicState.shuffle && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)]" />
              )}
            </button>

            <button
              type="button"
              onClick={musicControls.playPrev}
              className="p-1.5 rounded-full text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors shrink-0"
              title="Música anterior"
              aria-label="Música anterior"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={musicControls.togglePlay}
              className="w-8 h-8 rounded-full bg-slate-900 dark:bg-white hover:scale-105 active:scale-95 text-white dark:text-slate-950 flex items-center justify-center shadow-sm transition-transform shrink-0"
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
              className="p-1.5 rounded-full text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors shrink-0"
              title="Próxima música"
              aria-label="Próxima música"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={musicControls.toggleLoopTrack}
              className={`relative p-1.5 rounded-full transition-colors shrink-0 ${
                musicState.loopTrack
                  ? 'text-emerald-600 dark:text-[var(--ld-player-accent)]'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Repetir faixa atual"
              aria-label="Repetir faixa atual"
            >
              <Repeat className="w-4 h-4" />
              {musicState.loopTrack && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)]" />
              )}
            </button>
          </div>

          <div className="w-full flex items-center gap-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            <span className="w-10 text-right shrink-0">
              {formatPlayerTime(musicState.currentTime)}
            </span>
            <SpotifySlider
              value={Math.min(musicState.currentTime, musicState.duration || 0)}
              min={0}
              max={Math.max(0.1, musicState.duration)}
              step={0.25}
              onChange={(val) => musicControls.seekTo(val)}
              ariaLabel="Progresso da música"
              valueText={`${formatPlayerTime(musicState.currentTime)} de ${formatPlayerTime(musicState.duration)}`}
              peaks={dockPeaks}
              className="flex-1"
            />
            <span className="w-10 shrink-0">
              {formatPlayerTime(musicState.duration)}
            </span>
          </div>
        </div>

        {/* Right: Utility Cluster (Sleep Timer, EQ, Auto, Queue, PiP, Volume, Expand, Move, Delete) */}
        <div className="flex items-center justify-end gap-1 shrink-0 w-full sm:w-[28%] sm:min-w-[200px]">
          {musicState.sleepRemainingSec !== null && (
            <button
              type="button"
              onClick={() => musicControls.setSleepTimerMinutes(null)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] tabular-nums text-emerald-600 dark:text-[var(--ld-player-accent)] hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              title="Temporizador ativo (clique para cancelar)"
            >
              <Clock className="w-3 h-3" />
              <span>{formatPlayerTime(musicState.sleepRemainingSec)}</span>
            </button>
          )}

          <button
            type="button"
            onClick={musicControls.toggleAutoPlayNext}
            className={`relative hidden xl:inline-flex items-center px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
              musicState.autoPlayNext
                ? 'text-emerald-600 dark:text-[var(--ld-player-accent)]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
            title={
              musicState.autoPlayNext
                ? 'Reprodução automática ativada'
                : 'Reprodução automática desativada'
            }
          >
            Auto
            {musicState.autoPlayNext && (
              <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)]" />
            )}
          </button>

          <button
            type="button"
            onClick={musicControls.openInEditor}
            className={`relative hidden lg:inline-flex p-1.5 rounded-full transition-colors shrink-0 ${
              musicState.eq.enabled
                ? 'text-emerald-600 dark:text-[var(--ld-player-accent)]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
            title={
              musicState.eq.enabled
                ? 'Equalizador ativo (abrir ajustes)'
                : 'Abrir equalizador e letras'
            }
            aria-label="Equalizador"
          >
            <Sliders className="w-4 h-4" />
            {musicState.eq.enabled && (
              <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)]" />
            )}
          </button>

          {onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="p-1.5 rounded-full transition-colors shrink-0 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              title="Biblioteca de músicas"
              aria-label="Biblioteca de músicas"
            >
              <Library className="w-4 h-4" />
            </button>
          )}

          {musicState.queue.length > 0 && (
            <button
              type="button"
              onClick={() => setQueueOpen((o) => !o)}
              className={`relative p-1.5 rounded-full transition-colors shrink-0 ${
                queueOpen
                  ? 'text-emerald-600 dark:text-[var(--ld-player-accent)]'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
              title="Fila de reprodução"
              aria-label="Fila de reprodução"
              aria-expanded={queueOpen}
            >
              <ListMusic className="w-4 h-4" />
              {queueOpen && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)]" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => musicControls.setSurfaceMode('pip')}
            className="hidden md:inline-flex p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
            title="Miniplayer flutuante (Picture-in-Picture)"
            aria-label="Picture-in-Picture"
          >
            <PictureInPicture2 className="w-4 h-4" />
          </button>

          <div className="hidden md:flex items-center gap-1.5 mx-1">
            <button
              type="button"
              onClick={musicControls.toggleMute}
              className="p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
              title={musicState.muted ? 'Ativar som' : 'Silenciar'}
              aria-label={musicState.muted ? 'Ativar som' : 'Silenciar'}
            >
              {musicState.muted || musicState.volume === 0 ? (
                <VolumeX className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <SpotifySlider
              value={musicState.muted ? 0 : musicState.volume}
              min={0}
              max={1}
              step={0.02}
              onChange={(val) => musicControls.setVolume(val)}
              ariaLabel="Volume da música"
              className="w-20"
            />
          </div>

          <button
            type="button"
            onClick={musicControls.openInEditor}
            className="p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
            title="Expandir player completo"
            aria-label="Expandir player completo"
          >
            <Maximize2 className="w-4 h-4" />
          </button>

          {canMutate && onMoveTrack && (
            <button
              type="button"
              onClick={() => onMoveTrack(track)}
              className="hidden sm:inline-flex p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-300 transition-colors shrink-0"
              title="Mover música para outra pasta ou criar nova pasta"
              aria-label="Mover música para outra pasta"
            >
              <FolderInput className="w-4 h-4" />
            </button>
          )}

          {canMutate && onDeleteTrack && (
            <button
              type="button"
              onClick={() => onDeleteTrack(track)}
              className="hidden sm:inline-flex p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors shrink-0"
              title="Excluir esta música do HD"
              aria-label="Excluir música atual"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          {/* Compact overflow menu on narrow viewports */}
          <div className="relative md:hidden" ref={overflowRef}>
            <button
              type="button"
              onClick={() => setOverflowOpen((v) => !v)}
              className="p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors shrink-0"
              title="Mais opções do player"
              aria-label="Mais opções do player"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            {overflowOpen && (
              <div className="absolute right-0 bottom-full mb-2 w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-1 text-xs z-50">
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    musicControls.toggleAutoPlayNext();
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  <span>Auto-próxima</span>
                  <span className="font-semibold text-emerald-600 dark:text-[var(--ld-player-accent)]">
                    {musicState.autoPlayNext ? 'On' : 'Off'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    musicControls.toggleMute();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  {musicState.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  <span>{musicState.muted ? 'Ativar som' : 'Silenciar'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    musicControls.setSurfaceMode('pip');
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" />
                  <span>Miniplayer PiP</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOverflowOpen(false);
                    setDrawerTab('playlists');
                    setQueueOpen(true);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  <ListMusic className="w-3.5 h-3.5" />
                  <span>Playlists ({musicState.playlists.length})</span>
                </button>
                {canMutate && onMoveTrack && (
                  <button
                    type="button"
                    onClick={() => {
                      setOverflowOpen(false);
                      onMoveTrack(track);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10"
                  >
                    <FolderInput className="w-3.5 h-3.5 text-blue-500" />
                    <span>Mover para pasta</span>
                  </button>
                )}
                {canMutate && onDeleteTrack && (
                  <button
                    type="button"
                    onClick={() => {
                      setOverflowOpen(false);
                      onDeleteTrack(track);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-white/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir música</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={musicControls.closePlayer}
            className="p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors shrink-0"
            title="Encerrar reprodutor de música"
            aria-label="Encerrar reprodutor de música"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {dockCtxMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            left: Math.min(dockCtxMenu.x, Math.max(12, window.innerWidth - 220)),
            top: Math.max(12, dockCtxMenu.y - 165),
          }}
          className="fixed z-[65] w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xl p-1 text-xs"
          role="menu"
        >
          <button
            type="button"
            onClick={() => {
              setDockCtxMenu(null);
              musicControls.openInEditor();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5 text-emerald-600 dark:text-[var(--ld-player-accent)]" />
            <span>Abrir player completo</span>
          </button>
          {canMutate && onMoveTrack && (
            <button
              type="button"
              onClick={() => {
                setDockCtxMenu(null);
                onMoveTrack(track);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left text-slate-800 dark:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
            >
              <FolderInput className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Mover p/ pasta / criar pasta</span>
            </button>
          )}
          {canMutate && onDeleteTrack && (
            <button
              type="button"
              onClick={() => {
                setDockCtxMenu(null);
                onDeleteTrack(track);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-white/10 font-medium transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Excluir esta música</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setDockCtxMenu(null);
              musicControls.closePlayer();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            <span>Fechar player</span>
          </button>
        </div>
      )}
    </section>
  );
}

interface FloatingMediaPipProps {
  musicState: PersistentMusicState;
  musicControls: PersistentMusicControls;
  videoPip: VideoPipState | null;
  canMutate?: boolean;
  onMoveTrack?: (entry: LocalEntry) => void;
  onDeleteTrack?: (entry: LocalEntry) => void;
  onDeleteVideoPipEntry?: (entry: LocalEntry) => void;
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

  return { pos, setPos, startDrag };
}

export function FloatingMediaPip({
  musicState,
  musicControls,
  videoPip,
  canMutate = false,
  onMoveTrack,
  onDeleteTrack,
  onDeleteVideoPipEntry,
  autoPlayNextVideo,
  onToggleAutoPlayNextVideo,
  onChangeVideoPipEntry,
  onExpandVideoPip,
  onCloseVideoPip,
  onNotify,
}: FloatingMediaPipProps) {
  const showMusicPip = Boolean(musicState.activeTrack && musicState.surfaceMode === 'pip');
  const showVideoPip = Boolean(videoPip);
  const [pipCtxMenu, setPipCtxMenu] = useState<{
    kind: 'music' | 'video';
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    if (!pipCtxMenu) return;
    const dismiss = () => setPipCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPipCtxMenu(null);
    };
    window.addEventListener('mousedown', dismiss);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', dismiss);
      window.removeEventListener('keydown', onKey);
    };
  }, [pipCtxMenu]);

  const [pipVideoWidth, setPipVideoWidth] = useState<number>(() => {
    try {
      const stored = Number(localStorage.getItem('localdrive_pip_video_width') || 0);
      if (Number.isFinite(stored) && stored >= 280 && stored <= 960) {
        return Math.round(stored);
      }
    } catch {
      // ignore storage error
    }
    return 384;
  });
  const [isResizingPipVideo, setIsResizingPipVideo] = useState(false);
  const pipResizeRef = useRef<{
    edge: 'w' | 'e' | 's' | 'sw' | 'se';
    startX: number;
    startY: number;
    startW: number;
    startPosX: number;
  } | null>(null);
  const latestPipWidthRef = useRef(pipVideoWidth);
  latestPipWidthRef.current = pipVideoWidth;

  const musicDrag = useDraggablePipPosition(344, 210, showVideoPip ? pipVideoWidth + 36 : 20);
  const videoDrag = useDraggablePipPosition(pipVideoWidth, 300, 20);

  const setVideoPipPos = videoDrag.setPos;

  useEffect(() => {
    if (!isResizingPipVideo) return;
    const onMove = (e: PointerEvent) => {
      const drag = pipResizeRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      const maxW = Math.max(300, Math.min(960, window.innerWidth - 24));
      const minW = 280;

      let nextW = drag.startW;
      if (drag.edge === 'e' || drag.edge === 'se') {
        nextW = Math.max(drag.startW + dx, drag.edge === 'se' ? drag.startW + dy * (16 / 9) : 0);
      } else if (drag.edge === 'w' || drag.edge === 'sw') {
        nextW = Math.max(drag.startW - dx, drag.edge === 'sw' ? drag.startW + dy * (16 / 9) : 0);
      } else if (drag.edge === 's') {
        nextW = drag.startW + dy * (16 / 9);
      }

      const clampedW = Math.max(minW, Math.min(maxW, Math.round(nextW)));
      latestPipWidthRef.current = clampedW;
      setPipVideoWidth(clampedW);

      if (drag.edge === 'w' || drag.edge === 'sw') {
        const rightAnchor = drag.startPosX + drag.startW;
        const nextX = Math.max(12, Math.min(window.innerWidth - clampedW - 12, rightAnchor - clampedW));
        setVideoPipPos((prev) => ({ ...prev, x: nextX }));
      }
    };
    const onUp = () => {
      pipResizeRef.current = null;
      setIsResizingPipVideo(false);
      try {
        localStorage.setItem('localdrive_pip_video_width', String(latestPipWidthRef.current));
      } catch {
        // ignore storage error
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isResizingPipVideo, setVideoPipPos]);

  const startPipVideoResize = useCallback(
    (edge: 'w' | 'e' | 's' | 'sw' | 'se', e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      pipResizeRef.current = {
        edge,
        startX: e.clientX,
        startY: e.clientY,
        startW: pipVideoWidth,
        startPosX: videoDrag.pos.x,
      };
      setIsResizingPipVideo(true);
    },
    [pipVideoWidth, videoDrag.pos.x]
  );

  const resetPipVideoSize = useCallback(() => {
    setPipVideoWidth(384);
    latestPipWidthRef.current = 384;
    try {
      localStorage.removeItem('localdrive_pip_video_width');
    } catch {
      // ignore storage error
    }
  }, []);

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

  const pipUniversalSessionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!videoPip) {
      setVideoSrc(null);
      setVideoPlaying(false);
      setVideoCurrent(0);
      setVideoDuration(0);
      if (pipUniversalSessionRef.current) {
        releaseUniversalVideoStream(pipUniversalSessionRef.current);
        pipUniversalSessionRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    const abortCtrl = new AbortController();
    initialSeekAppliedRef.current = false;
    setVideoLoading(true);
    setVideoMuted(videoPip.muted);
    setVideoVolume(videoPip.volume);
    setVideoCurrent(videoPip.initialTime);

    const ext = videoPip.entry.extension.toLowerCase();

    const loadPipSource = async () => {
      try {
        if (videoPip.overrideStreamUrl) {
          pipUniversalSessionRef.current = videoPip.overrideStreamSessionId ?? null;
          if (!cancelled) {
            setVideoSrc(videoPip.overrideStreamUrl);
            setVideoLoading(false);
          }
          return;
        }
        const file = await readEntryFile(videoPip.entry);
        if (cancelled) return;
        if (isTranscodeRecommendedVideoExtension(ext)) {
          const streamRes = await requestUniversalVideoStream(
            file,
            videoPip.entry.name,
            abortCtrl.signal
          );
          if (cancelled) {
            releaseUniversalVideoStream(streamRes.sessionId);
            return;
          }
          pipUniversalSessionRef.current = streamRes.sessionId;
          setVideoSrc(streamRes.streamUrl);
          setVideoLoading(false);
          return;
        }
        objectUrl = URL.createObjectURL(file);
        setVideoSrc(objectUrl);
        setVideoLoading(false);
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return;
        setVideoLoading(false);
        onNotify({
          type: 'error',
          title: 'Falha ao carregar vídeo em PiP',
          description: err instanceof Error ? err.message : 'Erro de leitura.',
        });
      }
    };

    void loadPipSource();

    return () => {
      cancelled = true;
      abortCtrl.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (pipUniversalSessionRef.current) {
        releaseUniversalVideoStream(pipUniversalSessionRef.current);
        pipUniversalSessionRef.current = null;
      }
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
      {/* Draggable Floating Music PiP Window — Spotify Mini-Player */}
      {showMusicPip && musicState.activeTrack && (() => {
        const track = musicState.activeTrack;
        const idx = musicState.queue.findIndex((q) => q.path === track.path);

        return (
          <aside
            aria-label="Picture-in-Picture de música"
            onContextMenu={(e) => {
              e.preventDefault();
              setPipCtxMenu({ kind: 'music', x: e.clientX, y: e.clientY });
            }}
            style={{ left: musicDrag.pos.x, top: musicDrag.pos.y }}
            className="fixed z-[60] w-[348px] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 text-slate-900 dark:text-white backdrop-blur-xl shadow-[0_20px_50px_rgba(15,23,42,0.2)] dark:shadow-[0_22px_60px_rgba(0,0,0,0.75)] overflow-hidden select-none"
          >
            {/* Drag Header */}
            <div
              onPointerDown={musicDrag.startDrag}
              className="flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 cursor-grab active:cursor-grabbing"
            >
              <div className="flex items-center gap-2 min-w-0">
                <SpotifyEqBars isPlaying={musicState.isPlaying} />
                <span className="text-[11px] font-semibold text-slate-800 dark:text-white/90 truncate">
                  Miniplayer
                </span>
                {musicState.queue.length > 1 && idx >= 0 && (
                  <span className="text-[10px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {idx + 1}/{musicState.queue.length}
                  </span>
                )}
                {musicState.sleepRemainingSec !== null && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] tabular-nums text-emerald-600 dark:text-[var(--ld-player-accent)] shrink-0">
                    <Clock className="w-2.5 h-2.5" />
                    {formatPlayerTime(musicState.sleepRemainingSec)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void musicControls.toggleSystemPip()}
                  className={`p-1 rounded-full transition-colors ${
                    musicState.systemPipActive
                      ? 'bg-[var(--ld-player-accent)] text-slate-950'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10'
                  }`}
                  title="Janela PiP do navegador (visível fora da aba)"
                  aria-label="PiP do sistema"
                >
                  <MonitorUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => musicControls.setSurfaceMode('dock')}
                  className="p-1 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
                  title="Fixar na barra inferior"
                  aria-label="Fixar na barra inferior"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={musicControls.openInEditor}
                  className="p-1 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
                  title="Expandir player completo"
                  aria-label="Expandir player completo"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                {canMutate && onMoveTrack && (
                  <button
                    type="button"
                    onClick={() => onMoveTrack(track)}
                    className="p-1 rounded-full text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-300 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
                    title="Mover música para outra pasta ou criar nova pasta"
                    aria-label="Mover música para outra pasta"
                  >
                    <FolderInput className="w-3.5 h-3.5" />
                  </button>
                )}
                {canMutate && onDeleteTrack && (
                  <button
                    type="button"
                    onClick={() => onDeleteTrack(track)}
                    className="p-1 rounded-full text-slate-500 dark:text-slate-400 hover:text-red-500 dark:hover:text-red-400 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
                    title="Excluir esta música"
                    aria-label="Excluir música atual"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={musicControls.closePlayer}
                  className="p-1 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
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
                {musicState.activeTrackMeta?.coverDataUrl ? (
                  <img
                    src={musicState.activeTrackMeta.coverDataUrl}
                    alt=""
                    className="w-12 h-12 rounded-md object-cover shadow-md shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-emerald-600 dark:text-[var(--ld-player-accent)] flex items-center justify-center shrink-0 shadow-xs">
                    <Music2 className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={musicControls.openInEditor}
                    className="block w-full text-left text-[13px] font-bold text-slate-900 dark:text-white truncate hover:underline"
                  >
                    {musicState.activeTrackMeta?.title || track.name}
                  </button>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {musicState.activeTrackMeta?.artist || track.parentPath || 'Pasta raiz'}
                  </p>
                </div>
              </div>

              {/* Scrubber */}
              <div className="space-y-0.5">
                <SpotifySlider
                  value={Math.min(musicState.currentTime, musicState.duration || 0)}
                  min={0}
                  max={Math.max(0.1, musicState.duration)}
                  step={0.25}
                  onChange={(val) => musicControls.seekTo(val)}
                  ariaLabel="Progresso da música"
                />
                <div className="flex items-center justify-between text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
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
                    className={`relative p-1.5 rounded-full transition-colors ${
                      musicState.shuffle
                        ? 'text-emerald-600 dark:text-[var(--ld-player-accent)]'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="Ordem aleatória"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    {musicState.shuffle && (
                      <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)]" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={musicControls.toggleLoopTrack}
                    className={`relative p-1.5 rounded-full transition-colors ${
                      musicState.loopTrack
                        ? 'text-emerald-600 dark:text-[var(--ld-player-accent)]'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="Repetir faixa"
                  >
                    <Repeat className="w-3.5 h-3.5" />
                    {musicState.loopTrack && (
                      <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-emerald-600 dark:bg-[var(--ld-player-accent)]" />
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={musicControls.playPrev}
                    className="p-1.5 rounded-full text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors"
                    title="Faixa anterior"
                  >
                    <SkipBack className="w-4 h-4 fill-current" />
                  </button>
                  <button
                    type="button"
                    onClick={musicControls.togglePlay}
                    className="w-9 h-9 rounded-full bg-slate-900 dark:bg-white hover:scale-105 active:scale-95 text-white dark:text-slate-950 flex items-center justify-center shadow-md transition-transform"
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
                    className="p-1.5 rounded-full text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors"
                    title="Próxima faixa"
                  >
                    <SkipForward className="w-4 h-4 fill-current" />
                  </button>
                </div>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={musicControls.toggleAutoPlayNext}
                    className={`px-1.5 py-1 rounded-md text-[10px] font-semibold transition-colors whitespace-nowrap ${
                      musicState.autoPlayNext
                        ? 'text-emerald-600 dark:text-[var(--ld-player-accent)]'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="Reprodução automática da fila"
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    onClick={musicControls.toggleMute}
                    className="p-1.5 rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
                    title={musicState.muted ? 'Ativar som' : 'Silenciar'}
                  >
                    {musicState.muted || musicState.volume === 0 ? (
                      <VolumeX className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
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

      {/* Draggable & Resizable Floating Video PiP Window */}
      {showVideoPip && videoPip && (
        <aside
          aria-label="Picture-in-Picture de vídeo"
          onContextMenu={(e) => {
            e.preventDefault();
            setPipCtxMenu({ kind: 'video', x: e.clientX, y: e.clientY });
          }}
          style={{ left: videoDrag.pos.x, top: videoDrag.pos.y, width: pipVideoWidth }}
          className="fixed z-[60] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-2xl overflow-hidden select-none group/pip"
        >
          {/* Drag Header */}
          <div
            onPointerDown={videoDrag.startDrag}
            className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 cursor-grab active:cursor-grabbing"
          >
            <div className="flex items-center gap-2 min-w-0">
              <PictureInPicture2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                {videoPip.entry.name}
              </span>
              {videoPip.queue.length > 1 && videoIdx >= 0 && (
                <span className="text-[10px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {videoIdx + 1}/{videoPip.queue.length}
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleVideoNativeOsPip()}
                className="p-1 rounded-md text-slate-500 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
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
                className="p-1 rounded-md text-slate-500 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
                title="Voltar ao player completo"
                aria-label="Voltar ao player completo"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              {canMutate && onDeleteVideoPipEntry && (
                <button
                  type="button"
                  onClick={() => onDeleteVideoPipEntry(videoPip.entry)}
                  className="p-1 rounded-md text-slate-500 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 transition-colors"
                  title="Excluir este vídeo"
                  aria-label="Excluir vídeo atual"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onCloseVideoPip}
                className="p-1 rounded-md text-slate-400 hover:text-red-500 dark:hover:text-red-400 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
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
          <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900/95 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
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
                className="flex-1 h-1 accent-blue-600 dark:accent-blue-500 cursor-pointer"
              />
              <span className="text-[10px] tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                {formatPlayerTime(videoCurrent)} / {formatPlayerTime(videoDuration)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={videoPip.queue.length <= 1}
                  onClick={() => handlePipVideoStep(-1, true)}
                  className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 disabled:opacity-35 transition-colors"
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
                  className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 disabled:opacity-35 transition-colors"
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
                      : 'bg-slate-200/80 dark:bg-white/10 text-slate-700 dark:text-slate-300 hover:bg-slate-300/80 dark:hover:bg-white/20'
                  }`}
                  title="Reprodução automática do próximo vídeo"
                >
                  <ListVideo className="w-3.5 h-3.5" />
                  <span>Auto</span>
                </button>

                <button
                  type="button"
                  onClick={() => setVideoMuted((m) => !m)}
                  className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/10 transition-colors"
                  title={videoMuted ? 'Ativar som' : 'Silenciar'}
                >
                  {videoMuted || videoVolume === 0 ? (
                    <VolumeX className="w-3.5 h-3.5 text-red-500 dark:text-red-400" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Edge & Corner Resize Handles for Floating Video PiP */}
          <div
            onPointerDown={(e) => startPipVideoResize('w', e)}
            onDoubleClick={resetPipVideoSize}
            title="Arraste para redimensionar largura (clique duplo para restaurar)"
            className="absolute inset-y-4 left-0 w-2 z-20 cursor-ew-resize touch-none"
          />
          <div
            onPointerDown={(e) => startPipVideoResize('e', e)}
            onDoubleClick={resetPipVideoSize}
            title="Arraste para redimensionar largura (clique duplo para restaurar)"
            className="absolute inset-y-4 right-0 w-2 z-20 cursor-ew-resize touch-none"
          />
          <div
            onPointerDown={(e) => startPipVideoResize('s', e)}
            onDoubleClick={resetPipVideoSize}
            title="Arraste para redimensionar (clique duplo para restaurar)"
            className="absolute inset-x-4 bottom-0 h-2 z-20 cursor-ns-resize touch-none"
          />
          <div
            onPointerDown={(e) => startPipVideoResize('sw', e)}
            onDoubleClick={resetPipVideoSize}
            title="Arraste o canto para redimensionar (clique duplo para restaurar)"
            className="absolute bottom-0 left-0 w-3.5 h-3.5 z-30 cursor-nesw-resize touch-none"
          />
          <div
            onPointerDown={(e) => startPipVideoResize('se', e)}
            onDoubleClick={resetPipVideoSize}
            title="Arraste o canto para redimensionar (clique duplo para restaurar)"
            className="absolute bottom-0 right-0 w-3.5 h-3.5 z-30 cursor-nwse-resize flex items-end justify-end p-0.5 touch-none"
          >
            <span className="w-2 h-2 border-r-2 border-b-2 border-slate-400/80 group-hover/pip:border-blue-400 rounded-br-xs" />
          </div>
        </aside>
      )}
      {/* Floating PiP Right-Click Context Menu */}
      {pipCtxMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            left: Math.min(pipCtxMenu.x, Math.max(12, window.innerWidth - 220)),
            top: Math.min(pipCtxMenu.y, Math.max(12, window.innerHeight - 130)),
          }}
          className="fixed z-[65] w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-1.5 text-xs"
          role="menu"
        >
          {pipCtxMenu.kind === 'music' && musicState.activeTrack ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setPipCtxMenu(null);
                  musicControls.openInEditor();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Maximize2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Expandir reprodutor</span>
              </button>
              {canMutate && onMoveTrack && (
                <button
                  type="button"
                  onClick={() => {
                    const target = musicState.activeTrack;
                    setPipCtxMenu(null);
                    if (target) onMoveTrack(target);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <FolderInput className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Mover p/ pasta / criar pasta</span>
                </button>
              )}
              {canMutate && onDeleteTrack && (
                <button
                  type="button"
                  onClick={() => {
                    const target = musicState.activeTrack;
                    setPipCtxMenu(null);
                    if (target) onDeleteTrack(target);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir música</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPipCtxMenu(null);
                  musicControls.closePlayer();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-3.5 h-3.5" />
                <span>Fechar player</span>
              </button>
            </>
          ) : pipCtxMenu.kind === 'video' && videoPip ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setPipCtxMenu(null);
                  onExpandVideoPip({
                    entry: videoPip.entry,
                    currentTime: pipVideoRef.current?.currentTime ?? videoCurrent,
                    isPlaying: pipVideoRef.current ? !pipVideoRef.current.paused : videoPlaying,
                  });
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Maximize2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Voltar ao player completo</span>
              </button>
              {canMutate && onDeleteVideoPipEntry && (
                <button
                  type="button"
                  onClick={() => {
                    const target = videoPip.entry;
                    setPipCtxMenu(null);
                    onDeleteVideoPipEntry(target);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-medium"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir vídeo</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setPipCtxMenu(null);
                  onCloseVideoPip();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-3.5 h-3.5" />
                <span>Fechar PiP de vídeo</span>
              </button>
            </>
          ) : null}
        </div>
      )}
    </>
  );
}
