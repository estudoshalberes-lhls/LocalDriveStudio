import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalEntry } from '../types/files';
import { readEntryFile } from '../services/fileSystem';
import { recordAudioTrackPlay } from '../components/editors/MediaPlayerProTools';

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
  stop: () => void;
}

/**
 * Completely isolated HTMLAudioElement playback engine scoped strictly to the
 * Spotify-style MusicLibrary modal. Never touches the file-explorer's
 * PersistentMediaPlayer / MusicDock / EditorModal, and cleans up on close.
 */
export function useIsolatedSpotifyPlayer(enabled: boolean): {
  state: IsolatedSpotifyState;
  controls: IsolatedSpotifyControls;
} {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const recordedPlayForRef = useRef<string | null>(null);

  const [activeTrack, setActiveTrack] = useState<LocalEntry | null>(null);
  const [queue, setQueue] = useState<LocalEntry[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.9);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [loopTrack, setLoopTrack] = useState(false);

  const stateRef = useRef({
    activeTrack,
    queue,
    shuffle,
    loopTrack,
    volume,
    muted,
  });
  stateRef.current = { activeTrack, queue, shuffle, loopTrack, volume, muted };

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

  const loadAndPlay = useCallback(
    async (entry: LocalEntry) => {
      const seq = ++loadSeqRef.current;
      const audio = ensureAudio();
      recordedPlayForRef.current = null;
      setActiveTrack(entry);
      setCurrentTime(0);
      setDuration(0);

      try {
        const file = await readEntryFile(entry);
        if (seq !== loadSeqRef.current) return;
        revokeUrl();
        const url = URL.createObjectURL(file);
        objectUrlRef.current = url;
        audio.src = url;
        audio.loop = stateRef.current.loopTrack;
        audio.volume = stateRef.current.volume;
        audio.muted = stateRef.current.muted;
        await audio.play();
      } catch {
        if (seq === loadSeqRef.current) {
          setIsPlaying(false);
        }
      }
    },
    [ensureAudio, revokeUrl]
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
      void loadAndPlay(entry);
    },
    [loadAndPlay]
  );

  const playNext = useCallback(() => {
    const { activeTrack: curr, queue: q, shuffle: isShuffle } = stateRef.current;
    if (q.length === 0) return;
    if (isShuffle && q.length > 1) {
      const candidates = q.filter((e) => e.path !== curr?.path);
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      if (pick) void loadAndPlay(pick);
      return;
    }
    const idx = curr ? q.findIndex((e) => e.path === curr.path) : -1;
    const next = q[idx + 1] ?? q[0];
    if (next) void loadAndPlay(next);
  }, [loadAndPlay]);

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
    if (prev) void loadAndPlay(prev);
  }, [loadAndPlay]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !stateRef.current.activeTrack) return;
    if (audio.paused) {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, []);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const clamped = Math.max(0, seconds);
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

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

  const stop = useCallback(() => {
    loadSeqRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    revokeUrl();
    setIsPlaying(false);
    setActiveTrack(null);
    setCurrentTime(0);
    setDuration(0);
  }, [revokeUrl]);

  // Attach listeners to the isolated audio element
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
      setCurrentTime(audio.currentTime);
      const curr = stateRef.current.activeTrack;
      if (
        curr &&
        recordedPlayForRef.current !== curr.path &&
        Number.isFinite(audio.duration) &&
        audio.duration > 0 &&
        (audio.currentTime >= 30 || audio.currentTime / audio.duration >= 0.5)
      ) {
        recordedPlayForRef.current = curr.path;
        recordAudioTrackPlay(curr.path);
      }
    };
    const onEnded = () => {
      if (stateRef.current.loopTrack) return;
      const { activeTrack: curr, queue: q, shuffle: isShuffle } = stateRef.current;
      if (q.length === 0) {
        setIsPlaying(false);
        return;
      }
      if (isShuffle && q.length > 1) {
        const candidates = q.filter((e) => e.path !== curr?.path);
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        if (pick) void loadAndPlay(pick);
        return;
      }
      const idx = curr ? q.findIndex((e) => e.path === curr.path) : -1;
      const next = idx >= 0 ? q[idx + 1] : undefined;
      if (next) void loadAndPlay(next);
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
  }, [enabled, ensureAudio, loadAndPlay, stop]);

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
    },
    controls: {
      playTrack,
      togglePlay,
      seekTo,
      playNext,
      playPrev,
      enqueueTracks,
      setVolume,
      toggleMute,
      toggleShuffle,
      toggleLoopTrack,
      stop,
    },
  };
}
