import crypto from 'node:crypto';
import type http from 'node:http';
import type { Express as ExpressApp, Request, Response } from 'express';

/**
 * Pure-HTTPS real-time relay for browser-to-browser "HD na Rede (Web)".
 *
 * Works through 100% of reverse proxies, CDNs, Cloud Run, AI Studio previews,
 * and corporate firewalls (zero WebSocket Upgrade dependency):
 * - Instant JSON control & pairing via standard /api/web-hd/* endpoints.
 * - Sub-millisecond event delivery via 22s HTTP long-polling.
 * - Zero-disk, zero-buffer binary file streaming via direct req.pipe(res).
 *
 * Security:
 * - Pairing codes: 8 unambiguous chars (XXXX-XXXX, 40-bit space, 10 min TTL),
 *   timing-safe SHA-256 verification, and per-IP brute-force rate limiting.
 *   A code is single-use: it is consumed on the first successful pairing and
 *   the host must generate a new one (host/new-code) for the next client.
 * - X-Forwarded-For is only trusted behind an explicitly configured proxy
 *   (LOCALDRIVE_TRUST_PROXY=1/true or VERCEL=1/true); otherwise the socket
 *   address is used, so rotating the header cannot reset rate limits.
 * - Rooms per creator IP, register rate, event queues and pending
 *   RPCs/downloads/uploads are all capped (429 when exceeded), and control
 *   request bodies / RPC params have small size caps enforced here, even if
 *   the app-wide JSON limit is much larger.
 * - Host secrets & client tokens stored strictly as SHA-256 hashes.
 * - Server validates share existence and writable flag on every write/upload
 *   before forwarding to the Host (defense-in-depth).
 */

export interface WebHdShareInfo {
  id: string;
  name: string;
  writable: boolean;
}

interface PairedClient {
  id: string;
  name: string;
  tokenHash: string;
  pairedAt: number;
  lastSeen: number;
  queue: Array<Record<string, unknown>>;
  waiter: {
    res: Response;
    timer: NodeJS.Timeout;
  } | null;
}

interface HostRoom {
  hostId: string;
  hostSecretHash: string;
  computerName: string;
  shares: WebHdShareInfo[];
  /** Null after the code is consumed by a successful pairing (single-use). */
  pairCodeHash: string | null;
  pairCodeExpiresAt: number;
  creatorIp: string;
  hostQueue: Array<Record<string, unknown>>;
  hostWaiter: {
    res: Response;
    timer: NodeJS.Timeout;
  } | null;
  lastHostSeen: number;
  clients: Map<string, PairedClient>;
  createdAt: number;
  lastActivity: number;
}

interface PendingRpc {
  hostId: string;
  clientId?: string;
  res: Response;
  timer: NodeJS.Timeout;
}

interface PendingDownload {
  transferId: string;
  hostId: string;
  clientId?: string;
  clientRes: Response;
  claimed: boolean;
  timer: NodeJS.Timeout;
}

interface PendingUpload {
  transferId: string;
  hostId: string;
  clientId?: string;
  clientReq: Request;
  clientRes: Response;
  claimed: boolean;
  timer: NodeJS.Timeout;
}

const PAIR_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 chars -> 40 bits
const PAIR_TTL_MS = 10 * 60 * 1000;
const POLL_TIMEOUT_MS = 22_000;
const RPC_TIMEOUT_MS = 45_000;
const TRANSFER_TIMEOUT_MS = 120_000;
const HOST_ONLINE_GRACE_MS = 45_000;
const HOST_EXPIRE_MS = 3 * 60 * 1000;
const ROOM_IDLE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ROOMS = 200;
const MAX_CLIENTS_PER_HOST = 16;
const MAX_SHARES_PER_HOST = 24;
const PAIR_FAIL_WINDOW_MS = 15 * 60 * 1000;
const PAIR_FAIL_LIMIT = 15;
const MAX_ROOMS_PER_IP = 5;
const REGISTER_WINDOW_MS = 10 * 60 * 1000;
const REGISTER_LIMIT_PER_IP = 20;
const MAX_HOST_QUEUE = 200;
const MAX_CLIENT_QUEUE = 100;
const MAX_PENDING_RPCS_PER_HOST = 32;
const MAX_PENDING_RPCS_PER_CLIENT = 16;
const MAX_PENDING_TRANSFERS_PER_HOST = 8;
const MAX_PENDING_TRANSFERS_PER_CLIENT = 8;
/** Caps for JSON control bodies, enforced in the relay itself (the app-wide
 * JSON limit may be far larger and must not apply to pairing/RPC params). */
const MAX_CONTROL_BODY_BYTES = 64 * 1024;
const MAX_RPC_BODY_BYTES = 32 * 1024;
const MAX_RPC_PARAMS_BYTES = 16 * 1024;
/** Host replies carry directory listings, so they get a larger (still capped) budget. */
const MAX_REPLY_BODY_BYTES = 4 * 1024 * 1024;

