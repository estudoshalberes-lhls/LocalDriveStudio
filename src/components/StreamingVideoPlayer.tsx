import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Captions,
  Check,
  Gauge,
  Layers,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
  Sparkles,
  Tv,
  Film,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { LocalEntry, MediaResumeRecord } from '../types/files';
import { readEntryAsArrayBuffer, readEntryFile } from '../services/fileSystem';
import { getDriveStreamUrl } from '../services/driveStreamService';
import {
  releaseUniversalVideoStream,
  requestUniversalVideoStream,
} from '../services/serverApi';
import {
  decodeSubtitleBytes,
  findActiveSubtitleCue,
  isSubtitleExtension,
  matchSubtitlesForVideo,
  parseSubtitleText,
  type SubtitleCue,
} from '../utils/subtitles';
import {
  formatEpisodeCode,
  formatSeasonGroupLabel,
  formatVideoKindLabel,
  WATCHED_RATIO,
  type SeriesGroup,
  type VideoItem,
} from '../utils/videoLibrary';
import { GridVideoThumbnail } from './FileExplorerItem';

export interface StreamingVideoPlayerProps {
  item: VideoItem;
  entry: LocalEntry;
  show: SeriesGroup | null;
  nextEpisode: VideoItem | null;
  workspaceKey: string;
  allWorkspaceFiles: LocalEntry[];
  entryByPath: Map<string, LocalEntry>;
  resumeRecord?: MediaResumeRecord;
  startFromBeginning?: boolean;
  onSelectVideo: (item: VideoItem) => void;
  onSaveMediaResume: (
    payload: MediaResumeRecord | { path: string; remove: true }
  ) => void;
  onSetWatched: (path: string, watched: boolean) => void;
  onBack: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function StreamingVideoPlayer({
  item,
  entry,
  show,
  nextEpisode,
  workspaceKey,
  allWorkspaceFiles,
  entryByPath,
  resumeRecord,
  startFromBeginning = false,
  onSelectVideo,
  onSaveMediaResume,
  onSetWatched,
  onBack,
}: StreamingVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideHudTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);
  const markedWatchedRef = useRef<boolean>(item.watched);
  const streamSessionIdRef = useRef<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const appliedInitialSeekRef = useRef<boolean>(false);
  const usingTranscodeRef = useRef<boolean>(false);
  const lastNonZeroVolumeRef = useRef<number>(1);
  const playbackPosRef = useRef<{ currentTime: number; duration: number }>({
    currentTime: 0,
    duration: item.duration || 0,
  });
  const latestEntryRef = useRef<LocalEntry>(entry);
  latestEntryRef.current = entry;
  const latestItemRef = useRef<VideoItem>(item);
  latestItemRef.current = item;
  const latestShowRef = useRef<SeriesGroup | null>(show);
  latestShowRef.current = show;
  const latestStartFromBeginningRef = useRef<boolean>(startFromBeginning);
  latestStartFromBeginningRef.current = startFromBeginning;
  const latestResumeRecordRef = useRef<MediaResumeRecord | undefined>(resumeRecord);
  latestResumeRecordRef.current = resumeRecord;
  const latestOnSaveResumeRef = useRef(onSaveMediaResume);
  latestOnSaveResumeRef.current = onSaveMediaResume;
  const latestOnSetWatchedRef = useRef(onSetWatched);
  latestOnSetWatchedRef.current = onSetWatched;

  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [usingTranscode, setUsingTranscode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(item.duration || 0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);

  // Overlays inside player
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [drawerSeason, setDrawerSeason] = useState<number>(
    item.episode?.season ?? show?.seasons[0]?.season ?? 1
  );
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [ccMenuOpen, setCcMenuOpen] = useState(false);

  // Subtitles
  const [selectedSubPath, setSelectedSubPath] = useState<string | null>(null);
  const [subCues, setSubCues] = useState<SubtitleCue[]>([]);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const [dismissedNextPrompt, setDismissedNextPrompt] = useState(false);

  // Discover sibling subtitle files in the same folder
  const subtitleOptions = useMemo(() => {
    const sameFolderSubs = allWorkspaceFiles.filter(
      (f) =>
        f.kind === 'file' &&
        f.parentPath === entry.parentPath &&
        isSubtitleExtension(f.extension)
    );
    return matchSubtitlesForVideo(entry.name, sameFolderSubs);
  }, [allWorkspaceFiles, entry.name, entry.parentPath]);

  const activeCue = useMemo(
    () => (subCues.length > 0 ? findActiveSubtitleCue(subCues, currentTime) : null),
    [subCues, currentTime]
  );

  const cleanupMediaSource = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (streamSessionIdRef.current) {
      releaseUniversalVideoStream(streamSessionIdRef.current);
      streamSessionIdRef.current = null;
    }
  }, []);

  // Load video source ONLY when entry.path actually changes (never on resume/watched metadata updates!)
  const usingDriveStreamRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    cleanupMediaSource();
    appliedInitialSeekRef.current = false;
    usingTranscodeRef.current = false;
    usingDriveStreamRef.current = false;
    markedWatchedRef.current = latestItemRef.current.watched;
    playbackPosRef.current = {
      currentTime: 0,
      duration: latestItemRef.current.duration || 0,
    };
    setLoading(true);
    setError(null);
    setUsingTranscode(false);
    setVideoSrc(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(latestItemRef.current.duration || 0);
    setNextCountdown(null);
    setDismissedNextPrompt(false);
    setDrawerSeason(
      latestItemRef.current.episode?.season ??
        latestShowRef.current?.seasons[0]?.season ??
        1
    );

    const activeEntry = latestEntryRef.current;
    const driveStreamUrl =
      !activeEntry.fallbackFile && activeEntry.driveFileId
        ? getDriveStreamUrl(activeEntry.driveFileId, activeEntry.name)
        : null;

    if (driveStreamUrl) {
      usingDriveStreamRef.current = true;
      setVideoSrc(driveStreamUrl);
      return () => {
        cancelled = true;
        cleanupMediaSource();
      };
    }

    void (async () => {
      try {
        const file = await readEntryFile(activeEntry);
        if (cancelled) return;
        const url = URL.createObjectURL(file);
        objectUrlRef.current = url;
        setVideoSrc(url);
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Não foi possível ler este vídeo no disco.'
        );
      }
    })();

    return () => {
      cancelled = true;
      cleanupMediaSource();
    };
  }, [cleanupMediaSource, entry.path]);

  // Auto-select best matching subtitle (Portuguese first) ONLY when switching videos
  const subtitleOptionsRef = useRef(subtitleOptions);
  subtitleOptionsRef.current = subtitleOptions;
  useEffect(() => {
    const first = subtitleOptionsRef.current[0]?.entry.path ?? null;
    setSelectedSubPath(first);
  }, [entry.path]);

  // Load selected subtitle cues (keyed on selectedSubPath, not transient array refs)
  useEffect(() => {
    if (!selectedSubPath) {
      setSubCues([]);
      return;
    }
    const subEntry = subtitleOptionsRef.current.find(
      (s) => s.entry.path === selectedSubPath
    )?.entry;
    if (!subEntry) {
      setSubCues([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const buf = await readEntryAsArrayBuffer(subEntry);
        if (cancelled) return;
        const { text } = decodeSubtitleBytes(new Uint8Array(buf));
        setSubCues(parseSubtitleText(text, subEntry.extension));
      } catch {
        if (!cancelled) setSubCues([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedSubPath]);

  // Fallback to localhost FFmpeg transcode stream when native browser decoding fails
  const startServerTranscode = useCallback(async () => {
    if (usingTranscodeRef.current) {
      setLoading(false);
      setError(
        'Não foi possível reproduzir este formato de vídeo. Tente converter para MP4.'
      );
      return;
    }
    usingTranscodeRef.current = true;
    setUsingTranscode(true);
    setLoading(true);
    setError(null);
    const activeEntry = latestEntryRef.current;
    const requestedPath = activeEntry.path;
    try {
      const file = await readEntryFile(activeEntry);
      if (latestEntryRef.current.path !== requestedPath) return;
      const result = await requestUniversalVideoStream(file, activeEntry.name);
      if (latestEntryRef.current.path !== requestedPath) {
        releaseUniversalVideoStream(result.sessionId);
        return;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      streamSessionIdRef.current = result.sessionId;
      setVideoSrc(result.streamUrl);
    } catch {
      if (latestEntryRef.current.path !== requestedPath) return;
      setLoading(false);
      setError(
        'O navegador não conseguiu decodificar este vídeo (codec não suportado nativamente).'
      );
    }
  }, []);

  // Auto-hide Netflix HUD after 3s of inactivity during playback
  const revealHud = useCallback(() => {
    setHudVisible(true);
    if (hideHudTimerRef.current) {
      window.clearTimeout(hideHudTimerRef.current);
      hideHudTimerRef.current = null;
    }
    if (isPlaying && !episodesOpen && !speedMenuOpen && !ccMenuOpen) {
      hideHudTimerRef.current = window.setTimeout(() => {
        setHudVisible(false);
      }, 3000);
    }
  }, [ccMenuOpen, episodesOpen, isPlaying, speedMenuOpen]);

  useEffect(() => {
    revealHud();
    return () => {
      if (hideHudTimerRef.current) window.clearTimeout(hideHudTimerRef.current);
    };
  }, [revealHud]);

  // Sync fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      setIsPlaying(true);
      void v.play().catch(() => {
        setIsPlaying(false);
      });
    } else {
      v.pause();
      setIsPlaying(false);
      setHudVisible(true);
    }
  }, []);

  const seekBy = useCallback((deltaSec: number) => {
    const v = videoRef.current;
    if (!v) return;
    const max = Number.isFinite(v.duration) ? v.duration : duration;
    const target = Math.max(0, Math.min(max || 0, v.currentTime + deltaSec));
    v.currentTime = target;
    setCurrentTime(target);
    playbackPosRef.current = { currentTime: target, duration: max || 0 };
    if (max > 0 && max - target > 15) {
      setNextCountdown(null);
    }
    revealHud();
  }, [duration, revealHud]);

  const seekTo = useCallback((sec: number) => {
    const v = videoRef.current;
    if (!v) return;
    const max = Number.isFinite(v.duration) ? v.duration : duration;
    const target = Math.max(0, max > 0 ? Math.min(max, sec) : sec);
    v.currentTime = target;
    setCurrentTime(target);
    playbackPosRef.current = { currentTime: target, duration: max || 0 };
    if (max > 0 && max - target > 15) {
      setNextCountdown(null);
    }
  }, [duration]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const applyVolume = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    if (clamped > 0.01) {
      lastNonZeroVolumeRef.current = clamped;
    }
    setVolume(clamped);
    setMuted(clamped === 0);
    if (videoRef.current) {
      videoRef.current.volume = clamped;
      videoRef.current.muted = clamped === 0;
    }
  }, []);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    const currentlySilent = muted || volume <= 0.01;
    if (currentlySilent) {
      const restored = lastNonZeroVolumeRef.current > 0.01 ? lastNonZeroVolumeRef.current : 1;
      setMuted(false);
      setVolume(restored);
      if (v) {
        v.volume = restored;
        v.muted = false;
      }
    } else {
      setMuted(true);
      if (v) v.muted = true;
    }
  }, [muted, volume]);

  const applySpeed = useCallback((rate: number) => {
    setSpeed(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
    setSpeedMenuOpen(false);
  }, []);

  // Save final resume position on exit/pause/unmount (uses playbackPosRef fallback if video already detached)
  const persistProgressNow = useCallback(() => {
    const v = videoRef.current;
    const pos =
      v && Number.isFinite(v.currentTime)
        ? v.currentTime
        : playbackPosRef.current.currentTime;
    const dur =
      v && Number.isFinite(v.duration) && v.duration > 0
        ? v.duration
        : playbackPosRef.current.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const ratio = pos / dur;
    if (ratio >= WATCHED_RATIO) {
      if (!markedWatchedRef.current) {
        markedWatchedRef.current = true;
        latestOnSetWatchedRef.current(entry.path, true);
      }
      latestOnSaveResumeRef.current({ path: entry.path, remove: true });
    } else if (pos >= 3) {
      latestOnSaveResumeRef.current({
        path: entry.path,
        position: pos,
        duration: dur,
        updatedAt: Date.now(),
      });
    }
  }, [entry.path]);

  // Persist progress if player unmounts unexpectedly
  useEffect(() => {
    return () => {
      persistProgressNow();
    };
  }, [persistProgressNow]);

  const handleExit = useCallback(() => {
    persistProgressNow();
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    onBack();
  }, [onBack, persistProgressNow]);

  // Countdown auto-play for next episode
  useEffect(() => {
    if (nextCountdown === null || !nextEpisode) return;
    if (nextCountdown <= 0) {
      persistProgressNow();
      onSelectVideo(nextEpisode);
      return;
    }
    const timer = window.setTimeout(() => {
      setNextCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [nextCountdown, nextEpisode, onSelectVideo, persistProgressNow]);

  // Keyboard shortcuts (Netflix-style)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.target instanceof HTMLInputElement && e.target.type !== 'range') ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (episodesOpen) setEpisodesOpen(false);
        else if (speedMenuOpen) setSpeedMenuOpen(false);
        else if (ccMenuOpen) setCcMenuOpen(false);
        else handleExit();
      } else if (e.key === ' ' || key === 'k') {
        e.preventDefault();
        e.stopPropagation();
        if (e.target instanceof HTMLElement && e.target !== document.body) {
          e.target.blur();
        }
        togglePlay();
        revealHud();
      } else if (e.key === 'ArrowLeft' || key === 'j') {
        e.preventDefault();
        e.stopPropagation();
        seekBy(-10);
      } else if (e.key === 'ArrowRight' || key === 'l') {
        e.preventDefault();
        e.stopPropagation();
        seekBy(10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        applyVolume(volume + 0.1);
        revealHud();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        applyVolume(volume - 0.1);
        revealHud();
      } else if (key === 'm') {
        e.preventDefault();
        e.stopPropagation();
        toggleMute();
        revealHud();
      } else if (key === 'f') {
        e.preventDefault();
        e.stopPropagation();
        toggleFullscreen();
      } else if (key === 'n' && nextEpisode) {
        e.preventDefault();
        e.stopPropagation();
        persistProgressNow();
        onSelectVideo(nextEpisode);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [
    applyVolume,
    ccMenuOpen,
    episodesOpen,
    handleExit,
    nextEpisode,
    onSelectVideo,
    persistProgressNow,
    revealHud,
    seekBy,
    speedMenuOpen,
    toggleFullscreen,
    toggleMute,
    togglePlay,
    volume,
  ]);

  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const activeSeasonObj =
    show?.seasons.find((s) => s.season === drawerSeason) ?? show?.seasons[0];

  return (
    <div
      ref={containerRef}
      onMouseMove={revealHud}
      onMouseLeave={() => {
        if (isPlaying && !episodesOpen && !speedMenuOpen && !ccMenuOpen) {
          setHudVisible(false);
        }
      }}
      className={`fixed inset-0 z-[80] bg-black text-white select-none overflow-hidden ${
        hudVisible ? 'cursor-default' : 'cursor-none'
      }`}
    >
      {/* Video Surface */}
      {videoSrc && (
        <video
          ref={videoRef}
          src={videoSrc}
          autoPlay
          playsInline
          onClick={() => {
            if (episodesOpen || speedMenuOpen || ccMenuOpen) {
              setEpisodesOpen(false);
              setSpeedMenuOpen(false);
              setCcMenuOpen(false);
              return;
            }
            togglePlay();
            revealHud();
          }}
          onDoubleClick={toggleFullscreen}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            const dur = Number.isFinite(v.duration) ? v.duration : 0;
            setDuration(dur);
            v.volume = volume;
            v.muted = muted;
            v.playbackRate = speed;
            if (!appliedInitialSeekRef.current) {
              appliedInitialSeekRef.current = true;
              const currentItem = latestItemRef.current;
              const savedPos =
                latestResumeRecordRef.current?.position ?? currentItem.position;
              if (
                !latestStartFromBeginningRef.current &&
                !currentItem.watched &&
                savedPos > 3 &&
                (dur === 0 || savedPos < dur * WATCHED_RATIO)
              ) {
                v.currentTime = savedPos;
                setCurrentTime(savedPos);
                playbackPosRef.current = { currentTime: savedPos, duration: dur };
              } else {
                playbackPosRef.current = { currentTime: 0, duration: dur };
              }
            }
          }}
          onCanPlay={() => setLoading(false)}
          onWaiting={() => setLoading(true)}
          onPlay={() => setIsPlaying(true)}
          onPlaying={() => {
            setLoading(false);
            setIsPlaying(true);
          }}
          onPause={() => {
            setIsPlaying(false);
            persistProgressNow();
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            const nowPos = v.currentTime;
            const dur = Number.isFinite(v.duration) ? v.duration : duration;
            setCurrentTime(nowPos);
            playbackPosRef.current = { currentTime: nowPos, duration: dur };
            if (dur > 0 && dur !== duration) setDuration(dur);

            // Auto-mark watched at 90%
            if (dur > 0 && nowPos / dur >= WATCHED_RATIO && !markedWatchedRef.current) {
              markedWatchedRef.current = true;
              latestOnSetWatchedRef.current(entry.path, true);
              latestOnSaveResumeRef.current({ path: entry.path, remove: true });
            }

            // Trigger Netflix "Next Episode" countdown in the final 15s
            if (
              nextEpisode &&
              !dismissedNextPrompt &&
              dur > 45 &&
              dur - nowPos <= 15 &&
              nextCountdown === null
            ) {
              setNextCountdown(Math.max(5, Math.ceil(dur - nowPos)));
            }

            // Periodically save resume position every 5s
            const nowMs = Date.now();
            if (
              dur > 0 &&
              nowPos >= 3 &&
              nowPos / dur < WATCHED_RATIO &&
              nowMs - lastSavedAtRef.current >= 5000
            ) {
              lastSavedAtRef.current = nowMs;
              latestOnSaveResumeRef.current({
                path: entry.path,
                position: nowPos,
                duration: dur,
                updatedAt: nowMs,
              });
            }
          }}
          onEnded={() => {
            setIsPlaying(false);
            if (!markedWatchedRef.current) {
              markedWatchedRef.current = true;
              latestOnSetWatchedRef.current(entry.path, true);
            }
            latestOnSaveResumeRef.current({ path: entry.path, remove: true });
            if (nextEpisode && !dismissedNextPrompt) {
              setNextCountdown(5);
            } else {
              setHudVisible(true);
            }
          }}
          onError={() => {
            if (usingDriveStreamRef.current) {
              usingDriveStreamRef.current = false;
              const activeEntry = latestEntryRef.current;
              const requestedPath = activeEntry.path;
              setLoading(true);
              void readEntryFile(activeEntry)
                .then((file) => {
                  if (latestEntryRef.current.path !== requestedPath) return;
                  if (objectUrlRef.current) {
                    URL.revokeObjectURL(objectUrlRef.current);
                  }
                  const url = URL.createObjectURL(file);
                  objectUrlRef.current = url;
                  setVideoSrc(url);
                })
                .catch(() => {
                  if (latestEntryRef.current.path === requestedPath) {
                    void startServerTranscode();
                  }
                });
              return;
            }
            void startServerTranscode();
          }}
          className="w-full h-full object-contain bg-black"
        />
      )}

      {/* Loading Spinner */}
      {loading && !error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 pointer-events-none">
          <Loader2 className="w-12 h-12 text-red-600 animate-spin" />
          {usingTranscode && (
            <p className="mt-3 text-xs font-medium text-zinc-300 bg-black/70 px-3 py-1 rounded-full">
              Preparando stream compatível via servidor local...
            </p>
          )}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-6 z-30">
          <div className="max-w-md text-center bg-[#14161d] border border-white/15 rounded-2xl p-6 shadow-2xl">
            <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
            <p className="mt-3 text-base font-bold text-white">
              Não foi possível reproduzir este vídeo
            </p>
            <p className="mt-1.5 text-sm text-zinc-400">{error}</p>
            <div className="mt-5 flex items-center justify-center gap-2.5">
              {!usingTranscode && (
                <button
                  type="button"
                  onClick={() => void startServerTranscode()}
                  className="h-10 px-4 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold"
                >
                  Tentar via servidor local
                </button>
              )}
              <button
                type="button"
                onClick={handleExit}
                className="h-10 px-4 rounded-lg bg-white/10 hover:bg-white/20 text-white text-sm font-semibold"
              >
                Voltar ao catálogo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtitle Overlay */}
      {activeCue && (
        <div
          className={`absolute left-1/2 -translate-x-1/2 z-20 max-w-3xl px-4 text-center pointer-events-none transition-all duration-200 ${
            hudVisible ? 'bottom-28 sm:bottom-32' : 'bottom-10 sm:bottom-14'
          }`}
        >
          <span
            className="inline-block px-3 py-1 rounded bg-black/75 text-white text-base sm:text-xl font-semibold leading-snug whitespace-pre-line"
            style={{ textShadow: '0 2px 6px rgba(0,0,0,0.95)' }}
          >
            {activeCue.text}
          </span>
        </div>
      )}

      {/* Netflix Next-Episode Countdown Card */}
      {nextEpisode && nextCountdown !== null && !dismissedNextPrompt && (
        <div className="absolute right-5 bottom-28 sm:bottom-32 z-30 w-80 max-w-[calc(100vw-2.5rem)] rounded-xl bg-[#14161d]/95 backdrop-blur-md border border-white/15 p-4 shadow-2xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-red-400">
                Próximo episódio em {nextCountdown}s
              </p>
              <p className="mt-1 text-sm font-bold text-white line-clamp-1">
                {nextEpisode.episode
                  ? `${formatEpisodeCode(nextEpisode.episode)} · ${nextEpisode.title}`
                  : nextEpisode.title}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setDismissedNextPrompt(true);
                setNextCountdown(null);
              }}
              aria-label="Cancelar próximo episódio"
              className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                persistProgressNow();
                onSelectVideo(nextEpisode);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-white hover:bg-zinc-200 text-black text-xs font-bold"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Assistir agora
            </button>
            <button
              type="button"
              onClick={() => {
                setDismissedNextPrompt(true);
                setNextCountdown(null);
              }}
              className="h-9 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-zinc-200"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Top Gradient HUD */}
      <header
        className={`absolute top-0 left-0 right-0 z-20 flex items-center justify-between gap-3 px-4 sm:px-7 py-4 bg-gradient-to-b from-black/85 via-black/45 to-transparent transition-opacity duration-200 ${
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={handleExit}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold text-white backdrop-blur-sm transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Voltar</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-red-600/85 text-white">
                {item.kind === 'anime' && <Sparkles className="w-2.5 h-2.5" />}
                {item.kind === 'series' && <Tv className="w-2.5 h-2.5" />}
                {item.kind === 'movie' && <Film className="w-2.5 h-2.5" />}
                {formatVideoKindLabel(item.kind)}
              </span>
              {item.quality && (
                <span className="hidden sm:inline px-1.5 py-0.5 rounded text-[10px] font-semibold bg-white/15 text-zinc-200">
                  {item.quality}
                </span>
              )}
            </div>
            <h2 className="mt-0.5 truncate text-sm sm:text-lg font-bold text-white">
              {show ? show.name : item.title}
              {item.episode && (
                <span className="font-normal text-zinc-300">
                  {' '}
                  · {formatEpisodeCode(item.episode)}
                  {item.episode.title ? ` — ${item.episode.title}` : ''}
                </span>
              )}
            </h2>
          </div>
        </div>
      </header>

      {/* Center Quick Transport Buttons (when HUD visible & not loading/error) */}
      {!loading && !error && hudVisible && (
        <div className="absolute inset-0 z-10 flex items-center justify-center gap-8 sm:gap-12 pointer-events-none">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              seekBy(-10);
            }}
            aria-label="Voltar 10 segundos"
            className="pointer-events-auto w-14 h-14 rounded-full bg-black/45 hover:bg-black/70 border border-white/15 flex flex-col items-center justify-center text-white transition-transform hover:scale-105"
          >
            <RotateCcw className="w-5 h-5" />
            <span className="text-[10px] font-bold leading-none mt-0.5">10</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              togglePlay();
            }}
            aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
            className="pointer-events-auto w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-white/95 hover:bg-white text-black shadow-2xl flex items-center justify-center transition-transform hover:scale-105"
          >
            {isPlaying ? (
              <Pause className="w-8 h-8 fill-current" />
            ) : (
              <Play className="w-8 h-8 fill-current ml-1" />
            )}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              seekBy(10);
            }}
            aria-label="Avançar 10 segundos"
            className="pointer-events-auto w-14 h-14 rounded-full bg-black/45 hover:bg-black/70 border border-white/15 flex flex-col items-center justify-center text-white transition-transform hover:scale-105"
          >
            <RotateCw className="w-5 h-5" />
            <span className="text-[10px] font-bold leading-none mt-0.5">10</span>
          </button>
        </div>
      )}

      {/* Bottom Netflix Controls Bar */}
      <footer
        className={`absolute bottom-0 left-0 right-0 z-20 px-4 sm:px-7 pt-10 pb-4 bg-gradient-to-t from-black/95 via-black/70 to-transparent transition-opacity duration-200 ${
          hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Red Netflix Seek Bar */}
        <div className="flex items-center gap-3 mb-2.5">
          <span className="text-xs font-medium tabular-nums text-zinc-200 w-12">
            {formatClock(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(1, duration || 1)}
            step={0.5}
            value={Math.min(currentTime, duration || 1)}
            onChange={(e) => seekTo(Number(e.target.value))}
            aria-label="Linha do tempo do vídeo"
            className="flex-1 h-1.5 accent-red-600 cursor-pointer"
            style={{
              background: `linear-gradient(to right, #e50914 ${progressPct}%, rgba(255,255,255,0.25) ${progressPct}%)`,
            }}
          />
          <span className="text-xs font-medium tabular-nums text-zinc-300 w-12 text-right">
            {formatClock(duration)}
          </span>
        </div>

        {/* Bottom Control Buttons */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                togglePlay();
              }}
              aria-label={isPlaying ? 'Pausar' : 'Assistir'}
              className="w-10 h-10 rounded-full hover:bg-white/15 flex items-center justify-center text-white"
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                seekBy(-10);
              }}
              title="Voltar 10s (←)"
              aria-label="Voltar 10 segundos"
              className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-zinc-200 hover:text-white"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                seekBy(10);
              }}
              title="Avançar 10s (→)"
              aria-label="Avançar 10 segundos"
              className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-zinc-200 hover:text-white"
            >
              <RotateCw className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  e.currentTarget.blur();
                  toggleMute();
                }}
                title="Mudo (M)"
                aria-label={muted || volume === 0 ? 'Ativar som' : 'Silenciar'}
                className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-zinc-200 hover:text-white"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-5 h-5" />
                ) : (
                  <Volume2 className="w-5 h-5" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={muted ? 0 : volume}
                onChange={(e) => applyVolume(Number(e.target.value))}
                aria-label="Volume do vídeo"
                className="hidden sm:block w-24 h-1 accent-red-600 cursor-pointer"
              />
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 relative">
            {nextEpisode && (
              <button
                type="button"
                onClick={() => {
                  persistProgressNow();
                  onSelectVideo(nextEpisode);
                }}
                title="Próximo episódio (N)"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg hover:bg-white/15 text-xs font-semibold text-white"
              >
                <SkipForward className="w-4 h-4" />
                <span className="hidden md:inline">Próximo</span>
              </button>
            )}

            {show && (
              <button
                type="button"
                onClick={() => {
                  setSpeedMenuOpen(false);
                  setCcMenuOpen(false);
                  setEpisodesOpen((o) => !o);
                }}
                title="Episódios e temporadas"
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-semibold ${
                  episodesOpen
                    ? 'bg-red-600 text-white'
                    : 'hover:bg-white/15 text-white'
                }`}
              >
                <Layers className="w-4 h-4" />
                <span className="hidden md:inline">Episódios</span>
              </button>
            )}

            {/* Subtitles menu */}
            {subtitleOptions.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setSpeedMenuOpen(false);
                    setEpisodesOpen(false);
                    setCcMenuOpen((o) => !o);
                  }}
                  title="Legendas"
                  className={`inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg text-xs font-semibold ${
                    selectedSubPath
                      ? 'text-red-400 hover:bg-white/15'
                      : 'text-zinc-200 hover:bg-white/15'
                  }`}
                >
                  <Captions className="w-5 h-5" />
                </button>
                {ccMenuOpen && (
                  <div className="absolute right-0 bottom-12 w-60 rounded-xl bg-[#181b24] border border-white/15 shadow-2xl p-1.5 z-30">
                    <p className="px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      Legendas
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSubPath(null);
                        setCcMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs text-left hover:bg-white/10"
                    >
                      <span>Desativadas</span>
                      {!selectedSubPath && <Check className="w-3.5 h-3.5 text-red-500" />}
                    </button>
                    {subtitleOptions.map((opt) => (
                      <button
                        key={opt.entry.path}
                        type="button"
                        onClick={() => {
                          setSelectedSubPath(opt.entry.path);
                          setCcMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs text-left hover:bg-white/10"
                      >
                        <span className="truncate">{opt.label}</span>
                        {selectedSubPath === opt.entry.path && (
                          <Check className="w-3.5 h-3.5 shrink-0 text-red-500" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Playback speed menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setCcMenuOpen(false);
                  setEpisodesOpen(false);
                  setSpeedMenuOpen((o) => !o);
                }}
                title="Velocidade de reprodução"
                className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg hover:bg-white/15 text-xs font-semibold text-zinc-200"
              >
                <Gauge className="w-4 h-4" />
                <span>{speed}x</span>
              </button>
              {speedMenuOpen && (
                <div className="absolute right-0 bottom-12 w-36 rounded-xl bg-[#181b24] border border-white/15 shadow-2xl p-1.5 z-30">
                  {SPEED_OPTIONS.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => applySpeed(rate)}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs hover:bg-white/10"
                    >
                      <span>{rate === 1 ? 'Normal (1x)' : `${rate}x`}</span>
                      {speed === rate && <Check className="w-3.5 h-3.5 text-red-500" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                toggleFullscreen();
              }}
              title="Tela cheia (F)"
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-white"
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4" />
              ) : (
                <Maximize className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </footer>

      {/* Netflix Slide-Over Episodes & Seasons Drawer inside Player */}
      {show && episodesOpen && (
        <aside className="absolute top-0 right-0 bottom-0 z-40 w-full max-w-md bg-[#111319]/98 backdrop-blur-lg border-l border-white/15 flex flex-col shadow-2xl">
          <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-white/10">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-red-400">
                {formatVideoKindLabel(show.kind)}
              </p>
              <h3 className="truncate text-base font-bold text-white">
                {show.name}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setEpisodesOpen(false)}
              aria-label="Fechar lista de episódios"
              className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center text-zinc-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {show.seasons.length > 1 && (
            <div className="px-4 py-3 border-b border-white/10 flex gap-1.5 overflow-x-auto no-scrollbar">
              {show.seasons.map((s) => (
                <button
                  key={s.season}
                  type="button"
                  onClick={() => setDrawerSeason(s.season)}
                  className={`shrink-0 h-8 px-3 rounded-lg text-xs font-semibold ${
                    activeSeasonObj?.season === s.season
                      ? 'bg-red-600 text-white'
                      : 'bg-white/10 text-zinc-300 hover:text-white'
                  }`}
                >
                  {formatSeasonGroupLabel(s)}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-1.5">
            {activeSeasonObj?.episodes.map((ep) => {
              const epEntry = entryByPath.get(ep.path);
              if (!epEntry) return null;
              const isCurrent = ep.path === entry.path;
              return (
                <button
                  key={ep.path}
                  type="button"
                  onClick={() => {
                    if (!isCurrent) {
                      persistProgressNow();
                      onSelectVideo(ep);
                    }
                    setEpisodesOpen(false);
                  }}
                  className={`flex items-center gap-3 p-2 rounded-xl text-left transition-colors ${
                    isCurrent
                      ? 'bg-red-600/20 border border-red-500/50'
                      : 'hover:bg-white/10 border border-transparent'
                  }`}
                >
                  <span className="w-28 shrink-0 rounded-md overflow-hidden bg-zinc-900">
                    <GridVideoThumbnail
                      entry={epEntry}
                      workspaceKey={workspaceKey}
                      compact={false}
                      className="aspect-video"
                      progress={{ ratio: ep.progress, watched: ep.watched }}
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11px] font-bold text-zinc-400">
                      {ep.episode ? formatEpisodeCode(ep.episode) : 'Episódio'}
                      {isCurrent ? ' · Assistindo agora' : ''}
                    </span>
                    <span className="block truncate text-sm font-semibold text-white">
                      {ep.title}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>
      )}
    </div>
  );
}
