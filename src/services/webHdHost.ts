import { useEffect, useState } from 'react';
import type Peer from 'peerjs';
import type { DataConnection } from 'peerjs';
import type { ExtendedFileSystemDirectoryHandle } from '../types/files';
import {
  detectWebHdTransport,
  deriveP2pPeerId,
  generatePairCode8,
  normalizePairCode8,
  packP2pFrame,
  unpackP2pFrame,
  waitForDataChannelDrain,
  P2P_CHUNK_SIZE,
  P2P_ICE_SERVERS,
  type WebHdTransportMode,
} from './webHdP2pProtocol';
import { compareNames } from '../utils/compareNames';

/**
 * Browser-side Host engine for "HD na Rede (Web)".
 *
 * Automatically chooses the best transport for the deployment environment:
 * - 'http-stream': pure HTTPS (/api/web-hd/host/*) with 22s long-polling and
 *   direct binary streaming on Express/Node servers (AI Studio, Cloud Run, localhost).
 * - 'p2p-webrtc': direct DTLS-encrypted browser-to-browser WebRTC DataChannels
 *   via PeerJS signaling on Vercel / static-serverless deployments.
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

interface P2pUploadSession {
  writable: FileSystemWritableFileStream;
  queue: Promise<void>;
  aborted: boolean;
  failedMessage: string | null;
}

interface P2pClientEntry {
  peer: Peer;
  conn: DataConnection;
  info: WebHdConnectedClient;
  clientToken: string;
  uploads: Map<string, P2pUploadSession>;
}

const MAX_SEARCH_RESULTS = 200;
const MAX_SEARCH_SCANNED = 5000;
const MAX_THUMB_SOURCE_BYTES = 35 * 1024 * 1024;
const MAX_P2P_AUTH_FAILURES = 15;
const PAIR_CODE_TTL_MS = 10 * 60 * 1000;
const NAME_STORAGE_KEY = 'localdrive:web-hd-computer-name';

function randomToken(prefix: string): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${hex}`;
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

async function generateImageThumbnailBlob(file: File, maxSize: number): Promise<Blob> {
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
      return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível');
    ctx.drawImage(bitmap, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Falha ao gerar miniatura'))),
        'image/jpeg',
        0.78
      );
    });
  } finally {
    bitmap.close();
  }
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
  private pollAbort: AbortController | null = null;
  private loopSeq = 0;
  private listeners = new Set<() => void>();
  private cachedSnapshot: WebHdHostSnapshot | null = null;

  // Dual-transport state
  private transportMode: WebHdTransportMode = 'http-stream';
  private p2pPeers: Peer[] = [];
  private p2pActivePeer: Peer | null = null;
  private p2pPairCodeClean: string | null = null;
  private p2pAuthFailures = 0;
  private p2pClients = new Map<string, P2pClientEntry>();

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

  private authHeaders(): Record<string, string> {
    return {
      'X-Host-Id': this.hostId || '',
      'X-Host-Secret': this.hostSecret || '',
    };
  }

  private shareSummaries() {
    return [...this.shares.values()].map((s) => ({
      id: s.id,
      name: s.name,
      writable: s.writable,
    }));
  }

  private refreshP2pClientsList(): void {
    this.clients = [...this.p2pClients.values()].map((entry) => ({ ...entry.info }));
  }

  private cleanupRetiredP2pPeers(): void {
    const inUse = new Set<Peer>();
    if (this.p2pActivePeer) inUse.add(this.p2pActivePeer);
    for (const entry of this.p2pClients.values()) {
      inUse.add(entry.peer);
    }
    const remaining: Peer[] = [];
    for (const peer of this.p2pPeers) {
      if (inUse.has(peer)) {
        remaining.push(peer);
      } else {
        try {
          if (!peer.destroyed) peer.destroy();
        } catch {
          // ignore
        }
      }
    }
    this.p2pPeers = remaining;
  }

  private teardownP2pHost(notifyReason?: string): void {
    for (const entry of this.p2pClients.values()) {
      for (const up of entry.uploads.values()) {
        up.aborted = true;
        void up.writable.abort().catch(() => {});
      }
      entry.uploads.clear();
      try {
        if (notifyReason && entry.conn.open) {
          entry.conn.send({ type: 'host-offline', reason: notifyReason });
        }
      } catch {
        // ignore
      }
      try {
        entry.conn.close();
      } catch {
        // ignore
      }
    }
    this.p2pClients.clear();
    for (const peer of this.p2pPeers) {
      try {
        if (!peer.destroyed) peer.destroy();
      } catch {
        // ignore
      }
    }
    this.p2pPeers = [];
    this.p2pActivePeer = null;
    this.p2pPairCodeClean = null;
    this.p2pAuthFailures = 0;
  }

  setComputerName(name: string): void {
    const cleaned = name.trim().slice(0, 64) || 'Meu PC (Web)';
    this.computerName = cleaned;
    try {
      localStorage.setItem(NAME_STORAGE_KEY, cleaned);
    } catch {
      // ignore
    }
    void this.syncSharesToServer();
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

    for (const existing of this.shares.values()) {
      try {
        if (await existing.handle.isSameEntry(handle)) {
          existing.writable = effectiveWritable;
          void this.syncSharesToServer();
          this.emit();
          return existing;
        }
      } catch {
        // ignore
      }
    }

    const id = `sh_${Math.random().toString(36).slice(2, 10)}`;
    const rawName = (handle.name || '').trim();
    const displayName =
      !rawName || rawName === '\\' || rawName === '/' ? 'HD conectado' : rawName;
    const share: WebHdHostShare = {
      id,
      name: displayName,
      writable: effectiveWritable,
      handle,
    };
    this.shares.set(id, share);
    this.error = null;
    void this.syncSharesToServer();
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
    void this.syncSharesToServer();
    this.emit();
  }

  removeShare(shareId: string): void {
    if (!this.shares.delete(shareId)) return;
    void this.syncSharesToServer();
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
    this.connecting = true;
    this.error = null;
    this.loopSeq += 1;
    void this.bootstrapSharing(this.loopSeq);
    this.emit();
  }

  private async bootstrapSharing(seq: number): Promise<void> {
    const mode = await detectWebHdTransport();
    if (seq !== this.loopSeq || !this.enabled) return;
    this.transportMode = mode;
    if (mode === 'p2p-webrtc') {
      await this.startP2pHost(seq);
    } else {
      await this.registerAndStartLoop(seq);
    }
  }

  stopSharing(): void {
    const prevHostId = this.hostId;
    const prevSecret = this.hostSecret;
    const prevMode = this.transportMode;
    this.enabled = false;
    this.connecting = false;
    this.connected = false;
    this.hostId = null;
    this.hostSecret = null;
    this.pairCode = null;
    this.pairCodeExpiresAt = null;
    this.clients = [];
    this.error = null;
    this.loopSeq += 1;
    this.pollAbort?.abort();
    this.pollAbort = null;
    this.teardownP2pHost('O computador hospedeiro encerrou o compartilhamento.');
    this.emit();

    if (prevMode === 'http-stream' && prevHostId && prevSecret) {
      void fetch('/api/web-hd/host/stop', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Host-Id': prevHostId,
          'X-Host-Secret': prevSecret,
        },
        body: '{}',
      }).catch(() => {});
    }
  }

  async regenerateCode(): Promise<void> {
    if (!this.enabled) return;

    if (this.transportMode === 'p2p-webrtc') {
      const seq = this.loopSeq;
      const code = generatePairCode8();
      this.p2pPairCodeClean = code.clean;
      this.pairCode = code.formatted;
      this.pairCodeExpiresAt = Date.now() + PAIR_CODE_TTL_MS;
      this.p2pAuthFailures = 0;
      this.connecting = true;
      this.error = null;
      this.emit();
      await this.openP2pListeningPeer(seq, code.clean);
      this.cleanupRetiredP2pPeers();
      return;
    }

    if (!this.hostId || !this.hostSecret) return;
    try {
      const res = await fetch('/api/web-hd/host/new-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...this.authHeaders(),
        },
        body: '{}',
      });
      const data = await parseApiJson<{ pairCode: string; pairCodeExpiresAt: number }>(res);
      this.pairCode = data.pairCode;
      this.pairCodeExpiresAt = data.pairCodeExpiresAt;
      this.error = null;
      this.emit();
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Não foi possível gerar novo código.';
      this.emit();
    }
  }

  async revokeClient(clientId: string): Promise<void> {
    if (this.transportMode === 'p2p-webrtc') {
      const entry = this.p2pClients.get(clientId);
      if (!entry) return;
      for (const up of entry.uploads.values()) {
        up.aborted = true;
        void up.writable.abort().catch(() => {});
      }
      entry.uploads.clear();
      try {
        if (entry.conn.open) {
          entry.conn.send({
            type: 'revoked',
            reason: 'Acesso revogado pelo computador hospedeiro.',
          });
        }
      } catch {
        // ignore
      }
      try {
        entry.conn.close();
      } catch {
        // ignore
      }
      this.p2pClients.delete(clientId);
      this.refreshP2pClientsList();
      this.cleanupRetiredP2pPeers();
      this.emit();
      return;
    }

    if (!this.hostId || !this.hostSecret) return;
    try {
      const res = await fetch('/api/web-hd/host/revoke', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...this.authHeaders(),
        },
        body: JSON.stringify({ clientId }),
      });
      const data = await parseApiJson<{ clients?: WebHdConnectedClient[] }>(res);
      if (Array.isArray(data.clients)) {
        this.clients = data.clients;
      }
      this.emit();
    } catch {
      // ignore
    }
  }

  private async syncSharesToServer(): Promise<void> {
    if (!this.enabled) return;

    if (this.transportMode === 'p2p-webrtc') {
      const payload = {
        type: 'shares-updated',
        computerName: this.computerName,
        shares: this.shareSummaries(),
      };
      for (const entry of this.p2pClients.values()) {
        try {
          if (entry.conn.open) entry.conn.send(payload);
        } catch {
          // ignore
        }
      }
      return;
    }

    if (!this.hostId || !this.hostSecret) return;
    try {
      await fetch('/api/web-hd/host/shares', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...this.authHeaders(),
        },
        body: JSON.stringify({
          computerName: this.computerName,
          shares: this.shareSummaries(),
        }),
      });
    } catch {
      // ignore transient errors; next poll/retry will catch up
    }
  }

  // ===========================================================================
  // P2P WebRTC Host Engine (Vercel / Static Serverless deployments)
  // ===========================================================================

  private async startP2pHost(seq: number): Promise<void> {
    const code = generatePairCode8();
    this.hostId = this.hostId || randomToken('host');
    this.p2pPairCodeClean = code.clean;
    this.pairCode = code.formatted;
    this.pairCodeExpiresAt = Date.now() + PAIR_CODE_TTL_MS;
    this.p2pAuthFailures = 0;
    this.connecting = true;
    this.error = null;
    this.emit();

    await this.openP2pListeningPeer(seq, code.clean);
  }

  private async openP2pListeningPeer(seq: number, cleanCode: string): Promise<void> {
    try {
      const [{ default: PeerCtor }, peerId] = await Promise.all([
        import('peerjs'),
        deriveP2pPeerId(cleanCode),
      ]);
      if (seq !== this.loopSeq || !this.enabled) return;

      const peer = new PeerCtor(peerId, {
        config: { iceServers: P2P_ICE_SERVERS },
      });
      this.p2pPeers.push(peer);
      this.p2pActivePeer = peer;

      peer.on('open', () => {
        if (seq !== this.loopSeq || !this.enabled) {
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          return;
        }
        if (this.p2pActivePeer === peer) {
          this.connecting = false;
          this.connected = true;
          this.error = null;
          this.emit();
        }
      });

      peer.on('connection', (conn) => {
        if (seq !== this.loopSeq || !this.enabled) {
          try {
            conn.close();
          } catch {
            // ignore
          }
          return;
        }
        this.attachP2pConnection(peer, conn, seq);
      });

      peer.on('disconnected', () => {
        if (seq !== this.loopSeq || !this.enabled || peer.destroyed) return;
        if (this.p2pActivePeer !== peer) return;
        window.setTimeout(() => {
          if (seq === this.loopSeq && this.enabled && !peer.destroyed && peer.disconnected) {
            try {
              peer.reconnect();
            } catch {
              // ignore
            }
          }
        }, 1500);
      });

      peer.on('error', (err: Error & { type?: string }) => {
        if (seq !== this.loopSeq || !this.enabled) return;
        if (this.p2pActivePeer !== peer) return;

        if (err.type === 'unavailable-id') {
          // Extremely unlikely SHA-256 collision — generate fresh code and retry
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          const next = generatePairCode8();
          this.p2pPairCodeClean = next.clean;
          this.pairCode = next.formatted;
          this.pairCodeExpiresAt = Date.now() + PAIR_CODE_TTL_MS;
          this.emit();
          void this.openP2pListeningPeer(seq, next.clean);
          return;
        }

        if (!this.connected) {
          this.connecting = false;
          this.error = 'Conexão instável com o servidor de pareamento P2P. Tentando reconectar...';
          this.emit();
          window.setTimeout(() => {
            if (seq === this.loopSeq && this.enabled && this.p2pPairCodeClean) {
              try {
                peer.destroy();
              } catch {
                // ignore
              }
              void this.openP2pListeningPeer(seq, this.p2pPairCodeClean);
            }
          }, 3000);
        }
      });
    } catch (err) {
      if (seq !== this.loopSeq || !this.enabled) return;
      this.connecting = false;
      this.connected = false;
      this.error =
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar o compartilhamento P2P. Tentando novamente...';
      this.emit();
      window.setTimeout(() => {
        if (seq === this.loopSeq && this.enabled && this.p2pPairCodeClean) {
          void this.openP2pListeningPeer(seq, this.p2pPairCodeClean);
        }
      }, 3000);
    }
  }

  private attachP2pConnection(peer: Peer, conn: DataConnection, seq: number): void {
    let authenticatedClientId: string | null = null;
    const authTimer = window.setTimeout(() => {
      if (!authenticatedClientId) {
        try {
          conn.close();
        } catch {
          // ignore
        }
      }
    }, 12_000);

    const cleanupConnection = () => {
      window.clearTimeout(authTimer);
      if (authenticatedClientId) {
        const entry = this.p2pClients.get(authenticatedClientId);
        if (entry) {
          for (const up of entry.uploads.values()) {
            up.aborted = true;
            void up.writable.abort().catch(() => {});
          }
          entry.uploads.clear();
          this.p2pClients.delete(authenticatedClientId);
          this.refreshP2pClientsList();
          this.cleanupRetiredP2pPeers();
          this.emit();
        }
        authenticatedClientId = null;
      }
    };

    conn.on('data', (raw: unknown) => {
      if (seq !== this.loopSeq || !this.enabled) {
        try {
          conn.close();
        } catch {
          // ignore
        }
        return;
      }

      // Binary frame (upload chunks)
      if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
        if (!authenticatedClientId) return;
        const entry = this.p2pClients.get(authenticatedClientId);
        if (!entry) return;
        entry.info.lastSeen = Date.now();
        const frame = unpackP2pFrame(raw);
        if (!frame) return;
        if (frame.header.kind === 'upload-chunk') {
          this.handleP2pUploadChunk(entry, frame.header, frame.payload);
        }
        return;
      }

      if (!raw || typeof raw !== 'object') return;
      const msg = raw as Record<string, unknown>;
      const type = String(msg.type || '');

      if (type === 'auth') {
        if (authenticatedClientId) return;
        if (this.p2pAuthFailures >= MAX_P2P_AUTH_FAILURES) {
          try {
            conn.send({
              type: 'auth:error',
              error: 'Muitas tentativas inválidas. Gere um novo código no PC hospedeiro.',
            });
          } catch {
            // ignore
          }
          conn.close();
          return;
        }
        if (!this.pairCodeExpiresAt || Date.now() > this.pairCodeExpiresAt) {
          try {
            conn.send({
              type: 'auth:error',
              error: 'Código expirado. Gere um novo código no PC hospedeiro.',
            });
          } catch {
            // ignore
          }
          conn.close();
          return;
        }
        const providedClean = normalizePairCode8(msg.pairCode);
        if (!this.p2pPairCodeClean || providedClean !== this.p2pPairCodeClean) {
          this.p2pAuthFailures += 1;
          try {
            conn.send({
              type: 'auth:error',
              error: 'Código inválido ou expirado.',
            });
          } catch {
            // ignore
          }
          conn.close();
          return;
        }

        window.clearTimeout(authTimer);
        const now = Date.now();
        const clientId = randomToken('cli');
        const clientToken = randomToken('tok');
        const clientName =
          typeof msg.clientName === 'string' && msg.clientName.trim()
            ? msg.clientName.trim().slice(0, 64)
            : 'Outro PC (Web)';

        const entry: P2pClientEntry = {
          peer,
          conn,
          clientToken,
          info: {
            id: clientId,
            name: clientName,
            pairedAt: now,
            lastSeen: now,
            online: true,
          },
          uploads: new Map(),
        };
        authenticatedClientId = clientId;
        this.p2pClients.set(clientId, entry);
        // Single-use code (same rule as the HTTP relay): consume it after a
        // successful auth so a seen/leaked code cannot pair another client.
        // The already-authenticated connection is not affected; the host
        // generates a new code (regenerateCode) for the next client.
        this.p2pPairCodeClean = null;
        this.pairCode = null;
        this.pairCodeExpiresAt = null;
        this.refreshP2pClientsList();
        this.emit();

        try {
          conn.send({
            type: 'auth:ok',
            hostId: this.hostId,
            computerName: this.computerName,
            shares: this.shareSummaries(),
            clientId,
            clientToken,
            pairedAt: now,
          });
        } catch {
          cleanupConnection();
        }
        return;
      }

      // All non-auth messages require an authenticated session
      if (!authenticatedClientId) return;
      const entry = this.p2pClients.get(authenticatedClientId);
      if (!entry) return;
      entry.info.lastSeen = Date.now();

      if (type === 'ping') {
        try {
          conn.send({ type: 'pong', ts: msg.ts });
        } catch {
          // ignore
        }
        return;
      }

      if (type === 'rpc') {
        void this.handleP2pRpc(entry, msg);
        return;
      }

      if (type === 'file-pull') {
        void this.handleP2pFilePull(entry, msg);
        return;
      }

      if (type === 'upload-init') {
        void this.handleP2pUploadInit(entry, msg);
        return;
      }

      if (type === 'upload-abort') {
        const transferId = String(msg.transferId || '');
        const up = entry.uploads.get(transferId);
        if (up) {
          up.aborted = true;
          entry.uploads.delete(transferId);
          void up.writable.abort().catch(() => {});
        }
      }
    });

    conn.on('close', cleanupConnection);
    conn.on('error', cleanupConnection);
  }

  private async handleP2pRpc(entry: P2pClientEntry, msg: Record<string, unknown>): Promise<void> {
    const reqId = String(msg.reqId || '');
    const op = String(msg.op || '');
    const shareId = String(msg.shareId || '');
    const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<
      string,
      unknown
    >;

    try {
      const data = await this.executeShareRpc(op, shareId, params);
      if (entry.conn.open) {
        entry.conn.send({ type: 'rpc:res', reqId, ok: true, data });
      }
    } catch (err) {
      if (entry.conn.open) {
        entry.conn.send({
          type: 'rpc:res',
          reqId,
          ok: false,
          error: err instanceof Error ? err.message : 'Erro ao executar operação no HD.',
        });
      }
    }
  }

  private async handleP2pFilePull(
    entry: P2pClientEntry,
    msg: Record<string, unknown>
  ): Promise<void> {
    const transferId = String(msg.transferId || '');
    const shareId = String(msg.shareId || '');
    const relPath = msg.path;
    const kind = msg.kind === 'thumb' ? 'thumb' : 'file';
    const size = Math.max(96, Math.min(512, Number(msg.size) || 280));

    const share = this.shares.get(shareId);
    if (!share) {
      if (entry.conn.open) {
        entry.conn.send({
          type: 'dl:error',
          transferId,
          error: 'Pasta compartilhada não encontrada.',
        });
      }
      return;
    }

    try {
      const { parent, name } = await resolveParentAndName(share.handle, relPath, false);
      const fh = await parent.getFileHandle(name);
      const file = await fh.getFile();
      const bodyBlob: Blob =
        kind === 'thumb' ? await generateImageThumbnailBlob(file, size) : file;
      const mime =
        kind === 'thumb' ? 'image/jpeg' : file.type || 'application/octet-stream';

      if (!entry.conn.open) return;
      entry.conn.send({
        type: 'dl:meta',
        transferId,
        size: bodyBlob.size,
        mime,
      });

      const dc = entry.conn.dataChannel;
      const isAborted = () => !this.enabled || !entry.conn.open;

      if (bodyBlob.size === 0) {
        const frame = packP2pFrame(
          { kind: 'dl-chunk', transferId, offset: 0, total: 0, mime, eof: true },
          new Uint8Array(0)
        );
        entry.conn.send(frame.buffer);
        return;
      }

      let offset = 0;
      while (offset < bodyBlob.size) {
        if (isAborted()) return;
        const end = Math.min(offset + P2P_CHUNK_SIZE, bodyBlob.size);
        const eof = end >= bodyBlob.size;
        const sliceBuf = await bodyBlob.slice(offset, end).arrayBuffer();
        await waitForDataChannelDrain(dc, isAborted);
        if (isAborted()) return;
        const frame = packP2pFrame(
          { kind: 'dl-chunk', transferId, offset, total: bodyBlob.size, mime, eof },
          new Uint8Array(sliceBuf)
        );
        entry.conn.send(frame.buffer);
        offset = end;
      }
    } catch (err) {
      if (entry.conn.open) {
        entry.conn.send({
          type: 'dl:error',
          transferId,
          error: err instanceof Error ? err.message : 'Falha ao ler arquivo no HD.',
        });
      }
    }
  }

  private async handleP2pUploadInit(
    entry: P2pClientEntry,
    msg: Record<string, unknown>
  ): Promise<void> {
    const transferId = String(msg.transferId || '');
    const shareId = String(msg.shareId || '');
    const relPath = msg.path;

    const share = this.shares.get(shareId);
    if (!share || !share.writable) {
      if (entry.conn.open) {
        entry.conn.send({
          type: 'upload:ready',
          transferId,
          ok: false,
          error: 'Esta pasta foi compartilhada apenas para leitura.',
        });
      }
      return;
    }

    try {
      const { parent, name } = await resolveParentAndName(share.handle, relPath, true);
      const fh = await parent.getFileHandle(name, { create: true });
      const writable = await fh.createWritable();
      entry.uploads.set(transferId, {
        writable,
        queue: Promise.resolve(),
        aborted: false,
        failedMessage: null,
      });
      if (entry.conn.open) {
        entry.conn.send({ type: 'upload:ready', transferId, ok: true });
      }
    } catch (err) {
      if (entry.conn.open) {
        entry.conn.send({
          type: 'upload:ready',
          transferId,
          ok: false,
          error: err instanceof Error ? err.message : 'Não foi possível preparar a gravação no HD.',
        });
      }
    }
  }

  private handleP2pUploadChunk(
    entry: P2pClientEntry,
    header: Record<string, unknown>,
    payload: Uint8Array
  ): void {
    const transferId = String(header.transferId || '');
    const eof = Boolean(header.eof);
    const up = entry.uploads.get(transferId);
    if (!up || up.aborted) return;

    // Copy chunk bytes into an owned ArrayBuffer before queueing async write
    const ownedCopy = new Uint8Array(new ArrayBuffer(payload.byteLength));
    ownedCopy.set(payload);

    up.queue = up.queue.then(async () => {
      if (up.aborted) return;
      try {
        if (ownedCopy.byteLength > 0) {
          await up.writable.write(ownedCopy);
        }
        if (eof) {
          await up.writable.close();
          entry.uploads.delete(transferId);
          if (entry.conn.open) {
            entry.conn.send({ type: 'upload:done', transferId, ok: true });
          }
        }
      } catch (err) {
        up.aborted = true;
        entry.uploads.delete(transferId);
        try {
          await up.writable.abort();
        } catch {
          // ignore
        }
        if (entry.conn.open) {
          entry.conn.send({
            type: 'upload:done',
            transferId,
            ok: false,
            error: err instanceof Error ? err.message : 'Falha ao gravar arquivo no HD.',
          });
        }
      }
    });
  }

  // ===========================================================================
  // HTTP-Stream Host Engine (Express / Node deployments)
  // ===========================================================================

  private async registerAndStartLoop(seq: number): Promise<void> {
    this.connecting = true;
    this.emit();
    try {
      const res = await fetch('/api/web-hd/host/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          computerName: this.computerName,
          shares: this.shareSummaries(),
        }),
      });
      const data = await parseApiJson<{
        hostId: string;
        hostSecret: string;
        pairCode: string;
        pairCodeExpiresAt: number;
        clients?: WebHdConnectedClient[];
      }>(res);

      if (seq !== this.loopSeq || !this.enabled) return;
      this.hostId = data.hostId;
      this.hostSecret = data.hostSecret;
      this.pairCode = data.pairCode;
      this.pairCodeExpiresAt = data.pairCodeExpiresAt;
      this.clients = Array.isArray(data.clients) ? data.clients : [];
      this.connecting = false;
      this.connected = true;
      this.error = null;
      this.emit();

      void this.pollLoop(seq);
    } catch (err) {
      if (seq !== this.loopSeq || !this.enabled) return;
      this.connecting = false;
      this.connected = false;
      this.error =
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar o compartilhamento web. Tentando novamente...';
      this.emit();
      window.setTimeout(() => {
        if (seq === this.loopSeq && this.enabled) {
          void this.registerAndStartLoop(seq);
        }
      }, 3000);
    }
  }

  private async pollLoop(seq: number): Promise<void> {
    while (seq === this.loopSeq && this.enabled && this.hostId && this.hostSecret) {
      const ctrl = new AbortController();
      this.pollAbort = ctrl;
      try {
        const res = await fetch(
          `/api/web-hd/host/poll?hostId=${encodeURIComponent(this.hostId)}`,
          {
            method: 'GET',
            headers: this.authHeaders(),
            signal: ctrl.signal,
            cache: 'no-store',
          }
        );

        if (seq !== this.loopSeq || !this.enabled) return;

        if (res.status === 401) {
          // Server restarted or session expired — automatically re-register cleanly
          this.hostId = null;
          this.hostSecret = null;
          this.connected = false;
          this.emit();
          void this.registerAndStartLoop(seq);
          return;
        }

        const data = await parseApiJson<{
          events?: Array<Record<string, unknown>>;
          clients?: WebHdConnectedClient[];
          stopped?: boolean;
        }>(res);

        if (data.stopped) {
          this.stopSharing();
          return;
        }

        let changed = false;
        if (!this.connected || this.error) {
          this.connected = true;
          this.error = null;
          changed = true;
        }
        if (Array.isArray(data.clients)) {
          this.clients = data.clients;
          changed = true;
        }
        if (changed) this.emit();

        for (const ev of data.events ?? []) {
          void this.dispatchHostEvent(ev);
        }
      } catch {
        if (ctrl.signal.aborted || seq !== this.loopSeq || !this.enabled) return;
        this.error = 'Conexão instável com o servidor. Reconectando...';
        this.emit();
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }

  private async sendReply(
    reqId: string,
    ok: boolean,
    data?: unknown,
    error?: string
  ): Promise<void> {
    if (!this.hostId || !this.hostSecret) return;
    try {
      await fetch('/api/web-hd/host/reply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...this.authHeaders(),
        },
        body: JSON.stringify({ reqId, ok, data, error }),
      });
    } catch {
      // ignore
    }
  }

  private async failStream(transferId: string, error: string): Promise<void> {
    if (!this.hostId || !this.hostSecret) return;
    try {
      await fetch(`/api/web-hd/host/stream-fail/${encodeURIComponent(transferId)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...this.authHeaders(),
        },
        body: JSON.stringify({ error }),
      });
    } catch {
      // ignore
    }
  }

  private async dispatchHostEvent(ev: Record<string, unknown>): Promise<void> {
    const type = String(ev.type || '');
    if (type === 'pair-code-consumed') {
      // The relay consumed the single-use code on a successful pairing;
      // clear it from the UI until the host generates a new one.
      this.pairCode = null;
      this.pairCodeExpiresAt = null;
      this.emit();
      return;
    }
    if (type === 'clients' && Array.isArray(ev.clients)) {
      this.clients = ev.clients as WebHdConnectedClient[];
      this.emit();
      return;
    }

    if (type === 'rpc') {
      await this.handleRpc(ev);
      return;
    }

    if (type === 'file-pull') {
      await this.handleFilePull(ev);
      return;
    }

    if (type === 'file-push') {
      await this.handleFilePush(ev);
    }
  }

  // ===========================================================================
  // Shared Filesystem RPC Engine (used by both HTTP-stream and P2P WebRTC)
  // ===========================================================================

  private async executeShareRpc(
    op: string,
    shareId: string,
    params: Record<string, unknown>
  ): Promise<unknown> {
    const share = this.shares.get(shareId);
    if (!share) {
      throw new Error('Pasta compartilhada não encontrada.');
    }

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
          entries.push({ name: handle.name, kind: 'directory', size: 0, lastModified: 0 });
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
            entries.push({ name: handle.name, kind: 'file', size: 0, lastModified: 0 });
          }
        }
      }
      entries.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
        return compareNames(a.name, b.name);
      });
      return {
        share: share.id,
        path: parts.join('/'),
        writable: share.writable,
        entries,
      };
    }

    if (op === 'search') {
      const query = typeof params.q === 'string' ? params.q.trim().toLowerCase() : '';
      if (!query) {
        return {
          share: share.id,
          query: '',
          truncated: false,
          entries: [],
        };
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
              results.push({ name: handle.name, path: rel, kind: 'directory', size: 0, lastModified: 0 });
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
                results.push({ name: handle.name, path: rel, kind: 'file', size: 0, lastModified: 0 });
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
      return {
        share: share.id,
        query,
        truncated,
        entries: results,
      };
    }

    if (!share.writable) {
      throw new Error('Esta pasta foi compartilhada apenas para leitura.');
    }

    if (op === 'mkdir') {
      const parts = normalizeRelParts(params.path);
      if (parts.length === 0) throw new Error('Nome da pasta obrigatório.');
      await resolveDir(share.handle, parts, true);
      return { ok: true };
    }

    if (op === 'rename') {
      const newName = validateFileName(params.newName);
      const { parent, name } = await resolveParentAndName(share.handle, params.path, false);
      if (name === newName) {
        return { ok: true };
      }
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
            'Este navegador não suporta renomear pastas diretamente. Tente em Chrome/Edge atualizado.'
          );
        }
      }
      return { ok: true };
    }

    if (op === 'delete') {
      const { parent, name } = await resolveParentAndName(share.handle, params.path, false);
      await parent.removeEntry(name, { recursive: true });
      return { ok: true };
    }

    throw new Error('Operação desconhecida.');
  }

  private async handleRpc(ev: Record<string, unknown>): Promise<void> {
    const reqId = String(ev.reqId || '');
    const op = String(ev.op || '');
    const shareId = String(ev.shareId || '');
    const params = (ev.params && typeof ev.params === 'object' ? ev.params : {}) as Record<
      string,
      unknown
    >;

    try {
      const data = await this.executeShareRpc(op, shareId, params);
      await this.sendReply(reqId, true, data);
    } catch (err) {
      await this.sendReply(
        reqId,
        false,
        undefined,
        err instanceof Error ? err.message : 'Erro ao executar operação no HD.'
      );
    }
  }

  private async handleFilePull(ev: Record<string, unknown>): Promise<void> {
    const transferId = String(ev.transferId || '');
    const shareId = String(ev.shareId || '');
    const relPath = ev.path;
    const kind = ev.kind === 'thumb' ? 'thumb' : 'file';
    const size = Math.max(96, Math.min(512, Number(ev.size) || 280));

    const share = this.shares.get(shareId);
    if (!share) {
      await this.failStream(transferId, 'Pasta compartilhada não encontrada.');
      return;
    }

    try {
      const { parent, name } = await resolveParentAndName(share.handle, relPath, false);
      const fh = await parent.getFileHandle(name);
      const file = await fh.getFile();
      const bodyBlob: Blob =
        kind === 'thumb' ? await generateImageThumbnailBlob(file, size) : file;
      const mime =
        kind === 'thumb' ? 'image/jpeg' : file.type || 'application/octet-stream';

      await fetch(`/api/web-hd/host/stream-up/${encodeURIComponent(transferId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Mime': mime,
          'X-File-Size': String(bodyBlob.size),
          ...this.authHeaders(),
        },
        body: bodyBlob,
      });
    } catch (err) {
      await this.failStream(
        transferId,
        err instanceof Error ? err.message : 'Falha ao ler arquivo no HD.'
      );
    }
  }

  private async handleFilePush(ev: Record<string, unknown>): Promise<void> {
    const transferId = String(ev.transferId || '');
    const shareId = String(ev.shareId || '');
    const relPath = ev.path;
    const doneReqId = `upload:${transferId}`;

    const share = this.shares.get(shareId);
    if (!share || !share.writable) {
      await this.failStream(transferId, 'Esta pasta foi compartilhada apenas para leitura.');
      return;
    }

    let writable: FileSystemWritableFileStream | null = null;
    try {
      const { parent, name } = await resolveParentAndName(share.handle, relPath, true);
      const fh = await parent.getFileHandle(name, { create: true });
      writable = await fh.createWritable();

      const res = await fetch(
        `/api/web-hd/host/stream-down/${encodeURIComponent(transferId)}`,
        {
          method: 'GET',
          headers: this.authHeaders(),
          cache: 'no-store',
        }
      );
      if (!res.ok) {
        throw new Error(`Falha ao receber stream de upload (HTTP ${res.status}).`);
      }
      if (res.body) {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            await writable.write(value);
          }
        }
      } else {
        const blob = await res.blob();
        await writable.write(blob);
      }
      await writable.close();
      writable = null;
      await this.sendReply(doneReqId, true, { ok: true });
    } catch (err) {
      if (writable) {
        try {
          await writable.abort();
        } catch {
          // ignore
        }
      }
      const msg = err instanceof Error ? err.message : 'Falha ao gravar arquivo no HD.';
      await this.sendReply(doneReqId, false, undefined, msg);
      await this.failStream(transferId, msg);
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