const WRITE_OPS = new Set(['mkdir', 'rename', 'delete']);
const RPC_OPS = new Set(['list', 'search', 'mkdir', 'rename', 'delete']);

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function normalizePairCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, '');
}

function formatPairCode(clean8: string): string {
  return `${clean8.slice(0, 4)}-${clean8.slice(4, 8)}`;
}

function generatePairCode(): { clean: string; formatted: string } {
  const bytes = crypto.randomBytes(8);
  let clean = '';
  for (let i = 0; i < 8; i += 1) {
    clean += PAIR_CODE_ALPHABET[bytes[i] % PAIR_CODE_ALPHABET.length];
  }
  return { clean, formatted: formatPairCode(clean) };
}

function sanitizeLabel(raw: unknown, fallback: string, maxLen = 64): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeShares(raw: unknown): WebHdShareInfo[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: WebHdShareInfo[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id =
      typeof rec.id === 'string' ? rec.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
    const name = sanitizeLabel(rec.name, '', 80);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      writable: Boolean(rec.writable),
    });
    if (out.length >= MAX_SHARES_PER_HOST) break;
  }
  return out;
}

function sanitizeMime(raw: unknown): string {
  if (typeof raw !== 'string') return 'application/octet-stream';
  const cleaned = raw.replace(/[\r\n]/g, '').trim().slice(0, 120);
  return /^[a-zA-Z0-9.+/-]+(;\s*charset=[a-zA-Z0-9._-]+)?$/.test(cleaned)
    ? cleaned
    : 'application/octet-stream';
}

function trustProxyEnabled(): boolean {
  const on = (v: string | undefined) => /^(1|true)$/i.test((v || '').trim());
  return on(process.env.LOCALDRIVE_TRUST_PROXY) || on(process.env.VERCEL);
}

function extractClientIp(req: Request): string {
  // Only trust X-Forwarded-For behind a known proxy (explicit opt-in).
  // Running directly (desktop/LAN), any client could rotate the header to
  // reset per-IP rate limits, so the socket address is authoritative.
  if (trustProxyEnabled()) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim().slice(0, 64);
    }
  }
  return (req.socket.remoteAddress || 'unknown').slice(0, 64);
}

/**
 * Rejects oversized JSON control bodies inside the relay. Checks the declared
 * Content-Length and, because a global JSON parser may already have accepted
 * a huge body (or the request may be chunked), the serialized body size too.
 * Returns true when the request was rejected (413 already sent).
 */
function rejectOversizedBody(req: Request, res: Response, limitBytes: number): boolean {
  const declared = Number(req.headers['content-length'] || 0);
  let serialized = 0;
  if (req.body && typeof req.body === 'object') {
    try {
      serialized = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
    } catch {
      serialized = limitBytes + 1;
    }
  }
  if (declared > limitBytes || serialized > limitBytes) {
    res.status(413).json({ ok: false, error: 'Requisição grande demais.' });
    return true;
  }
  return false;
}

function headerStr(req: Request, name: string): string {
  const val = req.headers[name.toLowerCase()];
  return typeof val === 'string' ? val.trim() : '';
}

