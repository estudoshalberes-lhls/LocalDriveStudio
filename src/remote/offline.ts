/**
 * "Baixar para ver offline": copies a video/music file from the computer into
 * the phone's private storage (Origin Private File System), so it plays with
 * no connection to the PC.
 */

export interface OfflineItem {
  share: string;
  path: string;
  name: string;
  size: number;
  savedAt: number;
}

const INDEX_KEY = 'ld-remote-offline';
const fileId = (share: string, path: string) =>
  `${share}__${btoa(unescape(encodeURIComponent(path))).replace(/[/+=]/g, (c) => ({ '/': '_', '+': '-', '=': '' })[c] ?? '')}`;

export function offlineSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean(navigator.storage && 'getDirectory' in navigator.storage);
}

export function listOffline(): OfflineItem[] {
  try {
    const list = JSON.parse(localStorage.getItem(INDEX_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeIndex(list: OfflineItem[]) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event('ld-offline-change'));
}

export function isOffline(share: string, path: string): boolean {
  return listOffline().some((i) => i.share === share && i.path === path);
}

async function dir() {
  const root = await navigator.storage.getDirectory();
  return await root.getDirectoryHandle('ld-offline', { create: true });
}

export async function downloadOffline(
  share: string,
  path: string,
  url: string,
  onProgress: (ratio: number) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!offlineSupported()) throw new Error('Este navegador não permite guardar arquivos para ver offline.');
  await navigator.storage.persist?.().catch(() => false);
  const res = await fetch(url, { credentials: 'same-origin', signal });
  if (!res.ok || !res.body) throw new Error('Não foi possível baixar do computador.');
  const total = Number(res.headers.get('content-length') || 0);
  const est = await navigator.storage.estimate?.().catch(() => null);
  if (est && est.quota && total && est.quota - (est.usage ?? 0) < total * 1.05) {
    throw new Error('Pouco espaço livre no celular para este arquivo.');
  }
  const d = await dir();
  const id = fileId(share, path);
  const handle = await d.getFileHandle(id, { create: true });
  const writable = await handle.createWritable();
  let done = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      await writable.write(value);
      done += value.byteLength;
      if (total) onProgress(done / total);
    }
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    await d.removeEntry(id).catch(() => {});
    throw err;
  }
  const list = listOffline().filter((i) => !(i.share === share && i.path === path));
  list.push({ share, path, name: path.split('/').pop() || path, size: done, savedAt: Date.now() });
  writeIndex(list);
}

export async function getOfflineFile(share: string, path: string): Promise<File | null> {
  if (!offlineSupported() || !isOffline(share, path)) return null;
  try {
    const d = await dir();
    return await (await d.getFileHandle(fileId(share, path))).getFile();
  } catch {
    return null;
  }
}

export async function removeOffline(share: string, path: string): Promise<void> {
  try {
    const d = await dir();
    await d.removeEntry(fileId(share, path));
  } catch {
    // already gone
  }
  writeIndex(listOffline().filter((i) => !(i.share === share && i.path === path)));
}
