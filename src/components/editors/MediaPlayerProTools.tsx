import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Bookmark,
  BookmarkPlus,
  Captions,
  Flame,
  Heart,
  History,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { readEntryFile } from '../../services/fileSystem';
import type { LocalEntry } from '../../types/files';
import { formatMediaTime } from './mediaViewerHelpers';

// ============================================================================
// 1. REAL WAVEFORM PEAK EXTRACTOR & SILENCE DETECTOR
// ============================================================================

export interface WaveformAnalysis {
  peaks: number[];
  firstSoundSec: number;
  lastSoundSec: number;
  durationSec: number;
}

const waveformCache = new Map<string, WaveformAnalysis>();

export async function analyzeTrackWaveform(
  entry: LocalEntry,
  barCount = 84
): Promise<WaveformAnalysis | null> {
  const cacheKey = `${entry.path}:${entry.size}:${entry.lastModified}:${barCount}`;
  const existing = waveformCache.get(cacheKey);
  if (existing) return existing;

  if (typeof window === 'undefined') return null;
  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtxCtor) return null;

  // Skip decoding huge > 80MB raw audio files for waveform preview
  if (entry.size > 80 * 1024 * 1024) return null;

  let ctx: AudioContext | null = null;
  try {
    const file = await readEntryFile(entry);
    const buf = await file.arrayBuffer();
    ctx = new AudioCtxCtor();
    const audioBuffer = await ctx.decodeAudioData(buf.slice(0));
    const channelData = audioBuffer.getChannelData(0);
    const totalSamples = channelData.length;
    const sampleRate = audioBuffer.sampleRate || 44100;
    const durationSec = audioBuffer.duration || totalSamples / sampleRate;

    if (totalSamples === 0) return null;

    const samplesPerBar = Math.max(1, Math.floor(totalSamples / barCount));
    const rawPeaks: number[] = [];
    let maxPeak = 0.01;

    for (let i = 0; i < barCount; i++) {
      const start = i * samplesPerBar;
      const end = Math.min(totalSamples, start + samplesPerBar);
      let sumSq = 0;
      let count = 0;
      // Stride sampling for fast decoding even on long tracks
      const step = Math.max(1, Math.floor((end - start) / 256));
      for (let j = start; j < end; j += step) {
        const s = channelData[j];
        sumSq += s * s;
        count++;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      rawPeaks.push(rms);
      if (rms > maxPeak) maxPeak = rms;
    }

    const peaks = rawPeaks.map((p) =>
      Math.max(0.12, Math.min(1, Math.pow(p / maxPeak, 0.75)))
    );

    // Detect leading and trailing silence threshold (RMS < 3.5% of maxPeak)
    const silenceThreshold = maxPeak * 0.035;
    let firstSoundBar = 0;
    while (
      firstSoundBar < rawPeaks.length - 1 &&
      rawPeaks[firstSoundBar] < silenceThreshold
    ) {
      firstSoundBar++;
    }
    let lastSoundBar = rawPeaks.length - 1;
    while (
      lastSoundBar > firstSoundBar &&
      rawPeaks[lastSoundBar] < silenceThreshold
    ) {
      lastSoundBar--;
    }

    const analysis: WaveformAnalysis = {
      peaks,
      firstSoundSec: Math.max(0, (firstSoundBar / barCount) * durationSec),
      lastSoundSec: Math.min(
        durationSec,
        ((lastSoundBar + 1) / barCount) * durationSec
      ),
      durationSec,
    };
    waveformCache.set(cacheKey, analysis);
    return analysis;
  } catch {
    return null;
  } finally {
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }
}

export interface AudioWaveformScrubberProps {
  entry: LocalEntry | null;
  currentTime: number;
  duration: number;
  onSeek: (sec: number) => void;
  skipSilenceEnabled?: boolean;
  className?: string;
}

