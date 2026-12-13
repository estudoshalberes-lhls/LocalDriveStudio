import crypto from 'node:crypto';
import type http from 'node:http';
import type { Express as ExpressApp, Request } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

/**
 * Real-time WebSocket relay for browser-to-browser "HD na Rede (Web)".
 *
 * Security & architecture:
 * - Zero files are ever written to server disk; binary chunks (256 KB) are
 *   forwarded frame-by-frame in memory only between an authenticated Host
 *   browser (holding FileSystemDirectoryHandle) and paired Client browsers.
 * - Pairing codes are 8-char high-entropy codes (XXXX-XXXX, 40-bit space,
 *   10 min TTL) checked with timing-safe SHA-256 comparison and per-IP
 *   brute-force rate limiting.
 * - Host secrets and client session tokens are stored only as SHA-256 hashes.
 * - Server enforces share existence and writable permissions on every write
 *   RPC before forwarding to the Host (defense-in-depth).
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
  ws: WebSocket | null;
}

interface HostRoom {
  hostId: string;
  hostSecretHash: string;
  computerName: string;
  shares: WebHdShareInfo[];
  pairCodeHash: string;
  pairCodeExpiresAt: number;
  hostWs: WebSocket | null;
  hostDisconnectedAt: number | null;
  clients: Map<string, PairedClient>;
  createdAt: number;
  lastActivity: number;
}

interface SocketMeta {
  role: 'unassigned' | 'host' | 'client';
  hostId?: string;
  clientId?: string;
  ip: string;
  alive: boolean;
}

const WS_PATH = '/ws/web-hd';
const PAIR_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 chars (5 bits/char -> 40 bits)
const PAIR_TTL_MS = 10 * 60 * 1000;
const HOST_GRACE_MS = 90 * 1000;
const ROOM_IDLE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ROOMS = 200;
const MAX_CLIENTS_PER_HOST = 16;
const MAX_SHARES_PER_HOST = 24;
const MAX_WS_PAYLOAD = 4 * 1024 * 1024; // 4 MB max single frame
const PAIR_FAIL_WINDOW_MS = 15 * 60 * 1000;
const PAIR_FAIL_LIMIT = 15;

const WRITE_OPS = new Set(['write-init', 'mkdir', 'rename', 'delete']);
const ALL_OPS = new Set([
  'list',
  'search',
  'read-file',
  'thumb',
  'write-init',
  'mkdir',
  'rename',
  'delete',
]);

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
    const id = typeof rec.id === 'string' ? rec.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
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

function sendJson(ws: WebSocket | null | undefined, payload: unknown): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * Binary frame envelope:
 * [4 bytes big-endian uint32 headerLen][UTF-8 JSON header][raw payload bytes]
 */
function parseBinaryEnvelope(buf: Buffer): { header: Record<string, unknown>; payload: Buffer } | null {
  if (buf.length < 6) return null;
  const headerLen = buf.readUInt32BE(0);
  if (headerLen <= 0 || headerLen > 8192 || 4 + headerLen > buf.length) return null;
  try {
    const header = JSON.parse(buf.subarray(4, 4 + headerLen).toString('utf8'));
    if (!header || typeof header !== 'object') return null;
    const payload = buf.subarray(4 + headerLen);
    return { header: header as Record<string, unknown>, payload };
  } catch {
    return null;
  }
}

function buildBinaryEnvelope(header: Record<string, unknown>, payload: Buffer): Buffer {
  const headerBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(headerBuf.length, 0);
  return Buffer.concat([lenBuf, headerBuf, payload]);
}

function extractClientIp(req: http.IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim().slice(0, 64);
  }
  return (req.socket.remoteAddress || 'unknown').slice(0, 64);
}

