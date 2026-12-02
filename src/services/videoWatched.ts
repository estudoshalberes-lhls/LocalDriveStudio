/**
 * Which videos were watched to the end, per connected folder. The resume
 * position is erased once a video is finished, so "watched" is kept apart.
 */

const KEY_PREFIX = 'localdrive_video_watched_v1:';
export const VIDEO_WATCHED_EVENT = 'localdrive:video-watched-changed';

export function loadWatchedVideos(workspaceKey: string): Record<string, number> {
  if (!workspaceKey) return {};
  try {
    const raw = localStorage.getItem(KEY_PREFIX + workspaceKey);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function setVideoWatched(workspaceKey: string, path: string, watched: boolean): void {
  if (!workspaceKey || !path) return;
  const map = loadWatchedVideos(workspaceKey);
  if (watched) {
    if (map[path]) return;
    map[path] = Date.now();
  } else {
    if (!map[path]) return;
    delete map[path];
  }
  try {
    localStorage.setItem(KEY_PREFIX + workspaceKey, JSON.stringify(map));
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(VIDEO_WATCHED_EVENT));
}

/** Per-series player preferences (volume, speed, subtitle language, intro length). */
export interface SeriesPlayerPrefs {
  volume?: number;
  playbackRate?: number;
  subtitleLanguage?: string | null;
  audioTrack?: number;
  introSkipSec?: number;
}

const PREFS_KEY = 'localdrive_series_prefs_v1';

export function loadSeriesPrefs(seriesKey: string): SeriesPlayerPrefs {
  try {
    const all = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return (all && all[seriesKey]) || {};
  } catch {
    return {};
  }
}

export function saveSeriesPrefs(seriesKey: string, patch: SeriesPlayerPrefs): void {
  try {
    const all = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {};
    all[seriesKey] = { ...(all[seriesKey] || {}), ...patch };
    localStorage.setItem(PREFS_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}
