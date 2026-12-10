import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalEntry } from '../types/files';
import { readEntryFile } from '../services/fileSystem';
import { getCachedDriveMediaFile } from '../services/driveMediaCache';
import { getDriveStreamUrl } from '../services/driveStreamService';
import { recordAudioTrackPlay } from '../components/editors/MediaPlayerProTools';

const CROSSFADE_STORAGE_KEY = 'ld-spotify-crossfade-sec';
export const CROSSFADE_STEPS = [0, 2, 4, 6, 8] as const;

function loadCrossfadeSec(): number {
  try {
    const raw = Number(localStorage.getItem(CROSSFADE_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= 0 && raw <= 10) return raw;
  } catch {
    // ignore
  }
  return 0;
}

export interface IsolatedTrackMetadata {
  title?: string;
  artist?: string;
  album?: string;
  cover?: string | null;
}

export interface IsolatedSpotifyState {
  activeTrack: LocalEntry | null;
  queue: LocalEntry[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  loopTrack: boolean;
  crossfadeSec: number;
}

export interface IsolatedSpotifyControls {
  playTrack: (entry: LocalEntry, queue?: LocalEntry[]) => void;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  playNext: () => void;
  playPrev: () => void;
  enqueueTracks: (tracks: LocalEntry[], opts: { position: 'next' | 'end' }) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  toggleLoopTrack: () => void;
  setCrossfadeSec: (sec: number) => void;
  getFrequencyBins: () => Uint8Array | null;
  getTimeDomainBins: () => Uint8Array | null;
  stop: () => void;
}

/**
 * Isolated HTMLAudioElement + Web Audio playback engine scoped to the
 * MusicLibrary modal. Supports real-time AnalyserNode spectrum/waveform data,
 * smooth configurable crossfade (0..8s), and OS Media Session hardware controls.
 */
export function useIsolatedSpotifyPlayer(
  enabled: boolean,
  activeMeta?: IsolatedTrackMetadata | null
): {
  state: IsolatedSpotifyState;
  controls: IsolatedSpotifyControls;
} {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const fadeGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqBinsRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const waveBinsRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  const objectUrlRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const recordedPlayForRef = useRef<string | null>(null);
  const crossfadeAdvancedForRef = useRef<string | null>(null);

  const [activeTrack, setActiveTrack] = useState<LocalEntry | null>(null);
  const [queue, setQueue] = useState<LocalEntry[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [loopTrack, setLoopTrack] = useState(false);
  const [crossfadeSec, setCrossfadeSecState] = useState<number>(loadCrossfadeSec);

  const stateRef = useRef({
    activeTrack,
    queue,
    shuffle,
    loopTrack,
    volume,
    muted,
    crossfadeSec,
    currentTime,
    duration,
  });
  stateRef.current = {
    activeTrack,
    queue,
    shuffle,
    loopTrack,
    volume,
    muted,
    crossfadeSec,
    currentTime,
    duration,
  };

  const revokeUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      const el = new Audio();
      el.preload = 'metadata';
      el.volume = stateRef.current.volume;
      el.muted = stateRef.current.muted;
      audioRef.current = el;
    }
    return audioRef.current;
  }, []);

  const ensureAudioGraph = useCallback(() => {
    const audio = ensureAudio();
    if (audioCtxRef.current && analyserRef.current) {
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audio);
      const fadeGain = ctx.createGain();
      fadeGain.gain.value = 1;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;

      source.connect(fadeGain);
      fadeGain.connect(analyser);
      analyser.connect(ctx.destination);

      audioCtxRef.current = ctx;
      sourceNodeRef.current = source;
      fadeGainRef.current = fadeGain;
      analyserRef.current = analyser;
      freqBinsRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      waveBinsRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    } catch {
      // Fallback cleanly to direct HTMLAudioElement playback
    }
  }, [ensureAudio]);

  const applyFadeMultiplier = useCallback((factor: number) => {
    const clamped = Math.max(0.02, Math.min(1, factor));
    if (fadeGainRef.current) {
      fadeGainRef.current.gain.value = clamped;
    } else if (audioRef.current) {
      audioRef.current.volume = Math.max(0, Math.min(1, stateRef.current.volume * clamped));
    }
  }, []);

  const loadAndPlay = useCallback(
    async (entry: LocalEntry, fromCrossfade = false) => {
      const seq = ++loadSeqRef.current;
      const audio = ensureAudio();
      ensureAudioGraph();
      recordedPlayForRef.current = null;
      crossfadeAdvancedForRef.current = null;
      setActiveTrack(entry);
      setCurrentTime(0);
      setDuration(0);

      try {
        let targetSrc: string | null = null;
        let createdObjectUrl: string | null = null;

        if (!entry.fallbackFile && entry.driveFileId) {
          const cached = await getCachedDriveMediaFile(
            entry.driveFileId,
            entry.size,
            entry.lastModified
          );
          if (seq !== loadSeqRef.current) return;
          if (cached) {
            entry.fallbackFile = cached;
            createdObjectUrl = URL.createObjectURL(cached);
            targetSrc = createdObjectUrl;
          } else {
            const streamUrl = getDriveStreamUrl(entry.driveFileId, entry.name);
            if (streamUrl) {
              targetSrc = streamUrl;
              // Warm the smart cache in background for instant offline-like replay (< 25 MB)
              if (entry.size > 0 && entry.size <= 25 * 1024 * 1024) {
                void readEntryFile(entry).catch(() => {});
              }
            }
          }
        }

        if (!targetSrc) {
          const file = await readEntryFile(entry);
          if (seq !== loadSeqRef.current) return;
          createdObjectUrl = URL.createObjectURL(file);
          targetSrc = createdObjectUrl;
        }

        revokeUrl();
        objectUrlRef.current = createdObjectUrl;
        audio.src = targetSrc;
        audio.loop = stateRef.current.loopTrack;
        audio.volume = stateRef.current.volume;
        audio.muted = stateRef.current.muted;

        // Smooth fade-in when entering via crossfade
        if (fromCrossfade && stateRef.current.crossfadeSec > 0) {
          applyFadeMultiplier(0.08);
        } else {
          applyFadeMultiplier(1);
        }

        if (audioCtxRef.current?.state === 'suspended') {
          await audioCtxRef.current.resume().catch(() => {});
        }
        await audio.play();
      } catch {
        if (seq === loadSeqRef.current) {
          setIsPlaying(false);
          applyFadeMultiplier(1);
        }
      }
    },
    [applyFadeMultiplier, ensureAudio, ensureAudioGraph, revokeUrl]
  );

  const playTrack = useCallback(
    (entry: LocalEntry, nextQueue?: LocalEntry[]) => {
      if (nextQueue && nextQueue.length > 0) {
        setQueue(nextQueue);
      } else {
        setQueue((prev) =>
          prev.some((e) => e.path === entry.path) ? prev : [entry]
        );
      }
      void loadAndPlay(entry, false);
    },
    [loadAndPlay]
  );

  const playNext = useCallback(
    (fromCrossfade = false) => {
      const { activeTrack: curr, queue: q, shuffle: isShuffle } = stateRef.current;
      if (q.length === 0) return;
      if (isShuffle && q.length > 1) {
        const candidates = q.filter((e) => e.path !== curr?.path);
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        if (pick) void loadAndPlay(pick, fromCrossfade);
        return;
      }
      const idx = curr ? q.findIndex((e) => e.path === curr.path) : -1;
      const next = q[idx + 1] ?? q[0];
      if (next) void loadAndPlay(next, fromCrossfade);
    },
    [loadAndPlay]
  );

  const playPrev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const { activeTrack: curr, queue: q } = stateRef.current;
    if (q.length === 0) return;
    const idx = curr ? q.findIndex((e) => e.path === curr.path) : 0;
    const prev = q[(idx - 1 + q.length) % q.length];
    if (prev) void loadAndPlay(prev, false);
  }, [loadAndPlay]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !stateRef.current.activeTrack) return;
    if (audio.paused) {
      ensureAudioGraph();
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [ensureAudioGraph]);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const clamped = Math.max(0, seconds);
    audio.currentTime = clamped;
    setCurrentTime(clamped);
    applyFadeMultiplier(1);
  }, [applyFadeMultiplier]);

  const enqueueTracks = useCallback(
    (tracks: LocalEntry[], opts: { position: 'next' | 'end' }) => {
      if (tracks.length === 0) return;
      if (!stateRef.current.activeTrack) {
        playTrack(tracks[0], tracks);
        return;
      }
      setQueue((prev) => {
        const curr = stateRef.current.activeTrack;
        if (opts.position === 'end') {
          return [...prev, ...tracks];
        }
        const idx = curr ? prev.findIndex((e) => e.path === curr.path) : -1;
        if (idx < 0) return [...tracks, ...prev];
        return [...prev.slice(0, idx + 1), ...tracks, ...prev.slice(idx + 1)];
      });
    },
    [playTrack]
  );

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVolumeState(clamped);
    setMuted(clamped === 0);
    if (audioRef.current) {
      audioRef.current.volume = clamped;
      audioRef.current.muted = clamped === 0;
    }
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (audioRef.current) audioRef.current.muted = next;
      return next;
    });
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffle((s) => !s);
  }, []);

  const toggleLoopTrack = useCallback(() => {
    setLoopTrack((prev) => {
      const next = !prev;
      if (audioRef.current) audioRef.current.loop = next;
      return next;
    });
  }, []);

  const setCrossfadeSec = useCallback((sec: number) => {
    const clamped = Math.max(0, Math.min(10, Math.round(sec)));
    setCrossfadeSecState(clamped);
    if (clamped === 0) applyFadeMultiplier(1);
    try {
      localStorage.setItem(CROSSFADE_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, [applyFadeMultiplier]);

  const getFrequencyBins = useCallback((): Uint8Array | null => {
    const analyser = analyserRef.current;
    const buf = freqBinsRef.current;
    if (!analyser || !buf) return null;
    analyser.getByteFrequencyData(buf);
    return buf;
  }, []);

  const getTimeDomainBins = useCallback((): Uint8Array | null => {
    const analyser = analyserRef.current;
    const buf = waveBinsRef.current;
    if (!analyser || !buf) return null;
    analyser.getByteTimeDomainData(buf);
    return buf;
  }, []);

  const stop = useCallback(() => {
    loadSeqRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    applyFadeMultiplier(1);
    revokeUrl();
    setIsPlaying(false);
    setActiveTrack(null);
    setCurrentTime(0);
    setDuration(0);
  }, [applyFadeMultiplier, revokeUrl]);

  // Attach listeners to the isolated audio element (including smooth crossfade envelope)
  useEffect(() => {
    if (!enabled) {
      stop();
      return;
    }
    const audio = ensureAudio();
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onMeta = () => {
      if (Number.isFinite(audio.duration)) setDuration(audio.duration);
    };
    const onTime = () => {
      const t = audio.currentTime;
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      setCurrentTime(t);

      const curr = stateRef.current.activeTrack;
      if (
        curr &&
        recordedPlayForRef.current !== curr.path &&
        dur > 0 &&
        (t >= 30 || t / dur >= 0.5)
      ) {
        recordedPlayForRef.current = curr.path;
        recordAudioTrackPlay(curr.path);
      }

      // Crossfade envelope (fade-in at start, fade-out near end + seamless advance)
      const cf = stateRef.current.crossfadeSec;
      if (cf > 0 && dur > cf * 2.2 && !stateRef.current.loopTrack) {
        const remaining = dur - t;
        if (t < cf) {
          applyFadeMultiplier(Math.max(0.08, t / cf));
        } else if (remaining <= cf && remaining > 0) {
          applyFadeMultiplier(Math.max(0.05, remaining / cf));
          const q = stateRef.current.queue;
          const idx = curr ? q.findIndex((e) => e.path === curr.path) : -1;
          const hasNext =
            q.length > 1 && (stateRef.current.shuffle || (idx >= 0 && idx + 1 < q.length));
          if (
            hasNext &&
            remaining <= 0.35 &&
            curr &&
            crossfadeAdvancedForRef.current !== curr.path
          ) {
            crossfadeAdvancedForRef.current = curr.path;
            playNext(true);
          }
        } else {
          applyFadeMultiplier(1);
        }
      } else {
        applyFadeMultiplier(1);
      }
    };
    const onEnded = () => {
      applyFadeMultiplier(1);
      if (stateRef.current.loopTrack) return;
      const { activeTrack: curr, queue: q, shuffle: isShuffle } = stateRef.current;
      if (q.length === 0) {
        setIsPlaying(false);
        return;
      }
      if (isShuffle && q.length > 1) {
        const candidates = q.filter((e) => e.path !== curr?.path);
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        if (pick) void loadAndPlay(pick, false);
        return;
      }
      const idx = curr ? q.findIndex((e) => e.path === curr.path) : -1;
      const next = idx >= 0 ? q[idx + 1] : undefined;
      if (next) void loadAndPlay(next, false);
      else setIsPlaying(false);
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('durationchange', onMeta);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('durationchange', onMeta);
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('ended', onEnded);
      stop();
    };
  }, [applyFadeMultiplier, enabled, ensureAudio, loadAndPlay, playNext, stop]);

  // Native OS Media Session integration (media keys, Bluetooth headsets, lockscreen artwork & progress)
  useEffect(() => {
    if (!enabled || !activeTrack) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({
        title: activeMeta?.title || activeTrack.name.replace(/\.[^.]+$/, ''),
        artist: activeMeta?.artist || activeTrack.parentPath || 'LocalDrive Music',
        album: activeMeta?.album || 'Biblioteca Local',
        artwork: activeMeta?.cover
          ? [{ src: activeMeta.cover, sizes: '512x512', type: 'image/jpeg' }]
          : undefined,
      });
      ms.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore MediaMetadata errors on restricted contexts
    }

    const safeSet = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Ignore unsupported actions
      }
    };

    safeSet('play', () => togglePlay());
    safeSet('pause', () => togglePlay());
    safeSet('previoustrack', () => playPrev());
    safeSet('nexttrack', () => playNext(false));
    safeSet('seekto', (details) => {
      if (typeof details.seekTime === 'number') seekTo(details.seekTime);
    });
    safeSet('seekbackward', (details) => {
      seekTo(Math.max(0, stateRef.current.currentTime - (details.seekOffset ?? 10)));
    });
    safeSet('seekforward', (details) => {
      seekTo(stateRef.current.currentTime + (details.seekOffset ?? 10));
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
  }, [
    activeMeta?.album,
    activeMeta?.artist,
    activeMeta?.cover,
    activeMeta?.title,
    activeTrack,
    enabled,
    isPlaying,
    playNext,
    playPrev,
    seekTo,
    togglePlay,
  ]);

  // Keep OS Media Session scrubber position synced
  useEffect(() => {
    if (!enabled || !activeTrack || duration <= 0) return;
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (typeof ms.setPositionState !== 'function') return;
    try {
      ms.setPositionState({
        duration,
        playbackRate: 1,
        position: Math.min(duration, Math.max(0, currentTime)),
      });
    } catch {
      // Ignore invalid position state errors
    }
  }, [activeTrack, currentTime, duration, enabled]);

  return {
    state: {
      activeTrack,
      queue,
      isPlaying,
      currentTime,
      duration,
      volume,
      muted,
      shuffle,
      loopTrack,
      crossfadeSec,
    },
    controls: {
      playTrack,
      togglePlay,
      seekTo,
      playNext: () => playNext(false),
      playPrev,
      enqueueTracks,
      setVolume,
      toggleMute,
      toggleShuffle,
      toggleLoopTrack,
      setCrossfadeSec,
      getFrequencyBins,
      getTimeDomainBins,
      stop,
    },
  };
}
