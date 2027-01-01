/**
 * Videos play inside the program's own viewer by default (direct from the
 * disk when Chromium decodes them, converted on demand by the app's FFmpeg
 * when it does not). The mpv player that ships with the program is only an
 * explicit opt-in in Ferramentas: its embedded window rendered black behind
 * the Chromium surface on Windows, so no ordinary click may open it.
 */
import type { LocalEntry } from '../types/files';
import { getFolderAbsolutePath, getMediaRoot, getPlayerApi, nativePathOfHandle } from './desktopBridge';

// New key on purpose: the old 'localdrive_native_player' defaulted to on, and
// a value saved back then must not keep sending videos out of the viewer.
// Only a fresh, explicit opt-in in Ferramentas turns mpv on.
const ENABLED_KEY = 'localdrive_native_player_optin';
/** Videos before and after the chosen one that "next" and "previous" reach. */
const NEIGHBOURS = 100;

export function nativePlayerEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setNativePlayerEnabled(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? '1' : '0');
  } catch {
    // ignore
  }
}

let available: Promise<boolean> | null = null;

export function nativePlayerAvailable(): Promise<boolean> {
  const api = getPlayerApi();
  if (!api) return Promise.resolve(false);
  available ??= api.available().catch(() => false);
  return available;
}

interface Queue {
  entries: LocalEntry[];
  /** Where "watched" is kept for these videos. */
  watchedKey: string;
}

const queues = new Map<string, Queue>();
let count = 0;

/** `opened: false` without an error means "use the viewer". */
export async function playInNativePlayer(
  entry: LocalEntry,
  siblings: LocalEntry[],
  watchedKey: string,
  startOf: (video: LocalEntry) => number
): Promise<{ opened: boolean; error?: string }> {
  const api = getPlayerApi();
  if (!api || !(await nativePlayerAvailable())) return { opened: false };

  if (!(await nativePathOfHandle(entry.handle))) {
    const root = getMediaRoot();
    if (!root || !entry.handle || !(await root.resolve?.(entry.handle as FileSystemFileHandle))) return { opened: false };
    // The program has not seen where this folder is yet: it asks once.
    await getFolderAbsolutePath(root);
  }

  const at = siblings.findIndex((video) => video.path === entry.path);
  const near = at < 0 ? [entry] : siblings.slice(Math.max(0, at - NEIGHBOURS), at + NEIGHBOURS + 1);
  const found = await Promise.all(near.map(async (video) => ({ video, path: await nativePathOfHandle((video.path === entry.path ? entry : video).handle) })));
  const usable = found.filter((f) => f.path);
  const index = usable.findIndex((f) => f.video.path === entry.path);
  if (index < 0) return { opened: false };

  const tag = `${Date.now()}-${++count}`;
  queues.set(tag, { entries: usable.map((f) => f.video), watchedKey });
  // The window being replaced still says where it stopped.
  for (const old of [...queues.keys()].slice(0, -3)) queues.delete(old);
  const result = await api.open(usable.map((f) => ({ path: f.path, start: startOf(f.video) })), index, tag);
  if (!result.ok) {
    queues.delete(tag);
    return { opened: false, error: result.error };
  }
  queues.set(tag, { entries: (result.kept ?? []).map((i) => usable[i].video), watchedKey });
  return { opened: true };
}

export function onNativePlayerProgress(
  listener: (video: LocalEntry, position: number, duration: number, watchedKey: string) => void
): () => void {
  const api = getPlayerApi();
  if (!api) return () => {};
  return api.onProgress(({ tag, index, position, duration }) => {
    const queue = queues.get(tag);
    const video = queue?.entries[index];
    if (queue && video) listener(video, position, duration, queue.watchedKey);
  });
}
