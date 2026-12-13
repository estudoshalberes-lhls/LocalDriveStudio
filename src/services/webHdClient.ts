import { useEffect, useState } from 'react';
import type { LocalEntry } from '../types/files';
import { classifyFile, getExtension, guessMimeType } from '../utils/fileHelpers';

/**
 * Browser-side Client engine for "HD na Rede (Web)".
 *
 * Uses pure HTTPS (/api/web-hd/client/*) with long-polling for live presence
 * & share updates and direct binary streaming for downloads, thumbnails,
 * uploads, and Studio editor saves.
 */

export interface WebHdShare {
  id: string;
  name: string;
  writable: boolean;
}

export interface WebHdRawEntry {
  name: string;
  path?: string;
  kind: 'file' | 'directory';
  size: number;
  lastModified: number;
}

export interface WebHdPeerState {
  hostId: string;
  computerName: string;
  shares: WebHdShare[];
  clientId: string;
  pairedAt: number;
  online: boolean;
  reconnecting: boolean;
  error: string | null;
}

interface StoredPeerSession {
  hostId: string;
  computerName: string;
  shares: WebHdShare[];
  clientId: string;
  clientToken: string;
  pairedAt: number;
}

const SESSION_STORAGE_KEY = 'localdrive:web-hd-client-sessions:v1';

function defaultClientName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Android/i.test(ua)) return 'Android (Web)';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone/iPad (Web)';
  if (/Windows/i.test(ua)) return 'PC Windows (Web)';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Mac (Web)';
  if (/Linux/i.test(ua)) return 'PC Linux (Web)';
  return 'Navegador Web';
}

