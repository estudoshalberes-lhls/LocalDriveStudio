import { useEffect, useState } from 'react';
import type { ExtendedFileSystemDirectoryHandle } from '../types/files';

/**
 * Browser-side Host engine for "HD na Rede (Web)".
 *
 * Uses real FileSystemDirectoryHandle handles granted by the user in this
 * browser tab and streams directory listings, thumbnails, file reads, and
 * file writes over WebSocket (/ws/web-hd) to paired client browsers.
 */

export interface WebHdHostShare {
  id: string;
  name: string;
  writable: boolean;
  handle: ExtendedFileSystemDirectoryHandle;
}

export interface WebHdConnectedClient {
  id: string;
  name: string;
  pairedAt: number;
  lastSeen: number;
  online: boolean;
}

export interface WebHdHostSnapshot {
  enabled: boolean;
  connecting: boolean;
  connected: boolean;
  computerName: string;
  hostId: string | null;
  pairCode: string | null;
  pairCodeExpiresAt: number | null;
  shares: Array<{ id: string; name: string; writable: boolean }>;
  clients: WebHdConnectedClient[];
  error: string | null;
}

interface PendingUpload {
  streamId: string;
  fromClientId: string;
  writable: FileSystemWritableFileStream;
  fileName: string;
  relPath: string;
  bytesWritten: number;
  lastChunkAt: number;
}

const CHUNK_SIZE = 256 * 1024; // 256 KB binary WebSocket chunks
const MAX_SEARCH_RESULTS = 200;
const MAX_SEARCH_SCANNED = 5000;
const MAX_THUMB_SOURCE_BYTES = 35 * 1024 * 1024;
const NAME_STORAGE_KEY = 'localdrive:web-hd-computer-name';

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

function defaultComputerName(): string {
  try {
    const saved = localStorage.getItem(NAME_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim().slice(0, 64);
  } catch {
    // ignore
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Windows/i.test(ua)) return 'PC Windows (Web)';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Mac (Web)';
  if (/Linux/i.test(ua)) return 'PC Linux (Web)';
  return 'Meu PC (Web)';
}

function normalizeRelParts(relPath: unknown): string[] {
  if (typeof relPath !== 'string' || !relPath.trim()) return [];
  const raw = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!raw) return [];
  const parts = raw.split('/').filter(Boolean);
  for (const seg of parts) {
    if (seg === '.' || seg === '..' || seg.includes('\0') || seg === '.localdrive_trash') {
      throw new Error('Caminho inválido.');
    }
  }
  return parts;
}

function validateFileName(name: unknown): string {
  if (typeof name !== 'string') throw new Error('Nome inválido.');
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    /[\\/:*?"<>|\x00-\x1f]/.test(trimmed)
  ) {
    throw new Error('Nome de arquivo ou pasta inválido.');
  }
  return trimmed;
}

async function resolveDir(
  root: FileSystemDirectoryHandle,
  parts: string[],
  create = false
): Promise<FileSystemDirectoryHandle> {
  let cur = root;
  for (const seg of parts) {
    cur = await cur.getDirectoryHandle(seg, { create });
  }
  return cur;
}

async function resolveParentAndName(
  root: FileSystemDirectoryHandle,
  relPath: unknown,
  createParents = false
): Promise<{ parent: FileSystemDirectoryHandle; name: string }> {
  const parts = normalizeRelParts(relPath);
  if (parts.length === 0) throw new Error('Caminho obrigatório.');
  const name = validateFileName(parts[parts.length - 1]);
  const parent = await resolveDir(root, parts.slice(0, -1), createParents);
  return { parent, name };
}

