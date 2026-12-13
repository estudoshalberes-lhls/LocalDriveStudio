import { useEffect, useState } from 'react';
import type { ExtendedFileSystemDirectoryHandle } from '../types/files';

/**
 * Browser-side Host engine for "HD na Rede (Web)".
 *
 * Uses pure HTTPS (/api/web-hd/host/*) with 22s long-polling and direct
 * binary streaming — works reliably behind reverse proxies, Cloud Run,
 * AI Studio previews, and corporate firewalls with zero WebSocket dependency.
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

const MAX_SEARCH_RESULTS = 200;
const MAX_SEARCH_SCANNED = 5000;
const MAX_THUMB_SOURCE_BYTES = 35 * 1024 * 1024;
const NAME_STORAGE_KEY = 'localdrive:web-hd-computer-name';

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
    this.error = null;
    this.loopSeq += 1;
    void this.registerAndStartLoop(this.loopSeq);
    this.emit();
  }

  stopSharing(): void {
    const prevHostId = this.hostId;
    const prevSecret = this.hostSecret;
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
    this.emit();

    if (prevHostId && prevSecret) {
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
    if (!this.enabled || !this.hostId || !this.hostSecret) return;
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
      } catch (err) {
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

  private async handleRpc(ev: Record<string, unknown>): Promise<void> {
    const reqId = String(ev.reqId || '');
    const op = String(ev.op || '');
    const shareId = String(ev.shareId || '');
    const params = (ev.params && typeof ev.params === 'object' ? ev.params : {}) as Record<
      string,
      unknown
    >;

    const share = this.shares.get(shareId);
    if (!share) {
      await this.sendReply(reqId, false, undefined, 'Pasta compartilhada não encontrada.');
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
          return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
        });
        await this.sendReply(reqId, true, {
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
          await this.sendReply(reqId, true, {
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
        await this.sendReply(reqId, true, {
          share: share.id,
          query,
          truncated,
          entries: results,
        });
        return;
      }

      if (!share.writable) {
        await this.sendReply(
          reqId,
          false,
          undefined,
          'Esta pasta foi compartilhada apenas para leitura.'
        );
        return;
      }

      if (op === 'mkdir') {
        const parts = normalizeRelParts(params.path);
        if (parts.length === 0) throw new Error('Nome da pasta obrigatório.');
        await resolveDir(share.handle, parts, true);
        await this.sendReply(reqId, true, { ok: true });
        return;
      }

      if (op === 'rename') {
        const newName = validateFileName(params.newName);
        const { parent, name } = await resolveParentAndName(share.handle, params.path, false);
        if (name === newName) {
          await this.sendReply(reqId, true, { ok: true });
          return;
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
        await this.sendReply(reqId, true, { ok: true });
        return;
      }

      if (op === 'delete') {
        const { parent, name } = await resolveParentAndName(share.handle, params.path, false);
        await parent.removeEntry(name, { recursive: true });
        await this.sendReply(reqId, true, { ok: true });
        return;
      }

      await this.sendReply(reqId, false, undefined, 'Operação desconhecida.');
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