export function extractWebPairCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      const q = u.searchParams.get('webhd');
      if (q) return extractWebPairCode(q);
      const hashMatch = u.hash.match(/webhd=([A-Za-z0-9-]+)/i);
      if (hashMatch) return extractWebPairCode(hashMatch[1]);
    } catch {
      // fall through
    }
  }
  const clean = trimmed.toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, '');
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 8)}`;
  }
  return null;
}

async function parseApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Erro HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

class WebHdPeerConnection {
  public session: StoredPeerSession;
  public online = true;
  public reconnecting = false;
  public error: string | null = null;

  private closed = false;
  private pollAbort: AbortController | null = null;
  private thumbCache = new Map<string, string>();
  private onChange: () => void;
  private onRevoked: () => void;

  constructor(
    session: StoredPeerSession,
    initialOnline: boolean,
    onChange: () => void,
    onRevoked: () => void
  ) {
    this.session = session;
    this.online = initialOnline;
    this.reconnecting = !initialOnline;
    this.onChange = onChange;
    this.onRevoked = onRevoked;
    void this.startPollLoop();
  }

  toState(): WebHdPeerState {
    return {
      hostId: this.session.hostId,
      computerName: this.session.computerName,
      shares: this.session.shares,
      clientId: this.session.clientId,
      pairedAt: this.session.pairedAt,
      online: this.online,
      reconnecting: this.reconnecting,
      error: this.error,
    };
  }

  private authHeaders(): Record<string, string> {
    return {
      'X-Host-Id': this.session.hostId,
      'X-Client-Id': this.session.clientId,
      'X-Client-Token': this.session.clientToken,
    };
  }

  private async startPollLoop(): Promise<void> {
    // On restored session, verify live status immediately
    if (!this.online) {
      try {
        const res = await fetch('/api/web-hd/client/session', {
          method: 'GET',
          headers: this.authHeaders(),
          cache: 'no-store',
        });
        if (this.closed) return;
        if (res.status === 401 || res.status === 404) {
          this.online = false;
          this.reconnecting = false;
          this.error = 'O outro computador encerrou o compartilhamento.';
          this.onChange();
          return;
        }
        const data = await parseApiJson<{
          computerName: string;
          shares: WebHdShare[];
          hostOnline: boolean;
        }>(res);
        this.session = {
          ...this.session,
          computerName: data.computerName || this.session.computerName,
          shares: Array.isArray(data.shares) ? data.shares : this.session.shares,
        };
        this.online = Boolean(data.hostOnline);
        this.reconnecting = false;
        this.error = this.online ? null : 'O computador hospedeiro está offline.';
        this.onChange();
      } catch {
        // continue into poll loop
      }
    }

    while (!this.closed) {
      const ctrl = new AbortController();
      this.pollAbort = ctrl;
      try {
        const res = await fetch('/api/web-hd/client/poll', {
          method: 'GET',
          headers: this.authHeaders(),
          signal: ctrl.signal,
          cache: 'no-store',
        });
        if (this.closed) return;

        if (res.status === 401 || res.status === 404) {
          this.online = false;
          this.reconnecting = false;
          this.error =
            res.status === 401
              ? 'Acesso revogado ou sessão expirada.'
              : 'O computador hospedeiro encerrou o compartilhamento.';
          this.onChange();
          if (res.status === 401) {
            this.closed = true;
            this.onRevoked();
          }
          return;
        }

        const data = await parseApiJson<{
          events?: Array<Record<string, unknown>>;
          hostOnline?: boolean;
          computerName?: string;
          shares?: WebHdShare[];
        }>(res);

        let changed = false;
        if (typeof data.computerName === 'string' && data.computerName !== this.session.computerName) {
          this.session = { ...this.session, computerName: data.computerName };
          changed = true;
        }
        if (Array.isArray(data.shares)) {
          const prevJson = JSON.stringify(this.session.shares);
          const nextJson = JSON.stringify(data.shares);
          if (prevJson !== nextJson) {
            this.session = { ...this.session, shares: data.shares };
            changed = true;
          }
        }
        if (typeof data.hostOnline === 'boolean' && data.hostOnline !== this.online) {
          this.online = data.hostOnline;
          this.reconnecting = false;
          this.error = this.online ? null : 'O computador hospedeiro está offline.';
          changed = true;
        }

        for (const ev of data.events ?? []) {
          const type = String(ev.type || '');
          if (type === 'shares-updated') {
            this.session = {
              ...this.session,
              computerName: String(ev.computerName || this.session.computerName),
              shares: Array.isArray(ev.shares) ? (ev.shares as WebHdShare[]) : this.session.shares,
            };
            this.online = true;
            this.reconnecting = false;
            this.error = null;
            changed = true;
          } else if (type === 'host-offline') {
            this.online = false;
            this.reconnecting = false;
            this.error =
              typeof ev.reason === 'string'
                ? ev.reason
                : 'O computador hospedeiro encerrou o compartilhamento.';
            changed = true;
            this.onChange();
            return;
          } else if (type === 'revoked') {
            this.online = false;
            this.reconnecting = false;
            this.error =
              typeof ev.reason === 'string'
                ? ev.reason
                : 'Acesso revogado pelo computador hospedeiro.';
            this.closed = true;
            this.onChange();
            this.onRevoked();
            return;
          }
        }

        if (changed) this.onChange();
      } catch {
        if (ctrl.signal.aborted || this.closed) return;
        this.reconnecting = true;
        this.onChange();
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  }

  async rpc<T>(op: string, shareId: string, params: Record<string, unknown> = {}): Promise<T> {
    const res = await fetch('/api/web-hd/client/rpc', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders(),
      },
      body: JSON.stringify({ op, shareId, params }),
      cache: 'no-store',
    });
    const data = await parseApiJson<{ ok: boolean; data?: T; error?: string }>(res);
    if (!data.ok) {
      throw new Error(data.error || 'Falha na operação remota.');
    }
    return data.data as T;
  }

  async readFile(
    shareId: string,
    relPath: string,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<Blob> {
    const res = await fetch('/api/web-hd/client/file-download', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders(),
      },
      body: JSON.stringify({ shareId, path: relPath, kind: 'file' }),
      cache: 'no-store',
    });

    if (!res.ok) {
      await parseApiJson(res);
      throw new Error(`Erro HTTP ${res.status}`);
    }

    const total = Number(res.headers.get('Content-Length') || 0);
    const mime = res.headers.get('Content-Type') || 'application/octet-stream';
    if (!res.body || !onProgress) {
      const blob = await res.blob();
      onProgress?.(blob.size, blob.size);
      return blob;
    }

    const reader = res.body.getReader();
    const chunks: Array<Uint8Array<ArrayBuffer>> = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
        copy.set(value);
        chunks.push(copy);
        loaded += copy.byteLength;
        onProgress(loaded, total);
      }
    }
    return new Blob(chunks, { type: mime });
  }

  async readThumbnail(shareId: string, relPath: string, size = 280): Promise<string> {
    const cacheKey = `${shareId}:${relPath}:${size}`;
    const existing = this.thumbCache.get(cacheKey);
    if (existing) return existing;

    const res = await fetch('/api/web-hd/client/file-download', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.authHeaders(),
      },
      body: JSON.stringify({ shareId, path: relPath, kind: 'thumb', size }),
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`Falha ao carregar miniatura (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (this.thumbCache.size > 200) {
      const firstKey = this.thumbCache.keys().next().value;
      if (firstKey) {
        const oldUrl = this.thumbCache.get(firstKey);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        this.thumbCache.delete(firstKey);
      }
    }
    this.thumbCache.set(cacheKey, url);
    return url;
  }

  uploadFile(
    shareId: string,
    relPath: string,
    blob: Blob,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<void> {
    const url = `/api/web-hd/client/file-upload?shareId=${encodeURIComponent(
      shareId
    )}&path=${encodeURIComponent(relPath)}`;

    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', url, true);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('X-Host-Id', this.session.hostId);
      xhr.setRequestHeader('X-Client-Id', this.session.clientId);
      xhr.setRequestHeader('X-Client-Token', this.session.clientToken);

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          onProgress?.(ev.loaded, ev.total);
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const parsed = xhr.responseText ? JSON.parse(xhr.responseText) : { ok: true };
            if (parsed && parsed.ok === false) {
              reject(new Error(parsed.error || 'Falha ao gravar arquivo no HD remoto.'));
              return;
            }
          } catch {
            // ok
          }
          onProgress?.(blob.size, blob.size);
          resolve();
        } else {
          let message = `Falha no envio (HTTP ${xhr.status}).`;
          try {
            const parsed = JSON.parse(xhr.responseText);
            if (parsed?.error) message = parsed.error;
          } catch {
            // ignore
          }
          reject(new Error(message));
        }
      };

      xhr.onerror = () => reject(new Error('Falha de rede durante o envio do arquivo.'));
      xhr.onabort = () => reject(new Error('Envio cancelado.'));
      xhr.send(blob);
    });
  }

  disconnect(): void {
    this.closed = true;
    this.pollAbort?.abort();
    this.pollAbort = null;
    for (const url of this.thumbCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.thumbCache.clear();
  }
}

