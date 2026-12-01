/** Client for the local-network transfer routes served by the LocalDrive server (server/lanTransfer.ts). */

export interface LanAddress {
  address: string;
  interface: string;
}

export type LanAvailability =
  | { available: true; port: number; addresses: LanAddress[]; ttlMs: number }
  | { available: false; reason: 'no-server' | 'no-network' };

export interface LanFile {
  id: string;
  name: string;
  size: number;
  addedAt: number;
}

export interface LanShare {
  token: string;
  expiresAt: number;
  files: LanFile[];
}

export async function getLanAvailability(): Promise<LanAvailability> {
  try {
    const res = await fetch('/api/lan/info', { headers: { Accept: 'application/json' } });
    const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
    if (!res.ok || !isJson) return { available: false, reason: 'no-server' };
    const info = (await res.json()) as { port: number; addresses: LanAddress[]; ttlMs: number };
    if (!info.addresses?.length) return { available: false, reason: 'no-network' };
    return { available: true, port: info.port, addresses: info.addresses, ttlMs: info.ttlMs };
  } catch {
    return { available: false, reason: 'no-server' };
  }
}

export function lanUrl(address: string, port: number, path: string): string {
  const host = address.includes(':') ? `[${address}]` : address;
  return `http://${host}${port && port !== 80 ? `:${port}` : ''}${path}`;
}

/** Uploads files to the local server (same machine) and returns the share session. */
export function createLanShare(
  files: File[],
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal
): Promise<LanShare> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const f of files) form.append('files', f, f.name);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/lan/shares');
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response as LanShare);
      else reject(new Error((xhr.response as { error?: string } | null)?.error ?? `Falha ao preparar o envio (HTTP ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error('O servidor local do LocalDrive não respondeu.'));
    xhr.onabort = () => reject(new DOMException('Cancelado', 'AbortError'));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

export async function createLanInbox(): Promise<{ token: string; expiresAt: number }> {
  const res = await fetch('/api/lan/inboxes', { method: 'POST' });
  if (!res.ok) throw new Error('Não foi possível preparar o recebimento.');
  return res.json();
}

/** Returns null when the inbox expired. */
export async function listLanInbox(token: string): Promise<{ expiresAt: number; files: LanFile[] } | null> {
  const res = await fetch(`/api/lan/inboxes/${token}`);
  if (!res.ok) throw new Error('Não foi possível consultar os arquivos recebidos.');
  const data = (await res.json()) as { expired: boolean; expiresAt: number; files: LanFile[] };
  return data.expired ? null : data;
}

export async function fetchLanInboxFile(token: string, file: LanFile): Promise<File> {
  const res = await fetch(`/api/lan/inboxes/${token}/files/${file.id}`);
  if (!res.ok) throw new Error(`Não foi possível baixar ${file.name}.`);
  const blob = await res.blob();
  return new File([blob], file.name, { type: blob.type, lastModified: file.addedAt });
}

export async function endLanSession(token: string): Promise<void> {
  try {
    await fetch(`/api/lan/sessions/${token}`, { method: 'DELETE', keepalive: true });
  } catch {
    // The session expires on its own.
  }
}