export function registerWebHdRelay(app: ExpressApp, server: http.Server): void {
  const rooms = new Map<string, HostRoom>();
  const sockets = new WeakMap<WebSocket, SocketMeta>();
  const pairFailures = new Map<string, { count: number; resetAt: number }>();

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

  const publicClients = (room: HostRoom) =>
    [...room.clients.values()].map((c) => ({
      id: c.id,
      name: c.name,
      pairedAt: c.pairedAt,
      lastSeen: c.lastSeen,
      online: Boolean(c.ws && c.ws.readyState === WebSocket.OPEN),
    }));

  const notifyHostClients = (room: HostRoom) => {
    sendJson(room.hostWs, {
      type: 'host:clients',
      clients: publicClients(room),
    });
  };

  const broadcastToClients = (room: HostRoom, payload: unknown) => {
    for (const c of room.clients.values()) {
      sendJson(c.ws, payload);
    }
  };

  const destroyRoom = (hostId: string, reason = 'O computador hospedeiro encerrou o compartilhamento.') => {
    const room = rooms.get(hostId);
    if (!room) return;
    rooms.delete(hostId);
    for (const c of room.clients.values()) {
      sendJson(c.ws, { type: 'session:host-offline', hostId, reason });
      try {
        c.ws?.close(4001, 'Host stopped');
      } catch {
        // ignore
      }
    }
    room.clients.clear();
  };

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD,
  });

  // Expose lightweight availability endpoint
  app.get('/api/web-hd/info', (_req: Request, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      available: true,
      wsPath: WS_PATH,
    });
  });

  // Upgrade handler strictly scoped to /ws/web-hd
  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== WS_PATH) return;
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws, req) => {
    const meta: SocketMeta = {
      role: 'unassigned',
      ip: extractClientIp(req),
      alive: true,
    };
    sockets.set(ws, meta);

    ws.on('pong', () => {
      meta.alive = true;
    });

    ws.on('message', (data, isBinary) => {
      meta.alive = true;

      // Binary frames carry chunked file streams between Host and Client
      if (isBinary) {
        const rawBuf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data as ArrayBuffer);
        const parsed = parseBinaryEnvelope(rawBuf);
        if (!parsed) return;
        const { header, payload } = parsed;

        if (meta.role === 'host' && meta.hostId) {
          const room = rooms.get(meta.hostId);
          if (!room || room.hostWs !== ws) return;
          const toClientId = typeof header.toClientId === 'string' ? header.toClientId : '';
          const target = room.clients.get(toClientId);
          if (!target?.ws || target.ws.readyState !== WebSocket.OPEN) return;
          room.lastActivity = Date.now();
          target.lastSeen = Date.now();
          const outHeader = {
            kind: 'download-chunk',
            streamId: typeof header.streamId === 'string' ? header.streamId : '',
            seq: Number(header.seq || 0),
            total: typeof header.total === 'number' ? header.total : undefined,
            mime: typeof header.mime === 'string' ? header.mime : undefined,
            eof: Boolean(header.eof),
          };
          target.ws.send(buildBinaryEnvelope(outHeader, payload));
          return;
        }

        if (meta.role === 'client' && meta.hostId && meta.clientId) {
          const room = rooms.get(meta.hostId);
          if (!room || !room.hostWs || room.hostWs.readyState !== WebSocket.OPEN) return;
          const client = room.clients.get(meta.clientId);
          if (!client || client.ws !== ws) return;
          const shareId = typeof header.shareId === 'string' ? header.shareId : '';
          const share = room.shares.find((s) => s.id === shareId);
          if (!share || !share.writable) return;
          room.lastActivity = Date.now();
          client.lastSeen = Date.now();
          const outHeader = {
            kind: 'upload-chunk',
            streamId: typeof header.streamId === 'string' ? header.streamId : '',
            fromClientId: client.id,
            shareId: share.id,
            seq: Number(header.seq || 0),
            eof: Boolean(header.eof),
          };
          room.hostWs.send(buildBinaryEnvelope(outHeader, payload));
          return;
        }
        return;
      }

      // Text frames carry JSON signaling & RPC messages
      let msg: Record<string, unknown>;
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object') return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';
      if (type === 'ping') {
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      // --- HOST LIFECYCLE ---
      if (type === 'host:register') {
        if (rooms.size >= MAX_ROOMS) {
          sendJson(ws, {
            type: 'error',
            error: 'Limite de sessões simultâneas atingido no servidor. Tente novamente em instantes.',
          });
          return;
        }
        const hostId = crypto.randomUUID();
        const hostSecret = crypto.randomBytes(32).toString('hex');
        const { clean, formatted } = generatePairCode();
        const now = Date.now();
        const room: HostRoom = {
          hostId,
          hostSecretHash: sha256Hex(hostSecret),
          computerName: sanitizeLabel(msg.computerName, 'Computador Web', 64),
          shares: sanitizeShares(msg.shares),
          pairCodeHash: sha256Hex(clean),
          pairCodeExpiresAt: now + PAIR_TTL_MS,
          hostWs: ws,
          hostDisconnectedAt: null,
          clients: new Map(),
          createdAt: now,
          lastActivity: now,
        };
        rooms.set(hostId, room);
        meta.role = 'host';
        meta.hostId = hostId;

        sendJson(ws, {
          type: 'host:registered',
          hostId,
          hostSecret,
          pairCode: formatted,
          pairCodeExpiresAt: room.pairCodeExpiresAt,
          computerName: room.computerName,
          shares: room.shares,
          clients: [],
        });
        return;
      }

      if (type === 'host:resume') {
        const hostId = typeof msg.hostId === 'string' ? msg.hostId : '';
        const hostSecret = typeof msg.hostSecret === 'string' ? msg.hostSecret : '';
        const room = rooms.get(hostId);
        if (!room || !hostSecret || !timingSafeHexEqual(room.hostSecretHash, sha256Hex(hostSecret))) {
          sendJson(ws, { type: 'host:resume-failed', error: 'Sessão de compartilhamento expirada.' });
          return;
        }
        if (room.hostWs && room.hostWs !== ws) {
          try {
            room.hostWs.close(4000, 'Replaced by new host connection');
          } catch {
            // ignore
          }
        }
        room.hostWs = ws;
        room.hostDisconnectedAt = null;
        room.lastActivity = Date.now();
        if (typeof msg.computerName === 'string') {
          room.computerName = sanitizeLabel(msg.computerName, room.computerName, 64);
        }
        if (Array.isArray(msg.shares)) {
          room.shares = sanitizeShares(msg.shares);
        }
        meta.role = 'host';
        meta.hostId = hostId;

        const { clean, formatted } = generatePairCode();
        room.pairCodeHash = sha256Hex(clean);
        room.pairCodeExpiresAt = Date.now() + PAIR_TTL_MS;

        sendJson(ws, {
          type: 'host:resumed',
          hostId: room.hostId,
          pairCode: formatted,
          pairCodeExpiresAt: room.pairCodeExpiresAt,
          computerName: room.computerName,
          shares: room.shares,
          clients: publicClients(room),
        });
        broadcastToClients(room, {
          type: 'session:host-online',
          hostId: room.hostId,
          computerName: room.computerName,
          shares: room.shares,
        });
        return;
      }

      if (type === 'host:update-shares' && meta.role === 'host' && meta.hostId) {
        const room = rooms.get(meta.hostId);
        if (!room || room.hostWs !== ws) return;
        room.shares = sanitizeShares(msg.shares);
        if (typeof msg.computerName === 'string') {
          room.computerName = sanitizeLabel(msg.computerName, room.computerName, 64);
        }
        room.lastActivity = Date.now();
        broadcastToClients(room, {
          type: 'session:shares-updated',
          hostId: room.hostId,
          computerName: room.computerName,
          shares: room.shares,
        });
        return;
      }

      if (type === 'host:new-code' && meta.role === 'host' && meta.hostId) {
        const room = rooms.get(meta.hostId);
        if (!room || room.hostWs !== ws) return;
        const { clean, formatted } = generatePairCode();
        room.pairCodeHash = sha256Hex(clean);
        room.pairCodeExpiresAt = Date.now() + PAIR_TTL_MS;
        room.lastActivity = Date.now();
        sendJson(ws, {
          type: 'host:code-updated',
          pairCode: formatted,
          pairCodeExpiresAt: room.pairCodeExpiresAt,
        });
        return;
      }

      if (type === 'host:revoke-client' && meta.role === 'host' && meta.hostId) {
        const room = rooms.get(meta.hostId);
        if (!room || room.hostWs !== ws) return;
        const clientId = typeof msg.clientId === 'string' ? msg.clientId : '';
        const target = room.clients.get(clientId);
        if (target) {
          room.clients.delete(clientId);
          sendJson(target.ws, {
            type: 'session:revoked',
            hostId: room.hostId,
            reason: 'Acesso revogado pelo computador hospedeiro.',
          });
          try {
            target.ws?.close(4003, 'Revoked');
          } catch {
            // ignore
          }
          notifyHostClients(room);
        }
        return;
      }

      if (type === 'host:stop' && meta.role === 'host' && meta.hostId) {
        destroyRoom(meta.hostId);
        meta.role = 'unassigned';
        meta.hostId = undefined;
        return;
      }

      // --- CLIENT LIFECYCLE ---
      if (type === 'client:pair') {
        if (isPairRateLimited(meta.ip)) {
          sendJson(ws, {
            type: 'client:pair-error',
            error: 'Muitas tentativas de pareamento inválidas. Aguarde alguns minutos.',
          });
          return;
        }
        const clean = normalizePairCode(msg.pairCode);
        if (clean.length !== 8) {
          recordPairFailure(meta.ip);
          sendJson(ws, {
            type: 'client:pair-error',
            error: 'Código inválido. Digite os 8 caracteres exibidos no outro computador (ex.: AB34-CD56).',
          });
          return;
        }

        const candidateHash = sha256Hex(clean);
        const now = Date.now();
        let matchedRoom: HostRoom | null = null;
        for (const room of rooms.values()) {
          if (!room.hostWs || room.hostWs.readyState !== WebSocket.OPEN) continue;
          if (now > room.pairCodeExpiresAt) continue;
          if (timingSafeHexEqual(room.pairCodeHash, candidateHash)) {
            matchedRoom = room;
            break;
          }
        }

        if (!matchedRoom) {
          recordPairFailure(meta.ip);
          sendJson(ws, {
            type: 'client:pair-error',
            error: 'Código não encontrado ou expirado. Gere um novo código no computador que está compartilhando o HD.',
          });
          return;
        }

        if (matchedRoom.clients.size >= MAX_CLIENTS_PER_HOST) {
          sendJson(ws, {
            type: 'client:pair-error',
            error: 'O computador hospedeiro atingiu o limite de conexões simultâneas.',
          });
          return;
        }

        const clientId = crypto.randomUUID();
        const clientToken = crypto.randomBytes(32).toString('hex');
        const clientName = sanitizeLabel(msg.clientName, 'Outro PC (Web)', 64);

        const client: PairedClient = {
          id: clientId,
          name: clientName,
          tokenHash: sha256Hex(clientToken),
          pairedAt: now,
          lastSeen: now,
          ws,
        };
        matchedRoom.clients.set(clientId, client);
        matchedRoom.lastActivity = now;

        meta.role = 'client';
        meta.hostId = matchedRoom.hostId;
        meta.clientId = clientId;

        sendJson(ws, {
          type: 'client:paired',
          hostId: matchedRoom.hostId,
          computerName: matchedRoom.computerName,
          shares: matchedRoom.shares,
          clientId,
          clientToken,
          pairedAt: now,
        });
        notifyHostClients(matchedRoom);
        return;
      }

      if (type === 'client:reconnect') {
        const hostId = typeof msg.hostId === 'string' ? msg.hostId : '';
        const clientId = typeof msg.clientId === 'string' ? msg.clientId : '';
        const clientToken = typeof msg.clientToken === 'string' ? msg.clientToken : '';
        const room = rooms.get(hostId);
        if (!room) {
          sendJson(ws, {
            type: 'client:reconnect-error',
            hostId,
            error: 'O outro computador não está compartilhando no momento.',
          });
          return;
        }
        const client = room.clients.get(clientId);
        if (!client || !clientToken || !timingSafeHexEqual(client.tokenHash, sha256Hex(clientToken))) {
          sendJson(ws, {
            type: 'client:reconnect-error',
            hostId,
            error: 'Sessão expirada ou revogada. Pareie novamente com o código.',
          });
          return;
        }
        if (client.ws && client.ws !== ws) {
          try {
            client.ws.close(4000, 'Replaced by new client connection');
          } catch {
            // ignore
          }
        }
        client.ws = ws;
        client.lastSeen = Date.now();
        room.lastActivity = Date.now();
        meta.role = 'client';
        meta.hostId = hostId;
        meta.clientId = clientId;

        sendJson(ws, {
          type: 'client:reconnected',
          hostId: room.hostId,
          computerName: room.computerName,
          shares: room.shares,
          hostOnline: Boolean(room.hostWs && room.hostWs.readyState === WebSocket.OPEN),
        });
        notifyHostClients(room);
        return;
      }

      // --- RPC ROUTING ---
      if (type === 'rpc:request' && meta.role === 'client' && meta.hostId && meta.clientId) {
        const room = rooms.get(meta.hostId);
        const reqId = typeof msg.reqId === 'string' ? msg.reqId : '';
        const op = typeof msg.op === 'string' ? msg.op : '';
        const shareId = typeof msg.shareId === 'string' ? msg.shareId : '';

        if (!room || !room.hostWs || room.hostWs.readyState !== WebSocket.OPEN) {
          sendJson(ws, {
            type: 'rpc:response',
            reqId,
            ok: false,
            error: 'O computador hospedeiro está offline.',
          });
          return;
        }
        const client = room.clients.get(meta.clientId);
        if (!client || client.ws !== ws) {
          sendJson(ws, { type: 'rpc:response', reqId, ok: false, error: 'Cliente não autorizado.' });
          return;
        }
        if (!ALL_OPS.has(op)) {
          sendJson(ws, { type: 'rpc:response', reqId, ok: false, error: 'Operação não suportada.' });
          return;
        }
        const share = room.shares.find((s) => s.id === shareId);
        if (!share) {
          sendJson(ws, {
            type: 'rpc:response',
            reqId,
            ok: false,
            error: 'Pasta compartilhada não encontrada ou removida.',
          });
          return;
        }
        if (WRITE_OPS.has(op) && !share.writable) {
          sendJson(ws, {
            type: 'rpc:response',
            reqId,
            ok: false,
            error: 'Esta pasta foi compartilhada apenas para leitura.',
          });
          return;
        }

        room.lastActivity = Date.now();
        client.lastSeen = Date.now();

        sendJson(room.hostWs, {
          type: 'rpc:request',
          reqId,
          fromClientId: client.id,
          op,
          shareId: share.id,
          params: msg.params && typeof msg.params === 'object' ? msg.params : {},
        });
        return;
      }

      if (type === 'rpc:response' && meta.role === 'host' && meta.hostId) {
        const room = rooms.get(meta.hostId);
        if (!room || room.hostWs !== ws) return;
        const toClientId = typeof msg.toClientId === 'string' ? msg.toClientId : '';
        const target = room.clients.get(toClientId);
        if (!target) return;
        room.lastActivity = Date.now();
        sendJson(target.ws, {
          type: 'rpc:response',
          reqId: typeof msg.reqId === 'string' ? msg.reqId : '',
          ok: Boolean(msg.ok),
          data: msg.data,
          error: typeof msg.error === 'string' ? msg.error : undefined,
        });
        return;
      }

      if (type === 'stream:error' && meta.role === 'host' && meta.hostId) {
        const room = rooms.get(meta.hostId);
        if (!room || room.hostWs !== ws) return;
        const toClientId = typeof msg.toClientId === 'string' ? msg.toClientId : '';
        const target = room.clients.get(toClientId);
        if (!target) return;
        sendJson(target.ws, {
          type: 'stream:error',
          streamId: typeof msg.streamId === 'string' ? msg.streamId : '',
          error: typeof msg.error === 'string' ? msg.error : 'Falha ao transferir arquivo.',
        });
        return;
      }
    });

    ws.on('close', () => {
      if (meta.role === 'host' && meta.hostId) {
        const room = rooms.get(meta.hostId);
        if (room && room.hostWs === ws) {
          room.hostWs = null;
          room.hostDisconnectedAt = Date.now();
          broadcastToClients(room, {
            type: 'session:host-reconnecting',
            hostId: room.hostId,
          });
        }
      } else if (meta.role === 'client' && meta.hostId && meta.clientId) {
        const room = rooms.get(meta.hostId);
        const client = room?.clients.get(meta.clientId);
        if (room && client && client.ws === ws) {
          client.ws = null;
          notifyHostClients(room);
        }
      }
    });
  });

  // Heartbeat & room GC
  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) {
      const meta = sockets.get(ws);
      if (!meta) continue;
      if (!meta.alive) {
        ws.terminate();
        continue;
      }
      meta.alive = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
    for (const [hostId, room] of rooms.entries()) {
      const hostGoneTooLong =
        !room.hostWs &&
        room.hostDisconnectedAt !== null &&
        now - room.hostDisconnectedAt > HOST_GRACE_MS;
      const roomIdleTooLong = now - room.lastActivity > ROOM_IDLE_TTL_MS;
      if (hostGoneTooLong || roomIdleTooLong) {
        destroyRoom(hostId, 'O computador hospedeiro ficou offline.');
      }
    }
    for (const [ip, rec] of pairFailures.entries()) {
      if (now >= rec.resetAt) pairFailures.delete(ip);
    }
  }, 25_000);
  heartbeat.unref?.();
}
