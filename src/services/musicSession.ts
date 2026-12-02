/**
 * Remembers what was playing in each connected folder (queue, current track
 * and position) so the player can pick up where it stopped.
 */

export interface MusicSessionSnapshot {
  queuePaths: string[];
  activePath: string;
  positionSec: number;
  savedAt: number;
}

const KEY_PREFIX = 'localdrive_music_session_v1:';
const MAX_QUEUE = 500;

export function saveMusicSession(workspaceKey: string, snap: MusicSessionSnapshot): void {
  if (!workspaceKey) return;
  try {
    const queuePaths = snap.queuePaths.slice(0, MAX_QUEUE);
    if (!queuePaths.includes(snap.activePath)) queuePaths.unshift(snap.activePath);
    localStorage.setItem(
      KEY_PREFIX + workspaceKey,
      JSON.stringify({ ...snap, queuePaths, positionSec: Math.max(0, Math.floor(snap.positionSec)) })
    );
  } catch {
    // Storage full or blocked: resuming is a convenience, ignore.
  }
}

export function loadMusicSession(workspaceKey: string): MusicSessionSnapshot | null {
  if (!workspaceKey) return null;
  try {
    const raw = localStorage.getItem(KEY_PREFIX + workspaceKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MusicSessionSnapshot>;
    if (!parsed || typeof parsed.activePath !== 'string' || !Array.isArray(parsed.queuePaths)) return null;
    return {
      activePath: parsed.activePath,
      queuePaths: parsed.queuePaths.filter((p): p is string => typeof p === 'string'),
      positionSec: Number(parsed.positionSec) || 0,
      savedAt: Number(parsed.savedAt) || 0,
    };
  } catch {
    return null;
  }
}

export function clearMusicSession(workspaceKey: string): void {
  try {
    localStorage.removeItem(KEY_PREFIX + workspaceKey);
  } catch {
    // ignore
  }
}
