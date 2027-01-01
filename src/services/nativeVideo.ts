/**
 * The installed app's own FFmpeg, reading the file where it is. Outside it (or
 * for a file that is not on disk) everything here answers null and the caller
 * keeps using what the browser has.
 */
import type { LocalEntry } from '../types/files';
import { nativePathOfHandle } from './desktopBridge';

async function ask(
  route: string,
  entry: LocalEntry,
  extra: object = {},
  timeoutMs = 0
): Promise<Response | null> {
  const sourcePath = await nativePathOfHandle(entry.handle);
  if (!sourcePath) return null;
  return fetch(`/api/media/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourcePath, ...extra }),
    // A slow disk must not hold a thumbnail slot (or the viewer) forever:
    // the caller falls back to a placeholder / the file itself.
    signal: timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined,
  }).catch(() => null);
}

/**
 * Streaming/Range URL for a video Chromium plays as it is, straight from the
 * HD inside the program's viewer. Null outside the installed app or when the
 * file is not in a connected folder yet: the caller plays the file itself.
 */
export async function requestDirectVideoStream(entry: LocalEntry): Promise<string | null> {
  const res = await ask('video-direct', entry, {}, 5000);
  if (!res?.ok) return null;
  const data = (await res.json().catch(() => null)) as { streamUrl?: string } | null;
  return data?.streamUrl ?? null;
}

/** What FFmpeg prints about the file: tracks, subtitles, chapters. */
export async function fetchNativeVideoLog(entry: LocalEntry): Promise<string | null> {
  const res = await ask('video-info', entry);
  return res?.ok ? ((await res.json()) as { log: string }).log : null;
}

export async function fetchNativeSubtitle(entry: LocalEntry, index: number): Promise<string | null> {
  const res = await ask('video-subtitle', entry, { index });
  return res?.ok ? res.text() : null;
}

/**
 * A picture of a video the player cannot show (HEVC, Xvid...), as a data URL.
 * 'unreadable': FFmpeg could not read it either, do not ask again.
 */
export async function fetchNativeStill(entry: LocalEntry): Promise<string | 'unreadable' | null> {
  const res = await ask('video-thumbnail', entry, {}, 12_000);
  if (!res?.ok) return res?.status === 422 ? 'unreadable' : null;
  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