export function AudioWaveformScrubber({
  entry,
  currentTime,
  duration,
  onSeek,
  skipSilenceEnabled = false,
  className = '',
}: AudioWaveformScrubberProps) {
  const [analysis, setAnalysis] = useState<WaveformAnalysis | null>(null);
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastSilenceSkipTrackRef = useRef<string | null>(null);

  useEffect(() => {
    if (!entry) {
      setAnalysis(null);
      return;
    }
    let cancelled = false;
    void analyzeTrackWaveform(entry, 80).then((res) => {
      if (!cancelled) setAnalysis(res);
    });
    return () => {
      cancelled = true;
    };
  }, [entry]);

  // Automatic Skip Silence for leading and trailing silence
  useEffect(() => {
    if (!skipSilenceEnabled || !analysis || !entry || duration <= 5) return;
    if (
      analysis.firstSoundSec > 0.8 &&
      currentTime < analysis.firstSoundSec - 0.25 &&
      lastSilenceSkipTrackRef.current !== `${entry.path}:start`
    ) {
      lastSilenceSkipTrackRef.current = `${entry.path}:start`;
      onSeek(analysis.firstSoundSec);
    } else if (
      analysis.lastSoundSec < duration - 1.2 &&
      currentTime > analysis.lastSoundSec + 0.2 &&
      currentTime < duration - 0.4 &&
      lastSilenceSkipTrackRef.current !== `${entry.path}:end`
    ) {
      lastSilenceSkipTrackRef.current = `${entry.path}:end`;
      onSeek(Math.max(0, duration - 0.15));
    }
  }, [analysis, currentTime, duration, entry, onSeek, skipSilenceEnabled]);

  const safeDur = duration > 0 ? duration : analysis?.durationSec || 0.1;
  const progressPct = Math.max(0, Math.min(100, (currentTime / safeDur) * 100));

  const bars = useMemo(() => {
    if (analysis && analysis.peaks.length > 0) return analysis.peaks;
    // Clean deterministic fallback bars while decoding
    const seed = entry?.name || 'track';
    return Array.from({ length: 80 }, (_, idx) => {
      const code = seed.charCodeAt(idx % seed.length) || 65;
      const wave = Math.sin(idx * 0.34 + code) * 0.32 + 0.52;
      return Math.max(0.16, Math.min(0.95, wave));
    });
  }, [analysis, entry?.name]);

  const handlePointerSeek = (clientX: number) => {
    const el = containerRef.current;
    if (!el || safeDur <= 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeDur);
  };

  return (
    <div
      ref={containerRef}
      onClick={(e) => handlePointerSeek(e.clientX)}
      onMouseMove={(e) => {
        const el = containerRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const ratio = Math.max(
          0,
          Math.min(1, (e.clientX - rect.left) / rect.width)
        );
        setHoverPct(ratio * 100);
      }}
      onMouseLeave={() => setHoverPct(null)}
      className={`relative h-9 flex items-end gap-[2px] px-1 py-1 rounded-lg bg-slate-100/90 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10 cursor-pointer select-none group/wave ${className}`}
      role="slider"
      aria-label="Forma de onda interativa da música"
      aria-valuemin={0}
      aria-valuemax={Math.round(safeDur)}
      aria-valuenow={Math.round(currentTime)}
    >
      {bars.map((peak, idx) => {
        const barPct = ((idx + 0.5) / bars.length) * 100;
        const isPlayed = barPct <= progressPct;
        const isHovered = hoverPct !== null && barPct <= hoverPct;
        return (
          <span
            key={idx}
            style={{ height: `${Math.round(peak * 100)}%` }}
            className={`flex-1 min-w-[2px] rounded-full transition-colors duration-100 ${
              isPlayed
                ? 'bg-emerald-600 dark:bg-[var(--ld-player-accent)]'
                : isHovered
                  ? 'bg-emerald-400/70 dark:bg-emerald-400/50'
                  : 'bg-slate-300 dark:bg-white/20'
            }`}
          />
        );
      })}

      {hoverPct !== null && safeDur > 0 && (
        <div
          style={{ left: `${Math.max(6, Math.min(94, hoverPct))}%` }}
          className="pointer-events-none absolute -top-6 -translate-x-1/2 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] tabular-nums shadow"
        >
          {formatMediaTime((hoverPct / 100) * safeDur)}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. LIKED TRACKS (❤️) & PLAY COUNTS STORAGE HOOK
// ============================================================================

const LIKED_AUDIO_STORAGE_KEY = 'localdrive_liked_audio_paths_v1';
const AUDIO_PLAY_STATS_KEY = 'localdrive_audio_play_stats_v1';

export interface AudioPlayStat {
  count: number;
  lastPlayedAt: number;
}

export type AudioSmartFilterId = 'all' | 'liked' | 'most-played' | 'recent';

export function loadLikedAudioPaths(): Set<string> {
  try {
    const raw = localStorage.getItem(LIKED_AUDIO_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function saveLikedAudioPaths(set: Set<string>): void {
  try {
    localStorage.setItem(LIKED_AUDIO_STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // Ignore storage error
  }
  notifyMusicStatsChanged();
}

export function loadAudioPlayStats(): Record<string, AudioPlayStat> {
  try {
    const raw = localStorage.getItem(AUDIO_PLAY_STATS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function recordAudioTrackPlay(path: string): Record<string, AudioPlayStat> {
  const current = loadAudioPlayStats();
  const prev = current[path];
  const next: Record<string, AudioPlayStat> = {
    ...current,
    [path]: {
      count: (prev?.count ?? 0) + 1,
      lastPlayedAt: Date.now(),
    },
  };
  try {
    localStorage.setItem(AUDIO_PLAY_STATS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  notifyMusicStatsChanged();
  return next;
}

/** Fired whenever plays or likes change so every view stays in sync. */
export const MUSIC_STATS_EVENT = 'localdrive:music-stats-changed';

function notifyMusicStatsChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(MUSIC_STATS_EVENT));
}

/**
 * Likes and play counts. Plays are recorded by the music engine (after 30 s
 * or half the track); this hook only reads them and stays in sync.
 */
export function useAudioFavoritesAndStats() {
  const [likedPaths, setLikedPaths] = useState<Set<string>>(() =>
    loadLikedAudioPaths()
  );
  const [playStats, setPlayStats] = useState<Record<string, AudioPlayStat>>(() =>
    loadAudioPlayStats()
  );

  useEffect(() => {
    const sync = () => {
      setLikedPaths(loadLikedAudioPaths());
      setPlayStats(loadAudioPlayStats());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LIKED_AUDIO_STORAGE_KEY || e.key === AUDIO_PLAY_STATS_KEY) sync();
    };
    window.addEventListener(MUSIC_STATS_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(MUSIC_STATS_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const toggleLikeTrack = useCallback((path: string) => {
    const next = loadLikedAudioPaths();
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setLikedPaths(next);
    saveLikedAudioPaths(next);
  }, []);

  const isTrackLiked = useCallback(
    (path?: string | null) => Boolean(path && likedPaths.has(path)),
    [likedPaths]
  );

  return {
    likedPaths,
    playStats,
    toggleLikeTrack,
    isTrackLiked,
  };
}

// ============================================================================
// 3. STUDIO DSP & CROSSFADE / AUTO-GAIN SETTINGS
// ============================================================================

export type StudioDspModeId =
  | 'normal'
  | 'nightcore'
  | 'slowed'
  | 'spatial8d'
  | 'subbass';

export interface MusicStudioDspSettings {
  normalizerEnabled: boolean;
  crossfadeSec: number; // 0, 2, 4, 6
  skipSilenceEnabled: boolean;
  bassBoostDb: number; // 0, 4, 8, 12
  spatial8dEnabled: boolean;
  preservePitch: boolean;
  mode: StudioDspModeId;
  /** Level tracks with the ReplayGain stored in their tags. */
  replayGainEnabled: boolean;
}

const DSP_STORAGE_KEY = 'localdrive_music_studio_dsp_v1';

export const DEFAULT_STUDIO_DSP: MusicStudioDspSettings = {
  normalizerEnabled: false,
  crossfadeSec: 0,
  skipSilenceEnabled: false,
  bassBoostDb: 0,
  spatial8dEnabled: false,
  preservePitch: true,
  mode: 'normal',
  replayGainEnabled: true,
};

export function loadStudioDspSettings(): MusicStudioDspSettings {
  try {
    const raw = localStorage.getItem(DSP_STORAGE_KEY);
    if (!raw) return DEFAULT_STUDIO_DSP;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_STUDIO_DSP,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return DEFAULT_STUDIO_DSP;
  }
}

export function saveStudioDspSettings(settings: MusicStudioDspSettings): void {
  try {
    localStorage.setItem(DSP_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

export interface MusicStudioDspBarProps {
  dsp: MusicStudioDspSettings;
  onChangeDsp: (next: MusicStudioDspSettings) => void;
  onChangePlaybackRate?: (rate: number) => void;
}

export function MusicStudioDspBar({
  dsp,
  onChangeDsp,
  onChangePlaybackRate,
}: MusicStudioDspBarProps) {
  const applyPresetMode = (mode: StudioDspModeId) => {
    if (mode === 'normal') {
      onChangeDsp({
        ...dsp,
        mode: 'normal',
        bassBoostDb: 0,
        spatial8dEnabled: false,
        preservePitch: true,
      });
      onChangePlaybackRate?.(1);
    } else if (mode === 'nightcore') {
      onChangeDsp({
        ...dsp,
        mode: 'nightcore',
        bassBoostDb: 3,
        spatial8dEnabled: false,
        preservePitch: false,
      });
      onChangePlaybackRate?.(1.2);
    } else if (mode === 'slowed') {
      onChangeDsp({
        ...dsp,
        mode: 'slowed',
        bassBoostDb: 6,
        spatial8dEnabled: false,
        preservePitch: false,
      });
      onChangePlaybackRate?.(0.85);
    } else if (mode === 'spatial8d') {
      onChangeDsp({
        ...dsp,
        mode: 'spatial8d',
        bassBoostDb: 4,
        spatial8dEnabled: true,
        preservePitch: true,
      });
      onChangePlaybackRate?.(1);
    } else if (mode === 'subbass') {
      onChangeDsp({
        ...dsp,
        mode: 'subbass',
        bassBoostDb: 9,
        spatial8dEnabled: false,
        preservePitch: true,
      });
    }
  };

  return (
    <div className="px-3 py-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-100/80 dark:bg-white/[0.03] flex flex-wrap items-center justify-between gap-2 text-[11px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200 mr-1">
          <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          Estúdio DSP:
        </span>
        {(
          [
            { id: 'normal', label: 'Original' },
            { id: 'subbass', label: 'Sub-Bass+' },
            { id: 'spatial8d', label: '8D espacial' },
            { id: 'nightcore', label: 'Nightcore' },
            { id: 'slowed', label: 'Slowed' },
          ] as { id: StudioDspModeId; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => applyPresetMode(item.id)}
            className={`px-2 py-0.5 rounded-md font-medium transition-colors whitespace-nowrap ${
              dsp.mode === item.id
                ? 'bg-emerald-600 text-white'
                : 'bg-white dark:bg-white/10 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/15'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() =>
            onChangeDsp({ ...dsp, normalizerEnabled: !dsp.normalizerEnabled })
          }
          className={`px-2 py-0.5 rounded-md font-medium transition-colors whitespace-nowrap ${
            dsp.normalizerEnabled
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/15'
          }`}
          title="Normaliza automaticamente o volume entre músicas baixas e altas"
        >
          Auto-Gain {dsp.normalizerEnabled ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          onClick={() => onChangeDsp({ ...dsp, replayGainEnabled: !dsp.replayGainEnabled })}
          aria-pressed={dsp.replayGainEnabled}
          className={`px-2 py-0.5 rounded-md font-medium transition-colors whitespace-nowrap ${
            dsp.replayGainEnabled
              ? 'bg-blue-600 text-white'
              : 'bg-white dark:bg-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/15'
          }`}
          title="Usa o ajuste de volume (ReplayGain) gravado nas tags de cada música"
        >
          ReplayGain {dsp.replayGainEnabled ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          onClick={() => {
            const steps = [0, 2, 4, 6];
            const idx = steps.indexOf(dsp.crossfadeSec);
            const next = steps[(idx + 1) % steps.length];
            onChangeDsp({ ...dsp, crossfadeSec: next });
          }}
          className={`px-2 py-0.5 rounded-md font-medium tabular-nums transition-colors whitespace-nowrap ${
            dsp.crossfadeSec > 0
              ? 'bg-violet-600 text-white'
              : 'bg-white dark:bg-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/15'
          }`}
          title="Transição suave (Crossfade) ao trocar de faixa"
        >
          Crossfade {dsp.crossfadeSec > 0 ? `${dsp.crossfadeSec}s` : 'OFF'}
        </button>

        <button
          type="button"
          onClick={() =>
            onChangeDsp({
              ...dsp,
              skipSilenceEnabled: !dsp.skipSilenceEnabled,
            })
          }
          className={`px-2 py-0.5 rounded-md font-medium transition-colors whitespace-nowrap ${
            dsp.skipSilenceEnabled
              ? 'bg-amber-600 text-white'
              : 'bg-white dark:bg-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-white/15'
          }`}
          title="Pula automaticamente o silêncio inicial e final da faixa"
        >
          Pular Silêncio {dsp.skipSilenceEnabled ? 'ON' : 'OFF'}
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// 4. SMART AUDIO FILTER CHIPS (TODAS / CURTIDAS / MAIS TOCADAS / RECENTES)
// ============================================================================

export function AudioSmartFilterChips({
  activeFilter,
  onSelectFilter,
  likedCount,
}: {
  activeFilter: AudioSmartFilterId;
  onSelectFilter: (next: AudioSmartFilterId) => void;
  likedCount: number;
}) {
  const items: { id: AudioSmartFilterId; label: string; icon?: typeof Heart }[] = [
    { id: 'all', label: 'Todas' },
    { id: 'liked', label: `Curtidas (${likedCount})`, icon: Heart },
    { id: 'most-played', label: 'Mais tocadas', icon: Flame },
    { id: 'recent', label: 'Recentes', icon: History },
  ];

  return (
    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-1">
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeFilter === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectFilter(item.id)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-200/70 dark:bg-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-300/70 dark:hover:bg-white/15'
            }`}
          >
            {Icon && <Icon className="w-3 h-3" />}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ============================================================================
// 5. VIDEO CHAPTERS / TIMESTAMP BOOKMARKS & SUBTITLE SYNC/STYLE
// ============================================================================

export interface VideoChapterBookmark {
  id: string;
  timeSec: number;
  label: string;
}

const VIDEO_BOOKMARKS_KEY = 'localdrive_video_bookmarks_v1';

export function loadVideoBookmarksMap(): Record<string, VideoChapterBookmark[]> {
  try {
    const raw = localStorage.getItem(VIDEO_BOOKMARKS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveVideoBookmarksForPath(
  path: string,
  bookmarks: VideoChapterBookmark[]
): void {
  const all = loadVideoBookmarksMap();
  all[path] = bookmarks;
  try {
    localStorage.setItem(VIDEO_BOOKMARKS_KEY, JSON.stringify(all));
  } catch {
    // Ignore
  }
}

export function useVideoBookmarks(videoPath: string) {
  const [bookmarks, setBookmarks] = useState<VideoChapterBookmark[]>([]);

  useEffect(() => {
    const map = loadVideoBookmarksMap();
    setBookmarks(map[videoPath] ?? []);
  }, [videoPath]);

  const addBookmark = useCallback(
    (timeSec: number, rawLabel?: string) => {
      const label =
        (rawLabel || '').trim() || `Marcador ${formatMediaTime(timeSec)}`;
      setBookmarks((prev) => {
        const next = [
          ...prev,
          {
            id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timeSec: Math.max(0, Math.round(timeSec * 10) / 10),
            label,
          },
        ].sort((a, b) => a.timeSec - b.timeSec);
        saveVideoBookmarksForPath(videoPath, next);
        return next;
      });
    },
    [videoPath]
  );

  const removeBookmark = useCallback(
    (id: string) => {
      setBookmarks((prev) => {
        const next = prev.filter((b) => b.id !== id);
        saveVideoBookmarksForPath(videoPath, next);
        return next;
      });
    },
    [videoPath]
  );

  return {
    bookmarks,
    addBookmark,
    removeBookmark,
  };
}

export interface SubtitleAppearanceSettings {
  delaySec: number; // -10 to +10
  fontSize: 'sm' | 'md' | 'lg';
  textColor: 'white' | 'yellow' | 'cyan';
  bgMode: 'dark' | 'translucent' | 'none';
}

export const DEFAULT_SUBTITLE_APPEARANCE: SubtitleAppearanceSettings = {
  delaySec: 0,
  fontSize: 'md',
  textColor: 'white',
  bgMode: 'dark',
};

export interface VideoProControlsDrawerProps {
  currentTime: number;
  bookmarks: VideoChapterBookmark[];
  onAddBookmark: (timeSec: number, label: string) => void;
  onRemoveBookmark: (id: string) => void;
  onSeekTo: (timeSec: number) => void;
  subtitleSettings: SubtitleAppearanceSettings;
  onChangeSubtitleSettings: (next: SubtitleAppearanceSettings) => void;
  hasSubtitles: boolean;
  abLoopA: number | null;
  abLoopB: number | null;
  exportingAbClip: boolean;
  onExportAbLoopClip?: () => void;
}

export function VideoProControlsDrawer({
  currentTime,
  bookmarks,
  onAddBookmark,
  onRemoveBookmark,
  onSeekTo,
  subtitleSettings,
  onChangeSubtitleSettings,
  hasSubtitles,
  abLoopA,
  abLoopB,
  exportingAbClip,
  onExportAbLoopClip,
}: VideoProControlsDrawerProps) {
  const [newLabel, setNewLabel] = useState('');

  return (
    <div className="w-full max-w-6xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-xs space-y-3 text-xs">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Video Chapters / Timestamp Bookmarks */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <Bookmark className="w-3.5 h-3.5 text-amber-500" />
              Capítulos & Marcadores ({bookmarks.length})
            </span>
            {abLoopA !== null && abLoopB !== null && onExportAbLoopClip && (
              <button
                type="button"
                disabled={exportingAbClip}
                onClick={onExportAbLoopClip}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-medium transition-colors"
                title="Salva o trecho do loop A-B diretamente na pasta atual"
              >
                <Scissors className="w-3 h-3" />
                <span>
                  {exportingAbClip
                    ? 'Exportando trecho A-B...'
                    : `Exportar Clipe A-B (${formatMediaTime(abLoopA)}–${formatMediaTime(abLoopB)})`}
                </span>
              </button>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onAddBookmark(currentTime, newLabel);
              setNewLabel('');
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder={`Nome do capítulo em ${formatMediaTime(currentTime)}...`}
              className="flex-1 h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <button
              type="button"
              onClick={() => {
                onAddBookmark(currentTime, newLabel);
                setNewLabel('');
              }}
              className="inline-flex items-center gap-1 px-2.5 h-7 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium whitespace-nowrap"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Marcar ({formatMediaTime(currentTime)})</span>
            </button>
          </form>

          {bookmarks.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 max-h-28 overflow-y-auto pt-0.5">
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/80 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => onSeekTo(bm.timeSec)}
                    className="inline-flex items-center gap-1.5 hover:underline"
                  >
                    <span className="font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                      {formatMediaTime(bm.timeSec)}
                    </span>
                    <span className="truncate max-w-[150px]">{bm.label}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveBookmark(bm.id)}
                    className="p-0.5 text-amber-600/70 hover:text-red-600 dark:text-amber-400/70 dark:hover:text-red-400"
                    title="Remover marcador"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              Marque pontos importantes do vídeo para pular diretamente para eles na linha do tempo.
            </p>
          )}
        </div>

        {/* Subtitle Sync Delay (+/- 0.5s) & Visual Styling */}
        <div className="space-y-2 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-2 lg:pt-0 lg:pl-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <Captions className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              Sincronia & estilo de legenda
            </span>
            <span className="text-[11px] text-slate-400 tabular-nums">
              Atalhos: G (-0.5s) / H (+0.5s)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Atraso/avanço:
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeSubtitleSettings({
                  ...subtitleSettings,
                  delaySec: Math.round((subtitleSettings.delaySec - 0.5) * 10) / 10,
                })
              }
              className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-mono text-[11px]"
            >
              -0.5s
            </button>
            <span className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold tabular-nums text-[11px]">
              {subtitleSettings.delaySec > 0
                ? `+${subtitleSettings.delaySec.toFixed(1)}s`
                : `${subtitleSettings.delaySec.toFixed(1)}s`}
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeSubtitleSettings({
                  ...subtitleSettings,
                  delaySec: Math.round((subtitleSettings.delaySec + 0.5) * 10) / 10,
                })
              }
              className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-mono text-[11px]"
            >
              +0.5s
            </button>
            {subtitleSettings.delaySec !== 0 && (
              <button
                type="button"
                onClick={() =>
                  onChangeSubtitleSettings({
                    ...subtitleSettings,
                    delaySec: 0,
                  })
                }
                className="px-2 py-0.5 rounded text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                Zerar
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-500">Tamanho:</span>
              {(['sm', 'md', 'lg'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() =>
                    onChangeSubtitleSettings({ ...subtitleSettings, fontSize: sz })
                  }
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                    subtitleSettings.fontSize === sz
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {sz === 'sm' ? 'P' : sz === 'md' ? 'M' : 'G'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-500">Cor:</span>
              {(
                [
                  { id: 'white', label: 'Branca' },
                  { id: 'yellow', label: 'Amarela' },
                  { id: 'cyan', label: 'Ciano' },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() =>
                    onChangeSubtitleSettings({
                      ...subtitleSettings,
                      textColor: c.id,
                    })
                  }
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                    subtitleSettings.textColor === c.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              <span className="text-[11px] text-slate-500">Fundo:</span>
              {(
                [
                  { id: 'dark', label: 'Escuro' },
                  { id: 'translucent', label: 'Suave' },
                  { id: 'none', label: 'Sombra' },
                ] as const
              ).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() =>
                    onChangeSubtitleSettings({
                      ...subtitleSettings,
                      bgMode: b.id,
                    })
                  }
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                    subtitleSettings.bgMode === b.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>

          {!hasSubtitles && (
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              Carregue um arquivo .SRT ou .VTT no botão “Legenda” para usar a sincronia fina.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