export function registerWebHdRelay(app: ExpressApp, _server?: http.Server): void {
  const rooms = new Map<string, HostRoom>();
  const pendingRpcs = new Map<string, PendingRpc>();
  const pendingDownloads = new Map<string, PendingDownload>();
  const pendingUploads = new Map<string, PendingUpload>();
  const pairFailures = new Map<string, { count: number; resetAt: number }>();
  const registerAttempts = new Map<string, { count: number; resetAt: number }>();

  const isPairRateLimited = (ip: string): boolean => {
    const now = Date.now();
    const rec = pairFailures.get(ip);
    if (!rec || now >= rec.resetAt) return false;
    return rec.count >= PAIR_FAIL_LIMIT;
  };

  const recordPairFailure = (ip: string): void => {
    const now = Date.now();
    const rec = pairFailures.get(ip);
    if (!rec || now >= rec.resetAt) {
      pairFailures.set(ip, { count: 1, resetAt: now + PAIR_FAIL_WINDOW_MS });
    } else {
      rec.count += 1;
    }
  };

  const isHostOnline = (room: HostRoom): boolean =>
    Boolean(room.hostWaiter) || Date.now() - room.lastHostSeen <= HOST_ONLINE_GRACE_MS;

  const publicClients = (room: HostRoom) => {
    const now = Date.now();
    return [...room.clients.values()].map((c) => ({
      id: c.id,
      name: c.name,
      pairedAt: c.pairedAt,
      lastSeen: c.lastSeen,
      online: Boolean(c.waiter) || now - c.lastSeen <= HOST_ONLINE_GRACE_MS,
    }));
  };

  const NON_CRITICAL_HOST_EVENTS = new Set(['clients']);
  const NON_CRITICAL_CLIENT_EVENTS = new Set(['shares-updated']);

  /**
   * Enqueues an event respecting the queue cap. Non-critical events are
   * dropped (or evicted) when full; critical ones evict the oldest
   * non-critical event. Returns false when the event could not be queued.
   * Callers that must not lose the event (RPC/download/upload) check the cap
   * up front and answer 429 instead of creating a pending entry.
   */
  const enqueueCapped = (
    queue: Array<Record<string, unknown>>,
    event: Record<string, unknown>,
    cap: number,
    nonCritical: Set<string>
  ): boolean => {
    if (queue.length >= cap) {
      if (nonCritical.has(String(event.type || ''))) return false;
      const evictAt = queue.findIndex((e) => nonCritical.has(String(e.type || '')));
      if (evictAt === -1) return false;
      queue.splice(evictAt, 1);
    }
    queue.push(event);
    return true;
  };

  const countPending = <T extends { hostId: string; clientId?: string }>(
    map: Map<string, T>,
    hostId: string,
    clientId?: string
  ): number => {
    let n = 0;
    for (const p of map.values()) {
      if (p.hostId !== hostId) continue;
      if (clientId !== undefined && p.clientId !== clientId) continue;
      n += 1;
    }
    return n;
  };

  const pushHostEvent = (room: HostRoom, event: Record<string, unknown>): boolean => {
    const queued = enqueueCapped(room.hostQueue, event, MAX_HOST_QUEUE, NON_CRITICAL_HOST_EVENTS);
    if (room.hostWaiter) {
      const waiter = room.hostWaiter;
      room.hostWaiter = null;
      clearTimeout(waiter.timer);
      const events = room.hostQueue.splice(0);
      if (!waiter.res.headersSent) {
        waiter.res.setHeader('Cache-Control', 'no-store, no-transform');
        waiter.res.json({ events, clients: publicClients(room) });
      }
    }
    return queued;
  };

  const pushClientEvent = (client: PairedClient, event: Record<string, unknown>): boolean => {
    const queued = enqueueCapped(client.queue, event, MAX_CLIENT_QUEUE, NON_CRITICAL_CLIENT_EVENTS);
    if (client.waiter) {
      const waiter = client.waiter;
      client.waiter = null;
      clearTimeout(waiter.timer);
      const events = client.queue.splice(0);
      if (!waiter.res.headersSent) {
        waiter.res.setHeader('Cache-Control', 'no-store, no-transform');
        waiter.res.json({ events });
      }
    }
    return queued;
  };

  const broadcastToClients = (room: HostRoom, event: Record<string, unknown>) => {
    for (const c of room.clients.values()) {
      pushClientEvent(c, event);
    }
  };

  const notifyHostClients = (room: HostRoom) => {
    pushHostEvent(room, {
      type: 'clients',
      clients: publicClients(room),
    });
  };

  const destroyRoom = (
    hostId: string,
    reason = 'O computador hospedeiro encerrou o compartilhamento.'
  ) => {
    const room = rooms.get(hostId);
    if (!room) return;
    rooms.delete(hostId);
    if (room.hostWaiter) {
      clearTimeout(room.hostWaiter.timer);
      if (!room.hostWaiter.res.headersSent) {
        room.hostWaiter.res.json({ events: [], stopped: true });
      }
      room.hostWaiter = null;
    }
    for (const c of room.clients.values()) {
      pushClientEvent(c, { type: 'host-offline', hostId, reason });
    }
    room.clients.clear();

    for (const [reqId, p] of pendingRpcs.entries()) {
      if (p.hostId !== hostId) continue;
      clearTimeout(p.timer);
      pendingRpcs.delete(reqId);
      if (!p.res.headersSent) {
        p.res.status(503).json({ ok: false, error: reason });
      }
    }
    for (const [tid, d] of pendingDownloads.entries()) {
      if (d.hostId !== hostId) continue;
      clearTimeout(d.timer);
      pendingDownloads.delete(tid);
      if (!d.clientRes.headersSent) {
        d.clientRes.status(503).json({ error: reason });
      }
    }
    for (const [tid, u] of pendingUploads.entries()) {
      if (u.hostId !== hostId) continue;
      clearTimeout(u.timer);
      pendingUploads.delete(tid);
      if (!u.clientRes.headersSent) {
        u.clientRes.status(503).json({ error: reason });
      }
    }
  };

  const authHost = (req: Request, res: Response): HostRoom | null => {
    const hostId = headerStr(req, 'x-host-id') || (typeof req.query.hostId === 'string' ? req.query.hostId : '');
    const secret = headerStr(req, 'x-host-secret');
    const room = rooms.get(hostId);
    if (!room || !secret || !timingSafeHexEqual(room.hostSecretHash, sha256Hex(secret))) {
      res.status(401).json({ error: 'Sessão de compartilhamento inválida ou expirada.' });
      return null;
    }
    room.lastHostSeen = Date.now();
    room.lastActivity = Date.now();
    return room;
  };

  const authClient = (
    req: Request,
    res: Response
  ): { room: HostRoom; client: PairedClient } | null => {
    const hostId = headerStr(req, 'x-host-id') || (typeof req.query.hostId === 'string' ? req.query.hostId : '');
    const clientId = headerStr(req, 'x-client-id') || (typeof req.query.clientId === 'string' ? req.query.clientId : '');
    const token = headerStr(req, 'x-client-token');
    const room = rooms.get(hostId);
    if (!room) {
      res.status(404).json({ error: 'O computador hospedeiro não está compartilhando no momento.' });
      return null;
    }
    const client = room.clients.get(clientId);
    if (!client || !token || !timingSafeHexEqual(client.tokenHash, sha256Hex(token))) {
      res.status(401).json({ error: 'Sessão expirada ou revogada. Pareie novamente com o código.' });
      return null;
    }
    client.lastSeen = Date.now();
    room.lastActivity = Date.now();
    return { room, client };
  };

  // --- AVAILABILITY ---
  app.get('/api/web-hd/info', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ available: true, transport: 'http-stream' });
  });

  // --- HOST ROUTES ---
  app.post('/api/web-hd/host/register', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_CONTROL_BODY_BYTES)) return;
    const creatorIp = extractClientIp(req);
    const nowReg = Date.now();
    const regRec = registerAttempts.get(creatorIp);
    if (!regRec || nowReg >= regRec.resetAt) {
      registerAttempts.set(creatorIp, { count: 1, resetAt: nowReg + REGISTER_WINDOW_MS });
    } else {
      regRec.count += 1;
      if (regRec.count > REGISTER_LIMIT_PER_IP) {
        res.status(429).json({
          error: 'Muitas sessões de compartilhamento criadas. Aguarde alguns minutos e tente de novo.',
        });
        return;
      }
    }
    let roomsFromIp = 0;
    for (const room of rooms.values()) if (room.creatorIp === creatorIp) roomsFromIp += 1;
    if (roomsFromIp >= MAX_ROOMS_PER_IP) {
      res.status(429).json({
        error: 'Limite de sessões de compartilhamento simultâneas atingido neste aparelho/rede. Encerre uma sessão e tente de novo.',
      });
      return;
    }
    if (rooms.size >= MAX_ROOMS) {
      res.status(503).json({
        error: 'Limite de sessões simultâneas atingido no servidor. Tente novamente em instantes.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const hostId = crypto.randomUUID();
    const hostSecret = crypto.randomBytes(32).toString('hex');
    const { clean, formatted } = generatePairCode();
    const now = Date.now();
    const room: HostRoom = {
      hostId,
      hostSecretHash: sha256Hex(hostSecret),
      computerName: sanitizeLabel(body.computerName, 'Computador Web', 64),
      shares: sanitizeShares(body.shares),
      pairCodeHash: sha256Hex(clean),
      pairCodeExpiresAt: now + PAIR_TTL_MS,
      creatorIp,
      hostQueue: [],
      hostWaiter: null,
      lastHostSeen: now,
      clients: new Map(),
      createdAt: now,
      lastActivity: now,
    };
    rooms.set(hostId, room);
    res.json({
      hostId,
      hostSecret,
      pairCode: formatted,
      pairCodeExpiresAt: room.pairCodeExpiresAt,
      computerName: room.computerName,
      shares: room.shares,
      clients: [],
    });
  });

  app.post('/api/web-hd/host/shares', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_CONTROL_BODY_BYTES)) return;
    const room = authHost(req, res);
    if (!room) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    if (Array.isArray(body.shares)) {
      room.shares = sanitizeShares(body.shares);
    }
    if (typeof body.computerName === 'string') {
      room.computerName = sanitizeLabel(body.computerName, room.computerName, 64);
    }
    broadcastToClients(room, {
      type: 'shares-updated',
      hostId: room.hostId,
      computerName: room.computerName,
      shares: room.shares,
    });
    res.json({ ok: true, computerName: room.computerName, shares: room.shares });
  });

  app.post('/api/web-hd/host/new-code', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_CONTROL_BODY_BYTES)) return;
    const room = authHost(req, res);
    if (!room) return;
    const { clean, formatted } = generatePairCode();
    room.pairCodeHash = sha256Hex(clean);
    room.pairCodeExpiresAt = Date.now() + PAIR_TTL_MS;
    res.json({
      pairCode: formatted,
      pairCodeExpiresAt: room.pairCodeExpiresAt,
    });
  });

  app.post('/api/web-hd/host/revoke', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_CONTROL_BODY_BYTES)) return;
    const room = authHost(req, res);
    if (!room) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const clientId = typeof body.clientId === 'string' ? body.clientId : '';
    const target = room.clients.get(clientId);
    if (target) {
      room.clients.delete(clientId);
      pushClientEvent(target, {
        type: 'revoked',
        hostId: room.hostId,
        reason: 'Acesso revogado pelo computador hospedeiro.',
      });
    }
    res.json({ ok: true, clients: publicClients(room) });
  });

  app.post('/api/web-hd/host/stop', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_CONTROL_BODY_BYTES)) return;
    const room = authHost(req, res);
    if (!room) return;
    destroyRoom(room.hostId);
    res.json({ ok: true });
  });

  app.get('/api/web-hd/host/poll', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-transform');
    const room = authHost(req, res);
    if (!room) return;

    // If events are already queued, flush immediately
    if (room.hostQueue.length > 0) {
      const events = room.hostQueue.splice(0);
      res.json({ events, clients: publicClients(room) });
      return;
    }

    // Replace any stale waiter cleanly
    if (room.hostWaiter) {
      clearTimeout(room.hostWaiter.timer);
      if (!room.hostWaiter.res.headersSent) {
        room.hostWaiter.res.json({ events: [], clients: publicClients(room) });
      }
      room.hostWaiter = null;
    }

    const timer = setTimeout(() => {
      if (room.hostWaiter?.res === res) {
        room.hostWaiter = null;
        room.lastHostSeen = Date.now();
        if (!res.headersSent) {
          res.json({ events: [], clients: publicClients(room) });
        }
      }
    }, POLL_TIMEOUT_MS);

    room.hostWaiter = { res, timer };
    res.on('close', () => {
      if (!res.writableEnded && room.hostWaiter?.res === res) {
        clearTimeout(timer);
        room.hostWaiter = null;
      }
    });
  });

  app.post('/api/web-hd/host/reply', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_REPLY_BODY_BYTES)) return;
    const room = authHost(req, res);
    if (!room) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const reqId = typeof body.reqId === 'string' ? body.reqId : '';
    const pending = pendingRpcs.get(reqId);
    if (!pending || pending.hostId !== room.hostId) {
      res.json({ ok: false, expired: true });
      return;
    }
    clearTimeout(pending.timer);
    pendingRpcs.delete(reqId);
    if (!pending.res.headersSent) {
      pending.res.setHeader('Cache-Control', 'no-store');
      pending.res.json({
        ok: Boolean(body.ok),
        data: body.data,
        error: typeof body.error === 'string' ? body.error : undefined,
      });
    }
    res.json({ ok: true });
  });

  // Host pushes raw file/thumbnail stream directly into awaiting client download response
  app.put('/api/web-hd/host/stream-up/:transferId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const room = authHost(req, res);
    if (!room) return;
    const transferId = String(req.params.transferId || '');
    const dl = pendingDownloads.get(transferId);
    if (!dl || dl.hostId !== room.hostId || dl.claimed) {
      res.status(404).json({ error: 'Transferência expirada ou já finalizada.' });
      return;
    }
    dl.claimed = true;
    clearTimeout(dl.timer);
    pendingDownloads.delete(transferId);

    const mime = sanitizeMime(headerStr(req, 'x-file-mime'));
    const contentLen = headerStr(req, 'content-length') || headerStr(req, 'x-file-size');
    const clientRes = dl.clientRes;

    if (clientRes.headersSent || clientRes.destroyed) {
      req.resume();
      res.status(499).json({ error: 'Cliente cancelou o download.' });
      return;
    }

    clientRes.setHeader('Content-Type', mime);
    clientRes.setHeader('Cache-Control', 'no-store, no-transform');
    if (contentLen && /^\d+$/.test(contentLen)) {
      clientRes.setHeader('Content-Length', contentLen);
    }

    let settled = false;
    const finishHost = (status: number, body: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      if (!res.headersSent) res.status(status).json(body);
    };

    req.on('error', () => {
      if (!clientRes.writableEnded) clientRes.destroy();
      finishHost(500, { error: 'Erro ao ler stream do hospedeiro.' });
    });
    clientRes.on('error', () => {
      req.destroy();
      finishHost(499, { error: 'Cliente desconectou durante o download.' });
    });
    req.on('end', () => {
      finishHost(200, { ok: true });
    });

    req.pipe(clientRes);
  });

  app.post('/api/web-hd/host/stream-fail/:transferId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_CONTROL_BODY_BYTES)) return;
    const room = authHost(req, res);
    if (!room) return;
    const transferId = String(req.params.transferId || '');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const errorMsg =
      typeof body.error === 'string' && body.error.trim()
        ? body.error.trim()
        : 'Falha ao ler arquivo no HD remoto.';

    const dl = pendingDownloads.get(transferId);
    if (dl && dl.hostId === room.hostId) {
      clearTimeout(dl.timer);
      pendingDownloads.delete(transferId);
      if (!dl.clientRes.headersSent) {
        dl.clientRes.status(400).json({ error: errorMsg });
      }
    }
    const up = pendingUploads.get(transferId);
    if (up && up.hostId === room.hostId) {
      clearTimeout(up.timer);
      pendingUploads.delete(transferId);
      if (!up.clientRes.headersSent) {
        up.clientRes.status(400).json({ error: errorMsg });
      }
      up.clientReq.resume();
    }
    res.json({ ok: true });
  });

  // Host pulls raw uploaded file bytes directly from awaiting client PUT request
  app.get('/api/web-hd/host/stream-down/:transferId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-transform');
    const room = authHost(req, res);
    if (!room) return;
    const transferId = String(req.params.transferId || '');
    const up = pendingUploads.get(transferId);
    if (!up || up.hostId !== room.hostId || up.claimed) {
      res.status(404).json({ error: 'Upload expirado ou já iniciado.' });
      return;
    }
    up.claimed = true;
    clearTimeout(up.timer);
    pendingUploads.delete(transferId);

    const { clientReq, clientRes } = up;
    if (clientReq.destroyed) {
      res.status(499).json({ error: 'Cliente cancelou o envio.' });
      return;
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    const len = headerStr(clientReq, 'content-length');
    if (len && /^\d+$/.test(len)) {
      res.setHeader('Content-Length', len);
    }

    // Register finalization RPC so client PUT resolves only after Host flushes to disk
    const doneReqId = `upload:${transferId}`;
    const doneTimer = setTimeout(() => {
      pendingRpcs.delete(doneReqId);
      if (!clientRes.headersSent) {
        clientRes.status(504).json({ error: 'Tempo esgotado aguardando confirmação de gravação.' });
      }
    }, TRANSFER_TIMEOUT_MS);
    pendingRpcs.set(doneReqId, {
      hostId: room.hostId,
      clientId: up.clientId,
      res: clientRes,
      timer: doneTimer,
    });

    clientReq.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
    res.on('error', () => {
      clientReq.destroy();
    });

    clientReq.pipe(res);
    clientReq.resume();
  });

  // --- CLIENT ROUTES ---
  app.post('/api/web-hd/client/pair', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_CONTROL_BODY_BYTES)) return;
    const ip = extractClientIp(req);
    if (isPairRateLimited(ip)) {
      res.status(429).json({
        error: 'Muitas tentativas de pareamento inválidas. Aguarde alguns minutos.',
      });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const clean = normalizePairCode(body.pairCode);
    if (clean.length !== 8) {
      recordPairFailure(ip);
      res.status(400).json({
        error: 'Código inválido. Digite os 8 caracteres exibidos no outro PC (ex.: AB34-CD56).',
      });
      return;
    }

    const candidateHash = sha256Hex(clean);
    const now = Date.now();
    let matchedRoom: HostRoom | null = null;
    for (const room of rooms.values()) {
      if (!isHostOnline(room)) continue;
      if (now > room.pairCodeExpiresAt) continue;
      if (room.pairCodeHash && timingSafeHexEqual(room.pairCodeHash, candidateHash)) {
        matchedRoom = room;
        break;
      }
    }

    if (!matchedRoom) {
      recordPairFailure(ip);
      res.status(404).json({
        error:
          'Código não encontrado ou expirado. Verifique se o outro PC está com o compartilhamento ligado e gere um novo código se necessário.',
      });
      return;
    }

    if (matchedRoom.clients.size >= MAX_CLIENTS_PER_HOST) {
      res.status(429).json({
        error: 'O computador hospedeiro atingiu o limite de conexões simultâneas.',
      });
      return;
    }

    const clientId = crypto.randomUUID();
    const clientToken = crypto.randomBytes(32).toString('hex');
    const clientName = sanitizeLabel(body.clientName, 'Outro PC (Web)', 64);

    const client: PairedClient = {
      id: clientId,
      name: clientName,
      tokenHash: sha256Hex(clientToken),
      pairedAt: now,
      lastSeen: now,
      queue: [],
      waiter: null,
    };
    matchedRoom.clients.set(clientId, client);
    matchedRoom.lastActivity = now;
    // Single-use code: consume it so a leaked/seen code cannot pair more
    // clients. The host generates a fresh one via host/new-code when needed.
    matchedRoom.pairCodeHash = null;
    matchedRoom.pairCodeExpiresAt = 0;
    pushHostEvent(matchedRoom, { type: 'pair-code-consumed', hostId: matchedRoom.hostId });
    notifyHostClients(matchedRoom);

    res.json({
      hostId: matchedRoom.hostId,
      computerName: matchedRoom.computerName,
      shares: matchedRoom.shares,
      clientId,
      clientToken,
      pairedAt: now,
    });
  });

  app.get('/api/web-hd/client/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const auth = authClient(req, res);
    if (!auth) return;
    res.json({
      hostId: auth.room.hostId,
      computerName: auth.room.computerName,
      shares: auth.room.shares,
      hostOnline: isHostOnline(auth.room),
    });
  });

  app.get('/api/web-hd/client/poll', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-transform');
    const auth = authClient(req, res);
    if (!auth) return;
    const { room, client } = auth;

    if (client.queue.length > 0) {
      const events = client.queue.splice(0);
      res.json({
        events,
        hostOnline: isHostOnline(room),
        computerName: room.computerName,
        shares: room.shares,
      });
      return;
    }

    if (client.waiter) {
      clearTimeout(client.waiter.timer);
      if (!client.waiter.res.headersSent) {
        client.waiter.res.json({ events: [] });
      }
      client.waiter = null;
    }

    const timer = setTimeout(() => {
      if (client.waiter?.res === res) {
        client.waiter = null;
        if (!res.headersSent) {
          res.json({
            events: [],
            hostOnline: isHostOnline(room),
            computerName: room.computerName,
            shares: room.shares,
          });
        }
      }
    }, POLL_TIMEOUT_MS);

    client.waiter = { res, timer };
    res.on('close', () => {
      if (!res.writableEnded && client.waiter?.res === res) {
        clearTimeout(timer);
        client.waiter = null;
      }
    });
  });

  app.post('/api/web-hd/client/rpc', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (rejectOversizedBody(req, res, MAX_RPC_BODY_BYTES)) return;
    const auth = authClient(req, res);
    if (!auth) return;
    const { room, client } = auth;

    if (!isHostOnline(room)) {
      res.status(503).json({ ok: false, error: 'O computador hospedeiro está offline.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const op = typeof body.op === 'string' ? body.op : '';
    const shareId = typeof body.shareId === 'string' ? body.shareId : '';
    if (!RPC_OPS.has(op)) {
      res.status(400).json({ ok: false, error: 'Operação não suportada.' });
      return;
    }
    const share = room.shares.find((s) => s.id === shareId);
    if (!share) {
      res.status(404).json({ ok: false, error: 'Pasta compartilhada não encontrada ou removida.' });
      return;
    }
    if (WRITE_OPS.has(op) && !share.writable) {
      res.status(403).json({ ok: false, error: 'Esta pasta foi compartilhada apenas para leitura.' });
      return;
    }
    const params =
      body.params && typeof body.params === 'object' ? (body.params as Record<string, unknown>) : {};
    let paramsBytes = 0;
    try {
      paramsBytes = Buffer.byteLength(JSON.stringify(params), 'utf8');
    } catch {
      paramsBytes = MAX_RPC_PARAMS_BYTES + 1;
    }
    if (paramsBytes > MAX_RPC_PARAMS_BYTES) {
      res.status(413).json({ ok: false, error: 'Parâmetros da operação grandes demais.' });
      return;
    }
    if (
      room.hostQueue.length >= MAX_HOST_QUEUE ||
      countPending(pendingRpcs, room.hostId) >= MAX_PENDING_RPCS_PER_HOST ||
      countPending(pendingRpcs, room.hostId, client.id) >= MAX_PENDING_RPCS_PER_CLIENT
    ) {
      res.status(429).json({
        ok: false,
        error: 'Muitas operações pendentes no computador hospedeiro. Aguarde e tente de novo.',
      });
      return;
    }

    const reqId = `rpc_${crypto.randomBytes(8).toString('hex')}`;
    const timer = setTimeout(() => {
      pendingRpcs.delete(reqId);
      if (!res.headersSent) {
        res.status(504).json({
          ok: false,
          error: 'Tempo esgotado aguardando resposta do computador hospedeiro.',
        });
      }
    }, RPC_TIMEOUT_MS);

    pendingRpcs.set(reqId, { hostId: room.hostId, clientId: client.id, res, timer });
    res.on('close', () => {
      if (!res.writableEnded && pendingRpcs.has(reqId)) {
        clearTimeout(timer);
        pendingRpcs.delete(reqId);
      }
    });

    pushHostEvent(room, {
      type: 'rpc',
      reqId,
      op,
      shareId: share.id,
      params,
    });
  });

  app.post('/api/web-hd/client/file-download', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-transform');
    if (rejectOversizedBody(req, res, MAX_CONTROL_BODY_BYTES)) return;
    const auth = authClient(req, res);
    if (!auth) return;
    const { room, client } = auth;

    if (!isHostOnline(room)) {
      res.status(503).json({ error: 'O computador hospedeiro está offline.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const shareId = typeof body.shareId === 'string' ? body.shareId : '';
    const relPath = typeof body.path === 'string' ? body.path : '';
    const kind = body.kind === 'thumb' ? 'thumb' : 'file';
    const size = Math.max(96, Math.min(512, Number(body.size) || 280));

    const share = room.shares.find((s) => s.id === shareId);
    if (!share) {
      res.status(404).json({ error: 'Pasta compartilhada não encontrada.' });
      return;
    }
    if (
      room.hostQueue.length >= MAX_HOST_QUEUE ||
      countPending(pendingDownloads, room.hostId) >= MAX_PENDING_TRANSFERS_PER_HOST ||
      countPending(pendingDownloads, room.hostId, client.id) >= MAX_PENDING_TRANSFERS_PER_CLIENT
    ) {
      res.status(429).json({
        error: 'Muitos downloads pendentes no computador hospedeiro. Aguarde e tente de novo.',
      });
      return;
    }

    const transferId = `dl_${crypto.randomBytes(8).toString('hex')}`;
    const timer = setTimeout(() => {
      pendingDownloads.delete(transferId);
      if (!res.headersSent) {
        res.status(504).json({ error: 'Tempo esgotado ao baixar arquivo do computador hospedeiro.' });
      }
    }, TRANSFER_TIMEOUT_MS);

    pendingDownloads.set(transferId, {
      transferId,
      hostId: room.hostId,
      clientId: client.id,
      clientRes: res,
      claimed: false,
      timer,
    });

    res.on('close', () => {
      if (!res.writableEnded && pendingDownloads.has(transferId)) {
        clearTimeout(timer);
        pendingDownloads.delete(transferId);
      }
    });

    pushHostEvent(room, {
      type: 'file-pull',
      transferId,
      shareId: share.id,
      path: relPath,
      kind,
      size,
    });
  });

  app.put('/api/web-hd/client/file-upload', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const auth = authClient(req, res);
    if (!auth) {
      req.resume();
      return;
    }
    const { room, client } = auth;

    if (!isHostOnline(room)) {
      req.resume();
      res.status(503).json({ error: 'O computador hospedeiro está offline.' });
      return;
    }

    const shareId = typeof req.query.shareId === 'string' ? req.query.shareId : '';
    const relPath = typeof req.query.path === 'string' ? req.query.path : '';
    const share = room.shares.find((s) => s.id === shareId);
    if (!share) {
      req.resume();
      res.status(404).json({ error: 'Pasta compartilhada não encontrada.' });
      return;
    }
    if (!share.writable) {
      req.resume();
      res.status(403).json({ error: 'Esta pasta foi compartilhada apenas para leitura.' });
      return;
    }
    if (
      room.hostQueue.length >= MAX_HOST_QUEUE ||
      countPending(pendingUploads, room.hostId) >= MAX_PENDING_TRANSFERS_PER_HOST ||
      countPending(pendingUploads, room.hostId, client.id) >= MAX_PENDING_TRANSFERS_PER_CLIENT
    ) {
      req.resume();
      res.status(429).json({
        error: 'Muitos envios pendentes no computador hospedeiro. Aguarde e tente de novo.',
      });
      return;
    }

    // Pause incoming upload stream until the Host starts pulling it
    req.pause();

    const transferId = `up_${crypto.randomBytes(8).toString('hex')}`;
    const timer = setTimeout(() => {
      pendingUploads.delete(transferId);
      req.resume();
      if (!res.headersSent) {
        res.status(504).json({ error: 'Tempo esgotado aguardando o hospedeiro receber o arquivo.' });
      }
    }, TRANSFER_TIMEOUT_MS);

    pendingUploads.set(transferId, {
      transferId,
      hostId: room.hostId,
      clientId: client.id,
      clientReq: req,
      clientRes: res,
      claimed: false,
      timer,
    });

    res.on('close', () => {
      if (!res.writableEnded && pendingUploads.has(transferId)) {
        clearTimeout(timer);
        pendingUploads.delete(transferId);
      }
    });

    pushHostEvent(room, {
      type: 'file-push',
      transferId,
      shareId: share.id,
      path: relPath,
      size: Number(req.headers['content-length'] || 0),
    });
  });

  // Periodic room & rate-limit GC
  const gc = setInterval(() => {
    const now = Date.now();
    for (const [hostId, room] of rooms.entries()) {
      const hostGone = !room.hostWaiter && now - room.lastHostSeen > HOST_EXPIRE_MS;
      const roomIdle = now - room.lastActivity > ROOM_IDLE_TTL_MS;
      if (hostGone || roomIdle) {
        destroyRoom(hostId, 'O computador hospedeiro ficou offline.');
      }
    }
    for (const [ip, rec] of pairFailures.entries()) {
      if (now >= rec.resetAt) pairFailures.delete(ip);
    }
    for (const [ip, rec] of registerAttempts.entries()) {
      if (now >= rec.resetAt) registerAttempts.delete(ip);
    }
  }, 30_000);
  gc.unref?.();
}
