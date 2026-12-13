import { useEffect, useState } from 'react';
import type { LocalEntry } from '../types/files';
import { classifyFile, getExtension, guessMimeType } from '../utils/fileHelpers';

/**
 * Browser-side Client engine for "HD na Rede (Web)".
 *
 * Connects from ANY web browser (desktop, laptop, tablet, phone) to a Host PC
 * sharing its HD via /ws/web-hd. Streams directory listings, thumbnails,
 * binary file reads, chunked uploads, and direct Studio editor saves.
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

interface PendingRpc {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

interface PendingDownloadStream {
  chunks: Array<Uint8Array<ArrayBuffer>>;
  received: number;
  total: number;
  mime: string;
  onProgress?: (loaded: number, total: number) => void;
  resolve: (blob: Blob) => void;
  reject: (err: Error) => void;
  timer: number;
}

const SESSION_STORAGE_KEY = 'localdrive:web-hd-client-sessions:v1';
const CHUNK_SIZE = 256 * 1024;
const RPC_TIMEOUT_MS = 45_000;
const STREAM_TIMEOUT_MS = 120_000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function buildBinaryFrame(
  header: Record<string, unknown>,
  payload: Uint8Array
): Uint8Array<ArrayBuffer> {
  const headerBytes = textEncoder.encode(JSON.stringify(header));
  const out = new Uint8Array(new ArrayBuffer(4 + headerBytes.length + payload.byteLength));
  const view = new DataView(out.buffer);
  view.setUint32(0, headerBytes.length, false);
  out.set(headerBytes, 4);
  out.set(payload, 4 + headerBytes.length);
  return out;
}

function parseBinaryFrame(buf: ArrayBuffer): { header: Record<string, unknown>; payload: Uint8Array } | null {
  if (buf.byteLength < 6) return null;
  const view = new DataView(buf);
  const headerLen = view.getUint32(0, false);
  if (headerLen <= 0 || headerLen > 8192 || 4 + headerLen > buf.byteLength) return null;
  try {
    const header = JSON.parse(textDecoder.decode(new Uint8Array(buf, 4, headerLen)));
    if (!header || typeof header !== 'object') return null;
    const payload = new Uint8Array(buf, 4 + headerLen);
    return { header: header as Record<string, unknown>, payload };
  } catch {
    return null;
  }
}

function wsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/web-hd`;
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
  // Support pasted URL like https://.../?webhd=AB34-CD56 or #webhd=AB34-CD56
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

class WebHdPeerConnection {
  public session: StoredPeerSession;
  public online = false;
  public reconnecting = false;
  public error: string | null = null;

  private ws: WebSocket | null = null;
  private closed = false;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private pendingRpcs = new Map<string, PendingRpc>();
  private pendingStreams = new Map<string, PendingDownloadStream>();
  private thumbCache = new Map<string, string>();
  private onChange: () => void;
  private onRevoked: () => void;

  constructor(
    session: StoredPeerSession,
    ws: WebSocket | null,
    onChange: () => void,
    onRevoked: () => void
  ) {
    this.session = session;
    this.onChange = onChange;
    this.onRevoked = onRevoked;
    if (ws) {
      this.attachSocket(ws, true);
    } else {
      this.connectReconnect();
    }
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

  private attachSocket(ws: WebSocket, alreadyAuthenticated: boolean): void {
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    if (alreadyAuthenticated) {
      this.online = true;
      this.reconnecting = false;
      this.error = null;
      this.startPing(ws);
      this.onChange();
    }

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      if (event.data instanceof ArrayBuffer) {
        this.handleBinaryFrame(event.data);
        return;
      }
      if (typeof event.data !== 'string') return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'client:reconnected') {
        this.session = {
          ...this.session,
          computerName: String(msg.computerName || this.session.computerName),
          shares: Array.isArray(msg.shares) ? (msg.shares as WebHdShare[]) : this.session.shares,
        };
        this.online = Boolean(msg.hostOnline);
        this.reconnecting = !this.online;
        this.error = this.online ? null : 'Aguardando o computador hospedeiro ficar online...';
        this.startPing(ws);
        this.onChange();
        return;
      }

      if (type === 'client:reconnect-error') {
        this.online = false;
        this.reconnecting = false;
        this.error = typeof msg.error === 'string' ? msg.error : 'Conexão encerrada.';
        this.onChange();
        return;
      }

      if (type === 'session:shares-updated' || type === 'session:host-online') {
        this.session = {
          ...this.session,
          computerName: String(msg.computerName || this.session.computerName),
          shares: Array.isArray(msg.shares) ? (msg.shares as WebHdShare[]) : this.session.shares,
        };
        this.online = true;
        this.reconnecting = false;
        this.error = null;
        this.onChange();
        return;
      }

      if (type === 'session:host-reconnecting') {
        this.online = false;
        this.reconnecting = true;
        this.error = 'O computador hospedeiro está reconectando...';
        this.onChange();
        return;
      }

      if (type === 'session:host-offline' || type === 'session:revoked') {
        this.online = false;
        this.reconnecting = false;
        this.error =
          typeof msg.reason === 'string'
            ? msg.reason
            : 'O computador hospedeiro encerrou o compartilhamento.';
        this.rejectAllPending(this.error);
        if (type === 'session:revoked') {
          this.closed = true;
          this.onRevoked();
        }
        this.onChange();
        return;
      }

      if (type === 'rpc:response') {
        const reqId = String(msg.reqId || '');
        const pending = this.pendingRpcs.get(reqId);
        if (!pending) return;
        this.pendingRpcs.delete(reqId);
        window.clearTimeout(pending.timer);
        if (msg.ok) {
          pending.resolve(msg.data);
        } else {
          pending.reject(
            new Error(typeof msg.error === 'string' ? msg.error : 'Falha na operação remota.')
          );
        }
        return;
      }

      if (type === 'stream:error') {
        const streamId = String(msg.streamId || '');
        const stream = this.pendingStreams.get(streamId);
        if (!stream) return;
        this.pendingStreams.delete(streamId);
        window.clearTimeout(stream.timer);
        stream.reject(
          new Error(typeof msg.error === 'string' ? msg.error : 'Falha ao transferir arquivo.')
        );
      }
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPing();
      this.online = false;
      this.rejectAllPending('Conexão com o computador hospedeiro interrompida.');
      if (this.closed || ev.code === 4001 || ev.code === 4003) {
        this.reconnecting = false;
        this.onChange();
        return;
      }
      this.reconnecting = true;
      this.onChange();
      this.reconnectTimer = window.setTimeout(() => {
        this.reconnectTimer = null;
        this.connectReconnect();
      }, 2500);
    };
  }

  private startPing(ws: WebSocket): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, 20_000);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private connectReconnect(): void {
    if (this.closed) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.reconnecting = true;
    this.onChange();

    const ws = new WebSocket(wsUrl());
    ws.binaryType = 'arraybuffer';
    this.attachSocket(ws, false);
    ws.onopen = () => {
      if (this.ws !== ws) return;
      ws.send(
        JSON.stringify({
          type: 'client:reconnect',
          hostId: this.session.hostId,
          clientId: this.session.clientId,
          clientToken: this.session.clientToken,
        })
      );
    };
  }

  private handleBinaryFrame(buf: ArrayBuffer): void {
    const parsed = parseBinaryFrame(buf);
    if (!parsed) return;
    const { header, payload } = parsed;
    if (header.kind !== 'download-chunk') return;

    const streamId = String(header.streamId || '');
    const stream = this.pendingStreams.get(streamId);
    if (!stream) return;

    // Reset inactivity timeout on each received chunk
    window.clearTimeout(stream.timer);
    stream.timer = window.setTimeout(() => {
      this.pendingStreams.delete(streamId);
      stream.reject(new Error('Tempo esgotado durante a transferência do arquivo.'));
    }, STREAM_TIMEOUT_MS);

    if (typeof header.total === 'number') stream.total = header.total;
    if (typeof header.mime === 'string' && header.mime) stream.mime = header.mime;
    if (payload.byteLength > 0) {
      const copy = new Uint8Array(payload.byteLength);
      copy.set(payload);
      stream.chunks.push(copy);
      stream.received += copy.byteLength;
      stream.onProgress?.(stream.received, stream.total);
    }

    if (header.eof) {
      this.pendingStreams.delete(streamId);
      window.clearTimeout(stream.timer);
      stream.resolve(new Blob(stream.chunks, { type: stream.mime || 'application/octet-stream' }));
    }
  }

  private rejectAllPending(message: string): void {
    for (const [id, p] of this.pendingRpcs.entries()) {
      window.clearTimeout(p.timer);
      p.reject(new Error(message));
      this.pendingRpcs.delete(id);
    }
    for (const [id, s] of this.pendingStreams.entries()) {
      window.clearTimeout(s.timer);
      s.reject(new Error(message));
      this.pendingStreams.delete(id);
    }
  }

  rpc<T>(op: string, shareId: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.online) {
      return Promise.reject(new Error('O computador remoto está offline no momento.'));
    }
    const reqId = `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingRpcs.delete(reqId);
        reject(new Error('Tempo esgotado aguardando resposta do outro computador.'));
      }, RPC_TIMEOUT_MS);
      this.pendingRpcs.set(reqId, {
        resolve: (data) => resolve(data as T),
        reject,
        timer,
      });
      this.ws?.send(
        JSON.stringify({
          type: 'rpc:request',
          reqId,
          op,
          shareId,
          params,
        })
      );
    });
  }

  async readFile(
    shareId: string,
    relPath: string,
    onProgress?: (loaded: number, total: number) => void
  ): Promise<Blob> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.online) {
      throw new Error('O computador remoto está offline no momento.');
    }
    const streamId = `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const blobPromise = new Promise<Blob>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingStreams.delete(streamId);
        reject(new Error('Tempo esgotado ao baixar arquivo do outro PC.'));
      }, STREAM_TIMEOUT_MS);
      this.pendingStreams.set(streamId, {
        chunks: [],
        received: 0,
        total: 0,
        mime: 'application/octet-stream',
        onProgress,
        resolve,
        reject,
        timer,
      });
    });

    try {
      await this.rpc('read-file', shareId, { path: relPath, streamId });
    } catch (err) {
      const pending = this.pendingStreams.get(streamId);
      if (pending) {
        window.clearTimeout(pending.timer);
        this.pendingStreams.delete(streamId);
      }
      throw err;
    }

    return blobPromise;
  }

  async readThumbnail(shareId: string, relPath: string, size = 280): Promise<string> {
    const cacheKey = `${shareId}:${relPath}:${size}`;
    const existing = this.thumbCache.get(cacheKey);
    if (existing) return existing;

    const streamId = `th_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const blobPromise = new Promise<Blob>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingStreams.delete(streamId);
        reject(new Error('Tempo esgotado ao carregar miniatura.'));
      }, 20_000);
      this.pendingStreams.set(streamId, {
        chunks: [],
        received: 0,
        total: 0,
        mime: 'image/jpeg',
        resolve,
        reject,
        timer,
      });
    });

    try {
      await this.rpc('thumb', shareId, { path: relPath, size, streamId });
    } catch (err) {
      const pending = this.pendingStreams.get(streamId);
      if (pending) {
        window.clearTimeout(pending.timer);
        this.pendingStreams.delete(streamId);
      }
      throw err;
    }

    const blob = await blobPromise;
    const url = URL.createObjectURL(blob);
    // Bound cache to 200 thumbnails to prevent memory bloat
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
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.online) {
      throw new Error('O computador remoto está offline no momento.');
    }
    const streamId = `up_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    await this.rpc('write-init', shareId, { path: relPath, streamId, size: blob.size });

    const donePromise = new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingRpcs.delete(`upload-done:${streamId}`);
        reject(new Error('Tempo esgotado ao salvar arquivo no outro computador.'));
      }, STREAM_TIMEOUT_MS);
      this.pendingRpcs.set(`upload-done:${streamId}`, {
        resolve: () => resolve(),
        reject,
        timer,
      });
    });

    const total = blob.size;
    if (total === 0) {
      this.ws.send(
        buildBinaryFrame({ kind: 'upload-chunk', streamId, shareId, seq: 0, eof: true }, new Uint8Array(0))
      );
      onProgress?.(0, 0);
      await donePromise;
      return;
    }

    let offset = 0;
    let seq = 0;
    while (offset < total) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        throw new Error('Conexão interrompida durante o envio.');
      }
      // Backpressure
      let tries = 0;
      while (this.ws.bufferedAmount > 2 * 1024 * 1024 && tries < 200) {
        await new Promise((r) => setTimeout(r, 25));
        tries += 1;
      }
      const end = Math.min(offset + CHUNK_SIZE, total);
      const buf = await blob.slice(offset, end).arrayBuffer();
      const eof = end >= total;
      this.ws.send(
        buildBinaryFrame(
          { kind: 'upload-chunk', streamId, shareId, seq, eof },
          new Uint8Array(buf)
        )
      );
      offset = end;
      seq += 1;
      onProgress?.(offset, total);
    }

    await donePromise;
  }

  disconnect(): void {
    this.closed = true;
    this.stopPing();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.rejectAllPending('Desconectado.');
    for (const url of this.thumbCache.values()) {
      URL.revokeObjectURL(url);
    }
    this.thumbCache.clear();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client disconnected');
      } catch {
        // ignore
      }
      this.ws = null;
    }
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
            null,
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
      throw new Error('Código inválido. Digite os 8 caracteres exibidos no outro PC (ex.: AB34-CD56).');
    }

    return new Promise<WebHdPeerState>((resolve, reject) => {
      const ws = new WebSocket(wsUrl());
      ws.binaryType = 'arraybuffer';
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error('Tempo esgotado ao conectar ao servidor de compartilhamento.'));
      }, 15_000);

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'client:pair',
            pairCode,
            clientName: (clientName || defaultClientName()).trim().slice(0, 64),
          })
        );
      };

      ws.onmessage = (event) => {
        if (settled || typeof event.data !== 'string') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.type === 'client:pair-error') {
          settled = true;
          window.clearTimeout(timer);
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error(typeof msg.error === 'string' ? msg.error : 'Falha no pareamento.'));
          return;
        }
        if (msg.type === 'client:paired') {
          settled = true;
          window.clearTimeout(timer);
          const session: StoredPeerSession = {
            hostId: String(msg.hostId || ''),
            computerName: String(msg.computerName || 'PC Remoto'),
            shares: Array.isArray(msg.shares) ? (msg.shares as WebHdShare[]) : [],
            clientId: String(msg.clientId || ''),
            clientToken: String(msg.clientToken || ''),
            pairedAt: Number(msg.pairedAt || Date.now()),
          };
          const prev = this.peers.get(session.hostId);
          prev?.disconnect();
          const conn = new WebHdPeerConnection(
            session,
            ws,
            () => this.emit(),
            () => this.removePeer(session.hostId)
          );
          this.peers.set(session.hostId, conn);
          this.emit();
          resolve(conn.toState());
        }
      };

      ws.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error('Não foi possível abrir a conexão WebSocket com o servidor.'));
      };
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
