import { useEffect, useState } from 'react';
import type Peer from 'peerjs';
import type { DataConnection } from 'peerjs';
import type { LocalEntry } from '../types/files';
import { classifyFile, getExtension, guessMimeType } from '../utils/fileHelpers';
import {
  detectWebHdTransport,
  deriveP2pPeerId,
  normalizePairCode8,
  packP2pFrame,
  unpackP2pFrame,
  waitForDataChannelDrain,
  P2P_CHUNK_SIZE,
  P2P_ICE_SERVERS,
  type WebHdTransportMode,
} from './webHdP2pProtocol';

/**
 * Browser-side Client engine for "HD na Rede (Web)".
 *
 * Automatically chooses the best transport for the deployment environment:
 * - 'http-stream': pure HTTPS (/api/web-hd/client/*) with long-polling and
 *   direct binary streaming on Express/Node servers (AI Studio, Cloud Run, localhost).
 * - 'p2p-webrtc': direct DTLS-encrypted browser-to-browser WebRTC DataChannels
 *   via PeerJS signaling on Vercel / static-serverless deployments.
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
  transport?: WebHdTransportMode;
}

interface IWebHdPeerConnection {
  readonly session: StoredPeerSession;
  toState(): WebHdPeerState;
  rpc<T>(op: string, shareId: string, params?: Record<string, unknown>): Promise<T>;
  readFile(
    shareId: string,
    relPath: string,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<Blob>;
  readThumbnail(shareId: string, relPath: string, size?: number): Promise<string>;
  uploadFile(
    shareId: string,
    relPath: string,
    blob: Blob,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<void>;
  disconnect(): void;
}

const SESSION_STORAGE_KEY = 'localdrive:web-hd-client-sessions:v1';

function randomId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${hex}`;
}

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

// =============================================================================
// HTTP-Stream Peer Connection (Express / Node deployments)
// =============================================================================

class WebHdPeerConnection implements IWebHdPeerConnection {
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
    this.session = { ...session, transport: 'http-stream' };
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

// =============================================================================
// P2P WebRTC Peer Connection (Vercel / Static Serverless deployments)
// =============================================================================

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

interface PendingDownload {
  chunks: Array<Uint8Array<ArrayBuffer>>;
  loaded: number;
  total: number;
  mime: string;
  onProgress?: (loaded: number, total: number) => void;
  resolve: (blob: Blob) => void;
  reject: (err: Error) => void;
  timer: number;
}

interface PendingUpload {
  resolveReady?: () => void;
  rejectReady?: (err: Error) => void;
  readyTimer?: number;
  resolveDone?: () => void;
  rejectDone?: (err: Error) => void;
  doneTimer?: number;
}

class WebHdP2pPeerConnection implements IWebHdPeerConnection {
  public session: StoredPeerSession;
  public online = true;
  public reconnecting = false;
  public error: string | null = null;

  private peer: Peer;
  private conn: DataConnection;
  private closed = false;
  private keepAliveTimer: number | null = null;
  private thumbCache = new Map<string, string>();
  private pendingRpcs = new Map<string, PendingRpc>();
  private pendingDownloads = new Map<string, PendingDownload>();
  private pendingUploads = new Map<string, PendingUpload>();
  private onChange: () => void;
  private onRevoked: () => void;

  constructor(
    session: StoredPeerSession,
    peer: Peer,
    conn: DataConnection,
    onChange: () => void,
    onRevoked: () => void
  ) {
    this.session = { ...session, transport: 'p2p-webrtc' };
    this.peer = peer;
    this.conn = conn;
    this.onChange = onChange;
    this.onRevoked = onRevoked;

    this.conn.on('data', (raw: unknown) => this.handleData(raw));
    this.conn.on('close', () => {
      this.handleClosed('Conexão P2P encerrada pelo computador hospedeiro.');
    });
    this.conn.on('error', () => {
      this.handleClosed('Conexão P2P interrompida.');
    });

    this.keepAliveTimer = window.setInterval(() => {
      if (this.closed || !this.conn.open) return;
      try {
        this.conn.send({ type: 'ping', ts: Date.now() });
      } catch {
        // ignore
      }
    }, 20_000);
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

  private rejectAllPending(reason: string): void {
    const err = new Error(reason);
    for (const [, p] of this.pendingRpcs) {
      window.clearTimeout(p.timer);
      p.reject(err);
    }
    this.pendingRpcs.clear();

    for (const [, d] of this.pendingDownloads) {
      window.clearTimeout(d.timer);
      d.reject(err);
    }
    this.pendingDownloads.clear();

    for (const [, u] of this.pendingUploads) {
      if (u.readyTimer) window.clearTimeout(u.readyTimer);
      if (u.doneTimer) window.clearTimeout(u.doneTimer);
      u.rejectReady?.(err);
      u.rejectDone?.(err);
    }
    this.pendingUploads.clear();
  }

  private handleClosed(defaultReason: string): void {
    if (this.closed) return;
    this.online = false;
    this.reconnecting = false;
    this.error = this.error || defaultReason;
    if (this.keepAliveTimer !== null) {
      window.clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    this.rejectAllPending(this.error);
    this.onChange();
  }

  private resetDownloadTimer(transferId: string, dl: PendingDownload): void {
    window.clearTimeout(dl.timer);
    dl.timer = window.setTimeout(() => {
      this.pendingDownloads.delete(transferId);
      dl.reject(new Error('Tempo esgotado ao receber arquivo do HD remoto.'));
    }, 45_000);
  }

  private handleData(raw: unknown): void {
    if (this.closed) return;

    // Binary frame (download chunks)
    if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
      const frame = unpackP2pFrame(raw);
      if (!frame) return;
      if (frame.header.kind === 'dl-chunk') {
        const transferId = String(frame.header.transferId || '');
        const dl = this.pendingDownloads.get(transferId);
        if (!dl) return;

        if (typeof frame.header.total === 'number' && frame.header.total >= 0) {
          dl.total = frame.header.total;
        }
        if (typeof frame.header.mime === 'string' && frame.header.mime) {
          dl.mime = frame.header.mime;
        }

        if (frame.payload.byteLength > 0) {
          const copy = new Uint8Array(new ArrayBuffer(frame.payload.byteLength));
          copy.set(frame.payload);
          dl.chunks.push(copy);
          dl.loaded += copy.byteLength;
          dl.onProgress?.(dl.loaded, dl.total || dl.loaded);
        }

        if (frame.header.eof) {
          window.clearTimeout(dl.timer);
          this.pendingDownloads.delete(transferId);
          dl.onProgress?.(dl.loaded, dl.total || dl.loaded);
          dl.resolve(new Blob(dl.chunks, { type: dl.mime || 'application/octet-stream' }));
        } else {
          this.resetDownloadTimer(transferId, dl);
        }
      }
      return;
    }

    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Record<string, unknown>;
    const type = String(msg.type || '');

    if (type === 'rpc:res') {
      const reqId = String(msg.reqId || '');
      const pending = this.pendingRpcs.get(reqId);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      this.pendingRpcs.delete(reqId);
      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        pending.reject(
          new Error(typeof msg.error === 'string' ? msg.error : 'Falha na operação remota.')
        );
      }
      return;
    }

    if (type === 'dl:meta') {
      const transferId = String(msg.transferId || '');
      const dl = this.pendingDownloads.get(transferId);
      if (!dl) return;
      if (typeof msg.size === 'number') dl.total = msg.size;
      if (typeof msg.mime === 'string') dl.mime = msg.mime;
      this.resetDownloadTimer(transferId, dl);
      return;
    }

    if (type === 'dl:error') {
      const transferId = String(msg.transferId || '');
      const dl = this.pendingDownloads.get(transferId);
      if (!dl) return;
      window.clearTimeout(dl.timer);
      this.pendingDownloads.delete(transferId);
      dl.reject(
        new Error(typeof msg.error === 'string' ? msg.error : 'Falha ao ler arquivo no HD remoto.')
      );
      return;
    }

    if (type === 'upload:ready') {
      const transferId = String(msg.transferId || '');
      const up = this.pendingUploads.get(transferId);
      if (!up) return;
      if (up.readyTimer) window.clearTimeout(up.readyTimer);
      up.readyTimer = undefined;
      const resolveReady = up.resolveReady;
      const rejectReady = up.rejectReady;
      up.resolveReady = undefined;
      up.rejectReady = undefined;
      if (msg.ok) {
        resolveReady?.();
      } else {
        this.pendingUploads.delete(transferId);
        rejectReady?.(
          new Error(
            typeof msg.error === 'string' ? msg.error : 'Esta pasta não permite gravação.'
          )
        );
      }
      return;
    }

    if (type === 'upload:done') {
      const transferId = String(msg.transferId || '');
      const up = this.pendingUploads.get(transferId);
      if (!up) return;
      if (up.doneTimer) window.clearTimeout(up.doneTimer);
      this.pendingUploads.delete(transferId);
      if (msg.ok) {
        up.resolveDone?.();
      } else {
        up.rejectDone?.(
          new Error(
            typeof msg.error === 'string' ? msg.error : 'Falha ao gravar arquivo no HD remoto.'
          )
        );
      }
      return;
    }

    if (type === 'shares-updated') {
      this.session = {
        ...this.session,
        computerName:
          typeof msg.computerName === 'string' && msg.computerName
            ? msg.computerName
            : this.session.computerName,
        shares: Array.isArray(msg.shares) ? (msg.shares as WebHdShare[]) : this.session.shares,
      };
      this.online = true;
      this.reconnecting = false;
      this.error = null;
      this.onChange();
      return;
    }

    if (type === 'host-offline') {
      const reason =
        typeof msg.reason === 'string'
          ? msg.reason
          : 'O computador hospedeiro encerrou o compartilhamento.';
      this.error = reason;
      this.handleClosed(reason);
      return;
    }

    if (type === 'revoked') {
      const reason =
        typeof msg.reason === 'string'
          ? msg.reason
          : 'Acesso revogado pelo computador hospedeiro.';
      this.error = reason;
      this.handleClosed(reason);
      this.closed = true;
      this.onRevoked();
    }
  }

  rpc<T>(op: string, shareId: string, params: Record<string, unknown> = {}): Promise<T> {
    if (this.closed || !this.online || !this.conn.open) {
      return Promise.reject(new Error('O computador hospedeiro está offline.'));
    }
    const reqId = randomId('rpc');
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingRpcs.delete(reqId);
        reject(new Error('Tempo esgotado na operação remota.'));
      }, 30_000);
      this.pendingRpcs.set(reqId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      try {
        this.conn.send({ type: 'rpc', reqId, op, shareId, params });
      } catch (err) {
        window.clearTimeout(timer);
        this.pendingRpcs.delete(reqId);
        reject(err instanceof Error ? err : new Error('Falha ao enviar comando P2P.'));
      }
    });
  }

  private pullBlob(
    shareId: string,
    relPath: string,
    kind: 'file' | 'thumb',
    size: number,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<Blob> {
    if (this.closed || !this.online || !this.conn.open) {
      return Promise.reject(new Error('O computador hospedeiro está offline.'));
    }
    const transferId = randomId('dl');
    return new Promise<Blob>((resolve, reject) => {
      const dl: PendingDownload = {
        chunks: [],
        loaded: 0,
        total: 0,
        mime: kind === 'thumb' ? 'image/jpeg' : 'application/octet-stream',
        onProgress,
        resolve,
        reject,
        timer: 0,
      };
      this.resetDownloadTimer(transferId, dl);
      this.pendingDownloads.set(transferId, dl);
      try {
        this.conn.send({
          type: 'file-pull',
          transferId,
          shareId,
          path: relPath,
          kind,
          size,
        });
      } catch (err) {
        window.clearTimeout(dl.timer);
        this.pendingDownloads.delete(transferId);
        reject(err instanceof Error ? err : new Error('Falha ao solicitar arquivo P2P.'));
      }
    });
  }

  readFile(
    shareId: string,
    relPath: string,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<Blob> {
    return this.pullBlob(shareId, relPath, 'file', 0, onProgress);
  }

  async readThumbnail(shareId: string, relPath: string, size = 280): Promise<string> {
    const cacheKey = `${shareId}:${relPath}:${size}`;
    const existing = this.thumbCache.get(cacheKey);
    if (existing) return existing;

    const blob = await this.pullBlob(shareId, relPath, 'thumb', size);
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

  async uploadFile(
    shareId: string,
    relPath: string,
    blob: Blob,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<void> {
    if (this.closed || !this.online || !this.conn.open) {
      throw new Error('O computador hospedeiro está offline.');
    }

    const transferId = randomId('up');
    const up: PendingUpload = {};
    this.pendingUploads.set(transferId, up);

    // Step 1: Request upload permission & writable stream on Host
    await new Promise<void>((resolve, reject) => {
      up.resolveReady = resolve;
      up.rejectReady = reject;
      up.readyTimer = window.setTimeout(() => {
        this.pendingUploads.delete(transferId);
        reject(new Error('Tempo esgotado ao iniciar envio para o HD remoto.'));
      }, 15_000);
      try {
        this.conn.send({
          type: 'upload-init',
          transferId,
          shareId,
          path: relPath,
          size: blob.size,
        });
      } catch (err) {
        window.clearTimeout(up.readyTimer);
        this.pendingUploads.delete(transferId);
        reject(err instanceof Error ? err : new Error('Falha ao iniciar envio P2P.'));
      }
    });

    // Step 2: Prepare completion promise BEFORE sending final EOF chunk
    const donePromise = new Promise<void>((resolve, reject) => {
      up.resolveDone = resolve;
      up.rejectDone = reject;
    });

    const isAborted = () => this.closed || !this.online || !this.conn.open;
    const dc = this.conn.dataChannel;

    try {
      if (blob.size === 0) {
        const frame = packP2pFrame(
          { kind: 'upload-chunk', transferId, eof: true },
          new Uint8Array(0)
        );
        this.conn.send(frame.buffer);
        onProgress?.(0, 0);
      } else {
        let offset = 0;
        while (offset < blob.size) {
          if (isAborted()) {
            throw new Error('Conexão P2P encerrada durante o envio.');
          }
          const end = Math.min(offset + P2P_CHUNK_SIZE, blob.size);
          const eof = end >= blob.size;
          const sliceBuf = await blob.slice(offset, end).arrayBuffer();
          await waitForDataChannelDrain(dc, isAborted);
          if (isAborted()) {
            throw new Error('Conexão P2P encerrada durante o envio.');
          }
          const frame = packP2pFrame(
            { kind: 'upload-chunk', transferId, eof },
            new Uint8Array(sliceBuf)
          );
          this.conn.send(frame.buffer);
          offset = end;
          onProgress?.(offset, blob.size);
        }
      }

      // Start confirmation timeout once all chunks have been queued
      up.doneTimer = window.setTimeout(() => {
        this.pendingUploads.delete(transferId);
        up.rejectDone?.(new Error('Tempo esgotado ao confirmar gravação no HD remoto.'));
      }, 45_000);

      await donePromise;
    } catch (err) {
      if (up.doneTimer) window.clearTimeout(up.doneTimer);
      this.pendingUploads.delete(transferId);
      try {
        if (this.conn.open) {
          this.conn.send({ type: 'upload-abort', transferId });
        }
      } catch {
        // ignore
      }
      throw err;
    }
  }

  disconnect(): void {
    this.closed = true;
    this.online = false;
    if (this.keepAliveTimer !== null) {
      window.clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    this.rejectAllPending('Desconectado pelo usuário.');
    for (const url of this.thumbCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.thumbCache.clear();
    try {
      this.conn.close();
    } catch {
      // ignore
    }
    try {
      if (!this.peer.destroyed) this.peer.destroy();
    } catch {
      // ignore
    }
  }
}

// =============================================================================
// Unified Client Manager (Dual-Transport)
// =============================================================================

class WebHdClientManager {
  private peers = new Map<string, IWebHdPeerConnection>();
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
          item.transport !== 'p2p-webrtc' &&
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
            transport: 'http-stream',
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
      // Only persist HTTP-stream sessions; P2P channels are live browser-to-browser connections
      const list = [...this.peers.values()]
        .map((p) => p.session)
        .filter((s) => s.transport !== 'p2p-webrtc');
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

  getConnection(hostId: string): IWebHdPeerConnection {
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

    const resolvedName = (clientName || defaultClientName()).trim().slice(0, 64);
    const transport = await detectWebHdTransport();

    if (transport === 'p2p-webrtc') {
      return this.pairP2p(pairCode, resolvedName);
    }

    const res = await fetch('/api/web-hd/client/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairCode,
        clientName: resolvedName,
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
      transport: 'http-stream',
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

  private async pairP2p(pairCode: string, clientName: string): Promise<WebHdPeerState> {
    const cleanCode = normalizePairCode8(pairCode);
    const [{ default: PeerCtor }, targetPeerId] = await Promise.all([
      import('peerjs'),
      deriveP2pPeerId(cleanCode),
    ]);

    return new Promise<WebHdPeerState>((resolve, reject) => {
      const peer = new PeerCtor({
        config: { iceServers: P2P_ICE_SERVERS },
      });
      let settled = false;
      let dataConn: DataConnection | null = null;

      const fail = (message: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(handshakeTimer);
        try {
          dataConn?.close();
        } catch {
          // ignore
        }
        try {
          if (!peer.destroyed) peer.destroy();
        } catch {
          // ignore
        }
        reject(new Error(message));
      };

      const handshakeTimer = window.setTimeout(() => {
        fail(
          'Não foi possível conectar ao outro PC. Verifique se o código está correto e se a aba de compartilhamento continua aberta.'
        );
      }, 20_000);

      peer.on('error', (err: Error & { type?: string }) => {
        if (settled) return;
        if (err.type === 'peer-unavailable') {
          fail(
            'Código não encontrado ou expirado. Verifique se o outro PC está com o compartilhamento ligado.'
          );
          return;
        }
        fail(err.message || 'Falha na conexão P2P com o outro computador.');
      });

      peer.on('open', () => {
        if (settled) return;
        dataConn = peer.connect(targetPeerId, { reliable: true });

        dataConn.on('open', () => {
          if (settled || !dataConn) return;
          try {
            dataConn.send({
              type: 'auth',
              pairCode: cleanCode,
              clientName,
            });
          } catch {
            fail('Falha ao autenticar conexão P2P.');
          }
        });

        const onInitialData = (raw: unknown) => {
          if (settled || !dataConn) return;
          if (!raw || typeof raw !== 'object') return;
          const msg = raw as Record<string, unknown>;
          if (msg.type === 'auth:error') {
            fail(
              typeof msg.error === 'string'
                ? msg.error
                : 'Código inválido ou expirado.'
            );
            return;
          }
          if (msg.type === 'auth:ok') {
            settled = true;
            window.clearTimeout(handshakeTimer);
            dataConn.off('data', onInitialData);

            const session: StoredPeerSession = {
              hostId: String(msg.hostId || targetPeerId),
              computerName: String(msg.computerName || 'PC Remoto'),
              shares: Array.isArray(msg.shares) ? (msg.shares as WebHdShare[]) : [],
              clientId: String(msg.clientId || randomId('cli')),
              clientToken: String(msg.clientToken || ''),
              pairedAt: Number(msg.pairedAt || Date.now()),
              transport: 'p2p-webrtc',
            };

            const prev = this.peers.get(session.hostId);
            prev?.disconnect();

            const wrapped = new WebHdP2pPeerConnection(
              session,
              peer,
              dataConn,
              () => this.emit(),
              () => this.removePeer(session.hostId)
            );
            this.peers.set(session.hostId, wrapped);
            this.emit();
            resolve(wrapped.toState());
          }
        };

        dataConn.on('data', onInitialData);
        dataConn.on('close', () => {
          if (!settled) {
            fail('O computador hospedeiro recusou ou encerrou a conexão.');
          }
        });
        dataConn.on('error', () => {
          if (!settled) {
            fail('Erro ao estabelecer canal direto P2P.');
          }
        });
      });
    });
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