async function ensurePermission(
  handle: ExtendedFileSystemDirectoryHandle,
  writable: boolean
): Promise<boolean> {
  const mode = writable ? 'readwrite' : 'read';
  try {
    if (handle.queryPermission) {
      const st = await handle.queryPermission({ mode });
      if (st === 'granted') return true;
    }
    if (handle.requestPermission) {
      const res = await handle.requestPermission({ mode });
      return res === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

async function generateImageThumbnail(file: File, maxSize: number): Promise<Uint8Array> {
  if (file.size > MAX_THUMB_SOURCE_BYTES) {
    throw new Error('Imagem muito grande para miniatura.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height, 1));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas indisponível');
      ctx.drawImage(bitmap, 0, 0, w, h);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
      return new Uint8Array(await blob.arrayBuffer());
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível');
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Falha ao gerar miniatura'))),
        'image/jpeg',
        0.78
      );
    });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

class WebHdHostManager {
  private shares = new Map<string, WebHdHostShare>();
  private clients: WebHdConnectedClient[] = [];
  private computerName = defaultComputerName();
  private enabled = false;
  private connecting = false;
  private connected = false;
  private hostId: string | null = null;
  private hostSecret: string | null = null;
  private pairCode: string | null = null;
  private pairCodeExpiresAt: number | null = null;
  private error: string | null = null;
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private pendingUploads = new Map<string, PendingUpload>();
  private listeners = new Set<() => void>();

  private cachedSnapshot: WebHdHostSnapshot | null = null;

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): WebHdHostSnapshot {
    if (!this.cachedSnapshot) {
      this.cachedSnapshot = {
        enabled: this.enabled,
        connecting: this.connecting,
        connected: this.connected,
        computerName: this.computerName,
        hostId: this.hostId,
        pairCode: this.pairCode,
        pairCodeExpiresAt: this.pairCodeExpiresAt,
        shares: [...this.shares.values()].map((s) => ({
          id: s.id,
          name: s.name,
          writable: s.writable,
        })),
        clients: [...this.clients],
        error: this.error,
      };
    }
    return this.cachedSnapshot;
  }

  private emit(): void {
    this.cachedSnapshot = null;
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  setComputerName(name: string): void {
    const cleaned = name.trim().slice(0, 64) || 'Meu PC (Web)';
    this.computerName = cleaned;
    try {
      localStorage.setItem(NAME_STORAGE_KEY, cleaned);
    } catch {
      // ignore
    }
    this.syncSharesToServer();
    this.emit();
  }

  async addFolderViaPicker(writable: boolean): Promise<WebHdHostShare> {
    if (typeof window === 'undefined' || !('showDirectoryPicker' in window)) {
      throw new Error(
        'Seu navegador não suporta acesso direto a pastas do HD (use Chrome, Edge ou Opera no computador).'
      );
    }
    const picker = (
      window as unknown as {
        showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<ExtendedFileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;
    const handle = await picker({ mode: writable ? 'readwrite' : 'read' });
    return this.addExistingHandle(handle, writable);
  }

  async addExistingHandle(
    handle: ExtendedFileSystemDirectoryHandle,
    writable: boolean
  ): Promise<WebHdHostShare> {
    const granted = await ensurePermission(handle, writable);
    const effectiveWritable = writable && granted;

    // Avoid duplicate entry for the exact same directory handle
    for (const existing of this.shares.values()) {
      try {
        if (await existing.handle.isSameEntry(handle)) {
          existing.writable = effectiveWritable;
          this.syncSharesToServer();
          this.emit();
          return existing;
        }
      } catch {
        // ignore
      }
    }

    const id = `sh_${Math.random().toString(36).slice(2, 10)}`;
    const share: WebHdHostShare = {
      id,
      name: handle.name || 'Pasta compartilhada',
      writable: effectiveWritable,
      handle,
    };
    this.shares.set(id, share);
    this.error = null;
    this.syncSharesToServer();
    this.emit();
    return share;
  }

  async toggleShareWritable(shareId: string): Promise<void> {
    const share = this.shares.get(shareId);
    if (!share) return;
    if (!share.writable) {
      const granted = await ensurePermission(share.handle, true);
      if (!granted) {
        this.error = `Permissão de gravação negada para "${share.name}".`;
        this.emit();
        return;
      }
      share.writable = true;
    } else {
      share.writable = false;
    }
    this.error = null;
    this.syncSharesToServer();
    this.emit();
  }

  removeShare(shareId: string): void {
    if (!this.shares.delete(shareId)) return;
    this.syncSharesToServer();
    if (this.shares.size === 0 && this.enabled) {
      this.stopSharing();
      return;
    }
    this.emit();
  }

  startSharing(): void {
    if (this.shares.size === 0) {
      this.error = 'Adicione pelo menos uma pasta do seu HD antes de ativar o compartilhamento.';
      this.emit();
      return;
    }
    this.enabled = true;
    this.error = null;
    this.connectSocket();
    this.emit();
  }

  stopSharing(): void {
    this.enabled = false;
    this.connecting = false;
    this.connected = false;
    this.pairCode = null;
    this.pairCodeExpiresAt = null;
    this.clients = [];
    this.error = null;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    void this.abortAllUploads();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'host:stop' }));
        }
        this.ws.close(1000, 'Host stopped sharing');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.hostId = null;
    this.hostSecret = null;
    this.emit();
  }

  regenerateCode(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'host:new-code' }));
  }

  revokeClient(clientId: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'host:revoke-client', clientId }));
  }

  private shareSummaries() {
    return [...this.shares.values()].map((s) => ({
      id: s.id,
      name: s.name,
      writable: s.writable,
    }));
  }

  private syncSharesToServer(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.connected) return;
    this.ws.send(
      JSON.stringify({
        type: 'host:update-shares',
        computerName: this.computerName,
        shares: this.shareSummaries(),
      })
    );
  }

  private connectSocket(): void {
    if (!this.enabled) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.connecting = true;
    this.emit();

    const ws = new WebSocket(wsUrl());
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      if (this.hostId && this.hostSecret) {
        ws.send(
          JSON.stringify({
            type: 'host:resume',
            hostId: this.hostId,
            hostSecret: this.hostSecret,
            computerName: this.computerName,
            shares: this.shareSummaries(),
          })
        );
      } else {
        ws.send(
          JSON.stringify({
            type: 'host:register',
            computerName: this.computerName,
            shares: this.shareSummaries(),
          })
        );
      }
      if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 20_000);
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      if (event.data instanceof ArrayBuffer) {
        void this.handleBinaryFrame(event.data);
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

      if (type === 'host:registered') {
        this.hostId = String(msg.hostId || '');
        this.hostSecret = String(msg.hostSecret || '');
        this.pairCode = String(msg.pairCode || '');
        this.pairCodeExpiresAt = Number(msg.pairCodeExpiresAt || 0) || null;
        this.clients = Array.isArray(msg.clients) ? (msg.clients as WebHdConnectedClient[]) : [];
        this.connecting = false;
        this.connected = true;
        this.error = null;
        this.emit();
        return;
      }

      if (type === 'host:resumed') {
        this.pairCode = String(msg.pairCode || '');
        this.pairCodeExpiresAt = Number(msg.pairCodeExpiresAt || 0) || null;
        this.clients = Array.isArray(msg.clients) ? (msg.clients as WebHdConnectedClient[]) : [];
        this.connecting = false;
        this.connected = true;
        this.error = null;
        this.emit();
        return;
      }

      if (type === 'host:resume-failed') {
        this.hostId = null;
        this.hostSecret = null;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: 'host:register',
              computerName: this.computerName,
              shares: this.shareSummaries(),
            })
          );
        }
        return;
      }

      if (type === 'host:code-updated') {
        this.pairCode = String(msg.pairCode || '');
        this.pairCodeExpiresAt = Number(msg.pairCodeExpiresAt || 0) || null;
        this.emit();
        return;
      }

      if (type === 'host:clients') {
        this.clients = Array.isArray(msg.clients) ? (msg.clients as WebHdConnectedClient[]) : [];
        this.emit();
        return;
      }

      if (type === 'error') {
        this.error = typeof msg.error === 'string' ? msg.error : 'Erro no compartilhamento web.';
        this.connecting = false;
        this.emit();
        return;
      }

      if (type === 'rpc:request') {
        void this.handleRpcRequest(msg);
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      this.error = 'Conexão instável com o servidor de compartilhamento. Tentando reconectar...';
      this.emit();
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.connected = false;
      this.connecting = false;
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.enabled) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.connectSocket();
        }, 2000);
      }
      this.emit();
    };
  }

  private sendRpcResponse(
    toClientId: string,
    reqId: string,
    ok: boolean,
    data?: unknown,
    error?: string
  ): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: 'rpc:response',
        toClientId,
        reqId,
        ok,
        data,
        error,
      })
    );
  }

  private async waitForBufferDrain(): Promise<void> {
    const ws = this.ws;
    if (!ws) return;
    let tries = 0;
    while (ws.readyState === WebSocket.OPEN && ws.bufferedAmount > 2 * 1024 * 1024 && tries < 200) {
      await new Promise((r) => setTimeout(r, 25));
      tries += 1;
    }
  }

  private async handleRpcRequest(msg: Record<string, unknown>): Promise<void> {
    const reqId = String(msg.reqId || '');
    const fromClientId = String(msg.fromClientId || '');
    const op = String(msg.op || '');
    const shareId = String(msg.shareId || '');
    const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<
      string,
      unknown
    >;

    const share = this.shares.get(shareId);
    if (!share) {
      this.sendRpcResponse(fromClientId, reqId, false, undefined, 'Pasta compartilhada não encontrada.');
      return;
    }

    try {
      if (op === 'list') {
        const parts = normalizeRelParts(params.path);
        const dir = await resolveDir(share.handle, parts, false);
        const entries: Array<{
          name: string;
          kind: 'file' | 'directory';
          size: number;
          lastModified: number;
        }> = [];
        for await (const handle of dir.values()) {
          if (handle.name === '.localdrive_trash') continue;
          if (handle.kind === 'directory') {
            entries.push({
              name: handle.name,
              kind: 'directory',
              size: 0,
              lastModified: 0,
            });
          } else {
            try {
              const file = await (handle as FileSystemFileHandle).getFile();
              entries.push({
                name: handle.name,
                kind: 'file',
                size: file.size,
                lastModified: file.lastModified,
              });
            } catch {
              entries.push({
                name: handle.name,
                kind: 'file',
                size: 0,
                lastModified: 0,
              });
            }
          }
        }
        entries.sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
          return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
        });
        this.sendRpcResponse(fromClientId, reqId, true, {
          share: share.id,
          path: parts.join('/'),
          writable: share.writable,
          entries,
        });
        return;
      }

      if (op === 'search') {
        const query = typeof params.q === 'string' ? params.q.trim().toLowerCase() : '';
        if (!query) {
          this.sendRpcResponse(fromClientId, reqId, true, {
            share: share.id,
            query: '',
            truncated: false,
            entries: [],
          });
          return;
        }
        const results: Array<{
          name: string;
          path: string;
          kind: 'file' | 'directory';
          size: number;
          lastModified: number;
        }> = [];
        let scanned = 0;
        let truncated = false;

        const walk = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
          for await (const handle of dir.values()) {
            if (handle.name === '.localdrive_trash') continue;
            scanned += 1;
            if (scanned > MAX_SEARCH_SCANNED || results.length >= MAX_SEARCH_RESULTS) {
              truncated = true;
              return;
            }
            const rel = prefix ? `${prefix}/${handle.name}` : handle.name;
            if (handle.name.toLowerCase().includes(query)) {
              if (handle.kind === 'directory') {
                results.push({
                  name: handle.name,
                  path: rel,
                  kind: 'directory',
                  size: 0,
                  lastModified: 0,
                });
              } else {
                try {
                  const f = await (handle as FileSystemFileHandle).getFile();
                  results.push({
                    name: handle.name,
                    path: rel,
                    kind: 'file',
                    size: f.size,
                    lastModified: f.lastModified,
                  });
                } catch {
                  results.push({
                    name: handle.name,
                    path: rel,
                    kind: 'file',
                    size: 0,
                    lastModified: 0,
                  });
                }
              }
            }
            if (handle.kind === 'directory') {
              await walk(handle as FileSystemDirectoryHandle, rel);
              if (truncated) return;
            }
          }
        };

        await walk(share.handle, '');
        this.sendRpcResponse(fromClientId, reqId, true, {
          share: share.id,
          query,
          truncated,
          entries: results,
        });
        return;
      }

      if (op === 'read-file') {
        const streamId = String(params.streamId || reqId);
        const { parent, name } = await resolveParentAndName(share.handle, params.path, false);
        const fh = await parent.getFileHandle(name);
        const file = await fh.getFile();
        this.sendRpcResponse(fromClientId, reqId, true, {
          streamId,
          size: file.size,
          mime: file.type || 'application/octet-stream',
          lastModified: file.lastModified,
        });

        // Stream binary chunks to client
        const total = file.size;
        if (total === 0) {
          this.ws?.send(
            buildBinaryFrame(
              {
                toClientId: fromClientId,
                streamId,
                seq: 0,
                total: 0,
                mime: file.type || 'application/octet-stream',
                eof: true,
              },
              new Uint8Array(0)
            )
          );
          return;
        }
        let offset = 0;
        let seq = 0;
        while (offset < total) {
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
          await this.waitForBufferDrain();
          const end = Math.min(offset + CHUNK_SIZE, total);
          const sliceBuf = await file.slice(offset, end).arrayBuffer();
          const eof = end >= total;
          this.ws.send(
            buildBinaryFrame(
              {
                toClientId: fromClientId,
                streamId,
                seq,
                total,
                mime: seq === 0 ? file.type || 'application/octet-stream' : undefined,
                eof,
              },
              new Uint8Array(sliceBuf)
            )
          );
          offset = end;
          seq += 1;
        }
        return;
      }

      if (op === 'thumb') {
        const streamId = String(params.streamId || reqId);
        const maxSize = Math.max(96, Math.min(512, Number(params.size) || 280));
        const { parent, name } = await resolveParentAndName(share.handle, params.path, false);
        const fh = await parent.getFileHandle(name);
        const file = await fh.getFile();
        const thumbBytes = await generateImageThumbnail(file, maxSize);
        this.sendRpcResponse(fromClientId, reqId, true, {
          streamId,
          size: thumbBytes.byteLength,
          mime: 'image/jpeg',
        });
        this.ws?.send(
          buildBinaryFrame(
            {
              toClientId: fromClientId,
              streamId,
              seq: 0,
              total: thumbBytes.byteLength,
              mime: 'image/jpeg',
              eof: true,
            },
            thumbBytes
          )
        );
        return;
      }

      // --- WRITE OPERATIONS ---
      if (!share.writable) {
        this.sendRpcResponse(
          fromClientId,
          reqId,
          false,
          undefined,
          'Esta pasta foi compartilhada apenas para leitura.'
        );
        return;
      }

      if (op === 'write-init') {
        const streamId = String(params.streamId || '');
        if (!streamId) throw new Error('streamId ausente.');
        const { parent, name } = await resolveParentAndName(share.handle, params.path, true);
        const fh = await parent.getFileHandle(name, { create: true });
        const writable = await fh.createWritable();
        this.pendingUploads.set(streamId, {
          streamId,
          fromClientId,
          writable,
          fileName: name,
          relPath: normalizeRelParts(params.path).join('/'),
          bytesWritten: 0,
          lastChunkAt: Date.now(),
        });
        this.sendRpcResponse(fromClientId, reqId, true, { streamId, ready: true });
        return;
      }

      if (op === 'mkdir') {
        const parts = normalizeRelParts(params.path);
        if (parts.length === 0) throw new Error('Nome da pasta obrigatório.');
        await resolveDir(share.handle, parts, true);
        this.sendRpcResponse(fromClientId, reqId, true, { ok: true });
        return;
      }

      if (op === 'rename') {
        const newName = validateFileName(params.newName);
        const { parent, name } = await resolveParentAndName(share.handle, params.path, false);
        if (name === newName) {
          this.sendRpcResponse(fromClientId, reqId, true, { ok: true });
          return;
        }
        // Try file first, then directory
        let handled = false;
        try {
          const fh = (await parent.getFileHandle(name)) as FileSystemFileHandle & {
            move?: (newName: string) => Promise<void>;
          };
          if (typeof fh.move === 'function') {
            await fh.move(newName);
          } else {
            const srcFile = await fh.getFile();
            const dstFh = await parent.getFileHandle(newName, { create: true });
            const w = await dstFh.createWritable();
            await w.write(srcFile);
            await w.close();
            await parent.removeEntry(name);
          }
          handled = true;
        } catch {
          // maybe directory
        }
        if (!handled) {
          const dh = (await parent.getDirectoryHandle(name)) as FileSystemDirectoryHandle & {
            move?: (newName: string) => Promise<void>;
          };
          if (typeof dh.move === 'function') {
            await dh.move(newName);
          } else {
            throw new Error(
              'O navegador do PC hospedeiro não suporta renomear pastas diretamente. Use o app Desktop para renomear pastas.'
            );
          }
        }
        this.sendRpcResponse(fromClientId, reqId, true, { ok: true });
        return;
      }

      if (op === 'delete') {
        const { parent, name } = await resolveParentAndName(share.handle, params.path, false);
        await parent.removeEntry(name, { recursive: true });
        this.sendRpcResponse(fromClientId, reqId, true, { ok: true });
        return;
      }

      this.sendRpcResponse(fromClientId, reqId, false, undefined, 'Operação desconhecida.');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao executar operação no HD compartilhado.';
      this.sendRpcResponse(fromClientId, reqId, false, undefined, message);
    }
  }

  private async handleBinaryFrame(buf: ArrayBuffer): Promise<void> {
    const parsed = parseBinaryFrame(buf);
    if (!parsed) return;
    const { header, payload } = parsed;
    if (header.kind !== 'upload-chunk') return;

    const streamId = String(header.streamId || '');
    const fromClientId = String(header.fromClientId || '');
    const pending = this.pendingUploads.get(streamId);
    if (!pending || pending.fromClientId !== fromClientId) return;

    try {
      if (payload.byteLength > 0) {
        const copy = new Uint8Array(payload.byteLength);
        copy.set(payload);
        await pending.writable.write(copy);
        pending.bytesWritten += payload.byteLength;
      }
      pending.lastChunkAt = Date.now();
      if (header.eof) {
        await pending.writable.close();
        this.pendingUploads.delete(streamId);
        this.sendRpcResponse(fromClientId, `upload-done:${streamId}`, true, {
          bytesWritten: pending.bytesWritten,
          path: pending.relPath,
        });
      }
    } catch (err) {
      this.pendingUploads.delete(streamId);
      try {
        await pending.writable.abort();
      } catch {
        // ignore
      }
      this.sendRpcResponse(
        fromClientId,
        `upload-done:${streamId}`,
        false,
        undefined,
        err instanceof Error ? err.message : 'Falha ao gravar arquivo no HD.'
      );
    }
  }

  private async abortAllUploads(): Promise<void> {
    const uploads = [...this.pendingUploads.values()];
    this.pendingUploads.clear();
    for (const u of uploads) {
      try {
        await u.writable.abort();
      } catch {
        // ignore
      }
    }
  }
}

export const webHdHost = new WebHdHostManager();

export function useWebHdHost(): WebHdHostSnapshot {
  const [snap, setSnap] = useState<WebHdHostSnapshot>(() => webHdHost.getSnapshot());
  useEffect(() => {
    setSnap(webHdHost.getSnapshot());
    return webHdHost.subscribe(() => {
      setSnap(webHdHost.getSnapshot());
    });
  }, []);
  return snap;
}
