import type { LocalEntry } from '../types/files';
import {
  classifyFile,
  getExtension,
  guessMimeType,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from '../utils/fileHelpers';

export interface NetworkHdPeer {
  id: string;
  name: string;
  computer: string;
  host: string;
  port: number;
  pairedAt: number;
  lastSeen: number;
}

export interface NetworkHdShare {
  id: string;
  name: string;
  writable: boolean;
}

export interface NetworkHdStatusResponse {
  available: boolean;
  computer: string;
  peers: NetworkHdPeer[];
}

export interface DiscoveredLanHost {
  address: string;
  port: number;
  computer: string;
  sharesCount: number;
}

export interface NetworkHdRawEntry {
  name: string;
  kind: 'file' | 'directory';
  size: number;
  lastModified: number;
  /** Present on recursive search results */
  path?: string;
  parentPath?: string;
}

export interface NetworkHdSessionResponse {
  computer: string;
  shares: NetworkHdShare[];
  organizer?: boolean;
}

export function isNetworkHdEntryPath(path: string): boolean {
  return path.startsWith('lan://') || path.startsWith('webhd://');
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg =
      (data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : null) || `Erro HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchNetworkHdStatus(): Promise<NetworkHdStatusResponse> {
  const res = await fetch('/api/network-hd/status', { cache: 'no-store' });
  return parseJsonOrThrow<NetworkHdStatusResponse>(res);
}

export async function discoverNetworkHdHosts(): Promise<DiscoveredLanHost[]> {
  const res = await fetch('/api/network-hd/discover', { cache: 'no-store' });
  const data = await parseJsonOrThrow<{ hosts: DiscoveredLanHost[] }>(res);
  return Array.isArray(data.hosts) ? data.hosts : [];
}

export async function pairNetworkHdPeer(input: {
  pairingUrl?: string;
  host?: string;
  port?: number;
  code?: string;
  customName?: string;
}): Promise<{ peer: NetworkHdPeer; shares: NetworkHdShare[] }> {
  const res = await fetch('/api/network-hd/pair', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-LocalDrive-Client': '1',
    },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<{ peer: NetworkHdPeer; shares: NetworkHdShare[] }>(res);
}

export async function removeNetworkHdPeer(peerId: string): Promise<void> {
  const res = await fetch(`/api/network-hd/peers/${encodeURIComponent(peerId)}`, {
    method: 'DELETE',
    headers: { 'X-LocalDrive-Client': '1' },
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function fetchNetworkHdPeerSession(
  peerId: string
): Promise<NetworkHdSessionResponse> {
  const res = await fetch(
    `/api/network-hd/peers/${encodeURIComponent(peerId)}/session`,
    { cache: 'no-store' }
  );
  return parseJsonOrThrow<NetworkHdSessionResponse>(res);
}

export async function listNetworkHdDirectory(
  peerId: string,
  shareId: string,
  relPath: string
): Promise<NetworkHdRawEntry[]> {
  const qs = new URLSearchParams({ share: shareId, path: relPath });
  const res = await fetch(
    `/api/network-hd/peers/${encodeURIComponent(peerId)}/list?${qs.toString()}`,
    { cache: 'no-store' }
  );
  const data = await parseJsonOrThrow<{ entries: NetworkHdRawEntry[] }>(res);
  return Array.isArray(data.entries) ? data.entries : [];
}

export async function searchNetworkHdShare(
  peerId: string,
  shareId: string,
  query: string
): Promise<{ entries: NetworkHdRawEntry[]; truncated: boolean }> {
  const qs = new URLSearchParams({ share: shareId, q: query });
  const res = await fetch(
    `/api/network-hd/peers/${encodeURIComponent(peerId)}/search?${qs.toString()}`,
    { cache: 'no-store' }
  );
  return parseJsonOrThrow<{ entries: NetworkHdRawEntry[]; truncated: boolean }>(res);
}

export function buildNetworkHdFileUrl(
  peerId: string,
  shareId: string,
  relPath: string,
  download = false
): string {
  const qs = new URLSearchParams({ share: shareId, path: relPath });
  if (download) qs.set('download', '1');
  return `/api/network-hd/peers/${encodeURIComponent(peerId)}/file?${qs.toString()}`;
}

export function buildNetworkHdStreamUrl(
  peerId: string,
  shareId: string,
  relPath: string,
  startSec = 0
): string {
  const qs = new URLSearchParams({ share: shareId, path: relPath });
  if (startSec > 0) qs.set('t', String(Math.floor(startSec)));
  return `/api/network-hd/peers/${encodeURIComponent(peerId)}/stream?${qs.toString()}`;
}

export function buildNetworkHdThumbUrl(
  peerId: string,
  shareId: string,
  relPath: string
): string {
  const qs = new URLSearchParams({ share: shareId, path: relPath });
  return `/api/network-hd/peers/${encodeURIComponent(peerId)}/thumb?${qs.toString()}`;
}

/**
 * Uploads to the other PC in sequential 4 MB blocks through the local
 * proxy. A dropped connection retries the current block and resumes from
 * the offset the other computer reports, instead of restarting the file.
 */
export async function uploadFileToNetworkHd(opts: {
  peerId: string;
  shareId: string;
  relPath: string;
  data: Blob;
  mode: 'new' | 'replace';
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; name: string; size: number; lastModified: number }> {
  const CHUNK = 4 * 1024 * 1024;
  const uploadId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const qs = new URLSearchParams({ share: opts.shareId, path: opts.relPath, mode: opts.mode });
  const url = `/api/network-hd/peers/${encodeURIComponent(opts.peerId)}/file?${qs.toString()}`;

  const sendChunk = (start: number, end: number) =>
    new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', url, true);
      xhr.setRequestHeader('X-LocalDrive-Client', '1');
      xhr.setRequestHeader('Content-Type', opts.data.type || 'application/octet-stream');
      xhr.setRequestHeader('X-LocalDrive-Upload-Id', uploadId);
      xhr.setRequestHeader(
        'Content-Range',
        opts.data.size === 0 ? 'bytes */0' : `bytes ${start}-${end}/${opts.data.size}`
      );
      const onAbort = () => xhr.abort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) opts.onProgress?.(start + ev.loaded, opts.data.size);
      };
      xhr.onerror = () => {
        opts.signal?.removeEventListener('abort', onAbort);
        reject(new Error('Falha de rede ao enviar arquivo para o outro PC.'));
      };
      xhr.onabort = () => {
        opts.signal?.removeEventListener('abort', onAbort);
        reject(new Error('Envio cancelado.'));
      };
      xhr.onload = () => {
        opts.signal?.removeEventListener('abort', onAbort);
        let parsed: Record<string, unknown> = {};
        try {
          parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        } catch {
          parsed = {};
        }
        resolve({ status: xhr.status, body: parsed });
      };
      xhr.send(opts.data.size === 0 ? opts.data : opts.data.slice(start, end + 1));
    });

  let offset = 0;
  let failures = 0;
  for (;;) {
    if (opts.signal?.aborted) throw new Error('Envio cancelado.');
    const end = opts.data.size === 0 ? -1 : Math.min(opts.data.size - 1, offset + CHUNK - 1);
    try {
      const { status, body } = await sendChunk(offset, end);
      if (status >= 200 && status < 300) {
        failures = 0;
        if (body.complete === true || opts.data.size === 0) {
          opts.onProgress?.(opts.data.size, opts.data.size);
          return {
            ok: true,
            name: String(body.name || opts.relPath.split('/').pop() || ''),
            size: Number(body.size ?? opts.data.size),
            lastModified: Number(body.lastModified ?? Date.now()),
          };
        }
        offset = typeof body.received === 'number' ? body.received : end + 1;
        continue;
      }
      if (status === 409 && typeof body.received === 'number' && body.received >= 0 && failures < 10) {
        offset = Math.min(body.received, opts.data.size);
        failures += 1;
        continue;
      }
      throw new Error(
        typeof body.error === 'string' ? body.error : `Erro ao gravar arquivo (HTTP ${status}).`
      );
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : '';
      if (!msg.startsWith('Falha de rede')) throw err;
      failures += 1;
      if (failures > 5) throw err;
      await new Promise((r) => setTimeout(r, 500 * failures));
    }
  }
}

export async function createNetworkHdFolder(
  peerId: string,
  shareId: string,
  parentRelPath: string,
  folderName: string
): Promise<void> {
  const qs = new URLSearchParams({
    share: shareId,
    path: parentRelPath,
    name: folderName,
  });
  const res = await fetch(
    `/api/network-hd/peers/${encodeURIComponent(peerId)}/mkdir?${qs.toString()}`,
    {
      method: 'POST',
      headers: { 'X-LocalDrive-Client': '1' },
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function renameNetworkHdItem(
  peerId: string,
  shareId: string,
  relPath: string,
  newName: string
): Promise<void> {
  const qs = new URLSearchParams({
    share: shareId,
    path: relPath,
    name: newName,
  });
  const res = await fetch(
    `/api/network-hd/peers/${encodeURIComponent(peerId)}/rename?${qs.toString()}`,
    {
      method: 'POST',
      headers: { 'X-LocalDrive-Client': '1' },
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function moveNetworkHdItem(
  peerId: string,
  shareId: string,
  relPath: string,
  destRelPath: string
): Promise<void> {
  const qs = new URLSearchParams({
    share: shareId,
    path: relPath,
    dest: destRelPath,
  });
  const res = await fetch(
    `/api/network-hd/peers/${encodeURIComponent(peerId)}/move?${qs.toString()}`,
    {
      method: 'POST',
      headers: { 'X-LocalDrive-Client': '1' },
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function deleteNetworkHdItem(
  peerId: string,
  shareId: string,
  relPath: string
): Promise<void> {
  const qs = new URLSearchParams({ share: shareId, path: relPath });
  const res = await fetch(
    `/api/network-hd/peers/${encodeURIComponent(peerId)}/delete?${qs.toString()}`,
    {
      method: 'POST',
      headers: { 'X-LocalDrive-Client': '1' },
    }
  );
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

/**
 * Converts a remote LAN HD file into a full LocalEntry compatible with
 * all LocalDrive Studio editors, photo gallery, PDF viewer, audio player,
 * and direct atomic saving back to the remote PC over LAN.
 */
export function materializeNetworkFileAsLocalEntry(opts: {
  peer: NetworkHdPeer;
  share: NetworkHdShare;
  item: NetworkHdRawEntry;
  relPath: string;
}): LocalEntry {
  const { peer, share, item, relPath } = opts;
  const cleanRel = relPath.replace(/^\/+|\/+$/g, '');
  const parentRel = cleanRel.includes('/')
    ? cleanRel.slice(0, cleanRel.lastIndexOf('/'))
    : '';
  const extension = getExtension(item.name);
  const { category, editorKind } = classifyFile(item.name, item.kind);
  const mimeType = guessMimeType(item.name);
  const fileUrl = buildNetworkHdFileUrl(peer.id, share.id, cleanRel, false);
  const supportsThumb =
    item.kind === 'file' &&
    (isImageExtension(extension) ||
      isVideoExtension(extension) ||
      isAudioExtension(extension));

  const virtualPath = `lan://${peer.id}/${share.id}/${cleanRel}`;
  const virtualParentPath = parentRel
    ? `lan://${peer.id}/${share.id}/${parentRel}`
    : `lan://${peer.id}/${share.id}`;

  return {
    path: virtualPath,
    parentPath: virtualParentPath,
    name: item.name,
    kind: item.kind,
    extension,
    category,
    editorKind,
    size: item.size,
    lastModified: item.lastModified,
    mimeType,
    externalThumbnailUrl: supportsThumb
      ? buildNetworkHdThumbUrl(peer.id, share.id, cleanRel)
      : null,
    externalFileLoader:
      item.kind === 'file'
        ? async () => {
            const res = await fetch(fileUrl, { cache: 'no-store' });
            if (!res.ok) {
              throw new Error(`Não foi possível abrir "${item.name}" do HD da rede.`);
            }
            const blob = await res.blob();
            return new File([blob], item.name, {
              type: blob.type || mimeType || 'application/octet-stream',
              lastModified: item.lastModified || Date.now(),
            });
          }
        : undefined,
    externalFileWriter:
      item.kind === 'file' && share.writable
        ? async (blob, writeOpts) => {
            const saved = await uploadFileToNetworkHd({
              peerId: peer.id,
              shareId: share.id,
              relPath: cleanRel,
              data: blob,
              mode: 'replace',
              onProgress: writeOpts?.onProgress,
              signal: writeOpts?.signal,
            });
            return {
              size: saved.size,
              lastModified: saved.lastModified,
            };
          }
        : undefined,
  };
}