class WebHdClientManager {
  private peers = new Map<string, WebHdPeerConnection>();
  private listeners = new Set<() => void>();
  private cachedList: WebHdPeerState[] | null = null;
  private restored = false;

  private restoreFromSession(): void {
    if (this.restored || typeof window === 'undefined') return;
    this.restored = true;
    try {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (
          item &&
          typeof item.hostId === 'string' &&
          typeof item.clientId === 'string' &&
          typeof item.clientToken === 'string'
        ) {
          const session: StoredPeerSession = {
            hostId: item.hostId,
            computerName: String(item.computerName || 'PC Remoto'),
            shares: Array.isArray(item.shares) ? item.shares : [],
            clientId: item.clientId,
            clientToken: item.clientToken,
            pairedAt: Number(item.pairedAt || Date.now()),
          };
          const conn = new WebHdPeerConnection(
            session,
            false,
            () => this.emit(),
            () => this.removePeer(session.hostId)
          );
          this.peers.set(session.hostId, conn);
        }
      }
    } catch {
      // ignore corrupted session storage
    }
  }

  private persistSessions(): void {
    if (typeof window === 'undefined') return;
    try {
      const list = [...this.peers.values()].map((p) => p.session);
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  }

  subscribe(listener: () => void): () => void {
    this.restoreFromSession();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getPeers(): WebHdPeerState[] {
    this.restoreFromSession();
    if (!this.cachedList) {
      this.cachedList = [...this.peers.values()].map((p) => p.toState());
    }
    return this.cachedList;
  }

  private emit(): void {
    this.cachedList = null;
    this.persistSessions();
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  getConnection(hostId: string): WebHdPeerConnection {
    this.restoreFromSession();
    const conn = this.peers.get(hostId);
    if (!conn) throw new Error('Computador remoto não conectado.');
    return conn;
  }

  async pair(rawCodeOrUrl: string, clientName?: string): Promise<WebHdPeerState> {
    this.restoreFromSession();
    const pairCode = extractWebPairCode(rawCodeOrUrl);
    if (!pairCode) {
      throw new Error(
        'Código inválido. Digite os 8 caracteres exibidos no outro PC (ex.: AB34-CD56).'
      );
    }

    const res = await fetch('/api/web-hd/client/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairCode,
        clientName: (clientName || defaultClientName()).trim().slice(0, 64),
      }),
      cache: 'no-store',
    });

    const data = await parseApiJson<{
      hostId: string;
      computerName: string;
      shares: WebHdShare[];
      clientId: string;
      clientToken: string;
      pairedAt: number;
    }>(res);

    const session: StoredPeerSession = {
      hostId: data.hostId,
      computerName: data.computerName || 'PC Remoto',
      shares: Array.isArray(data.shares) ? data.shares : [],
      clientId: data.clientId,
      clientToken: data.clientToken,
      pairedAt: Number(data.pairedAt || Date.now()),
    };

    const prev = this.peers.get(session.hostId);
    prev?.disconnect();
    const conn = new WebHdPeerConnection(
      session,
      true,
      () => this.emit(),
      () => this.removePeer(session.hostId)
    );
    this.peers.set(session.hostId, conn);
    this.emit();
    return conn.toState();
  }

  removePeer(hostId: string): void {
    const conn = this.peers.get(hostId);
    if (!conn) return;
    this.peers.delete(hostId);
    conn.disconnect();
    this.emit();
  }

  async listDirectory(
    hostId: string,
    shareId: string,
    relPath = ''
  ): Promise<{ share: string; path: string; writable: boolean; entries: WebHdRawEntry[] }> {
    return this.getConnection(hostId).rpc('list', shareId, { path: relPath });
  }

  async searchShare(
    hostId: string,
    shareId: string,
    q: string
  ): Promise<{ share: string; query: string; truncated: boolean; entries: WebHdRawEntry[] }> {
    return this.getConnection(hostId).rpc('search', shareId, { q });
  }

  async readFile(
    hostId: string,
    shareId: string,
    relPath: string,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<Blob> {
    return this.getConnection(hostId).readFile(shareId, relPath, onProgress);
  }

  async readThumbnail(hostId: string, shareId: string, relPath: string, size = 280): Promise<string> {
    return this.getConnection(hostId).readThumbnail(shareId, relPath, size);
  }

  async uploadFile(
    hostId: string,
    shareId: string,
    relPath: string,
    blob: Blob,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<void> {
    return this.getConnection(hostId).uploadFile(shareId, relPath, blob, onProgress);
  }

  async createFolder(hostId: string, shareId: string, relPath: string): Promise<void> {
    await this.getConnection(hostId).rpc('mkdir', shareId, { path: relPath });
  }

  async renameItem(
    hostId: string,
    shareId: string,
    relPath: string,
    newName: string
  ): Promise<void> {
    await this.getConnection(hostId).rpc('rename', shareId, { path: relPath, newName });
  }

  async deleteItem(hostId: string, shareId: string, relPath: string): Promise<void> {
    await this.getConnection(hostId).rpc('delete', shareId, { path: relPath });
  }
}

export const webHdClient = new WebHdClientManager();

export function useWebHdPeers(): WebHdPeerState[] {
  const [peers, setPeers] = useState<WebHdPeerState[]>(() => webHdClient.getPeers());
  useEffect(() => {
    setPeers(webHdClient.getPeers());
    return webHdClient.subscribe(() => {
      setPeers(webHdClient.getPeers());
    });
  }, []);
  return peers;
}

export function materializeWebHdFileAsLocalEntry(opts: {
  hostId: string;
  shareId: string;
  relPath: string;
  name: string;
  size: number;
  lastModified: number;
  writable: boolean;
  thumbnailUrl?: string;
}): LocalEntry {
  const { hostId, shareId, relPath, name, size, lastModified, writable, thumbnailUrl } = opts;
  const extension = getExtension(name);
  const { category, editorKind } = classifyFile(name, 'file');
  const normalizedRel = relPath.replace(/^\/+/, '');
  const virtualPath = `webhd://${hostId}/${shareId}/${normalizedRel}`;
  const parentParts = normalizedRel.split('/');
  parentParts.pop();
  const parentPath = `webhd://${hostId}/${shareId}/${parentParts.join('/')}`;

  const loader = async (): Promise<File> => {
    const blob = await webHdClient.readFile(hostId, shareId, normalizedRel);
    return new File([blob], name, {
      type: blob.type || 'application/octet-stream',
      lastModified: lastModified || Date.now(),
    });
  };

  const writer = writable
    ? async (
        data: Blob,
        options?: {
          onProgress?: (bytesWritten: number, totalBytes: number) => void;
          signal?: AbortSignal;
        }
      ): Promise<{ size: number; lastModified: number }> => {
        await webHdClient.uploadFile(hostId, shareId, normalizedRel, data, options?.onProgress);
        return {
          size: data.size,
          lastModified: Date.now(),
        };
      }
    : undefined;

  return {
    name,
    path: virtualPath,
    parentPath,
    kind: 'file',
    size,
    lastModified,
    extension,
    mimeType: guessMimeType(extension),
    category,
    editorKind,
    externalFileLoader: loader,
    externalFileWriter: writer,
    externalThumbnailUrl: thumbnailUrl,
  };
}
