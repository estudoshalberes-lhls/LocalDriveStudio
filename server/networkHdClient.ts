import crypto from 'node:crypto';
import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express, {
  type Express as ExpressApp,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  isLoopbackAddress,
  listLanAddresses,
  normalizeRemoteAddress,
} from './lanUtils.ts';
import { LAN_DISCOVERY_MAGIC, LAN_DISCOVERY_PORT } from './remoteAccess.ts';

/**
 * Client-side LAN HD bridge ("HD na Rede").
 *
 * Lets a computer running LocalDrive Studio locally connect to another
 * computer's shared folders over the local network (Wi-Fi / Ethernet):
 * - Device tokens live exclusively on this computer's local server (mode 0600),
 *   never in browser localStorage.
 * - Strict local-caller guard blocks proxy requests on cloud-hosted previews.
 * - Strict RFC 1918 IPv4 allowlist blocks public IPs & link-local metadata
 *   addresses (169.254.0.0/16) and pins the resolved IP before connecting.
 * - Streaming HTTP proxy forwards Range headers & pipes uploads/downloads
 *   directly without buffering large files in memory.
 */

interface StoredNetworkPeer {
  id: string;
  name: string;
  computer: string;
  host: string;
  port: number;
  token: string;
  pairedAt: number;
  lastSeen: number;
}

export interface PublicNetworkPeer {
  id: string;
  name: string;
  computer: string;
  host: string;
  port: number;
  pairedAt: number;
  lastSeen: number;
}

export interface DiscoveredLanHost {
  address: string;
  port: number;
  computer: string;
  sharesCount: number;
}

const PEER_ID_RE = /^[a-f0-9]{12,32}$/;
const PAIR_CODE_RE = /^[a-f0-9]{32}$/;

function isRfc1918Ipv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (!nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return false;
  // Strictly RFC 1918 private LAN ranges (explicitly excludes 169.254.x.x metadata, 0.0.0.0, public IPs)
  return (
    nums[0] === 10 ||
    (nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31) ||
    (nums[0] === 192 && nums[1] === 168)
  );
}

function isAllowedTargetIp(ip: string): boolean {
  const norm = normalizeRemoteAddress(ip);
  if (isRfc1918Ipv4(norm)) return true;
  if (process.env.LOCALDRIVE_DESKTOP === '1' && norm === '127.0.0.1') {
    return true;
  }
  return false;
}

async function resolveAndValidateLanTarget(
  rawHost: string,
  rawPort: number
): Promise<{ ip: string; port: number } | null> {
  const host = String(rawHost || '').trim().replace(/^\[|\]$/g, '');
  const port = Math.floor(Number(rawPort));
  if (!host || !Number.isInteger(port) || port < 1024 || port > 65535) {
    return null;
  }
  if (/[\s/?#@\\]/.test(host) || host.length > 128) return null;

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return isAllowedTargetIp(host) ? { ip: host, port } : null;
  }

  // Only allow simple local hostnames (e.g. "pc-escritorio" or "notebook.local")
  if (!/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$/.test(host)) return null;
  try {
    const resolved = await dns.lookup(host, { family: 4 });
    if (!resolved?.address || !isAllowedTargetIp(resolved.address)) return null;
    return { ip: resolved.address, port };
  } catch {
    return null;
  }
}

function parsePairInput(input: {
  pairingUrl?: unknown;
  host?: unknown;
  port?: unknown;
  code?: unknown;
}): { host: string; port: number; code: string } | null {
  const rawUrl = typeof input.pairingUrl === 'string' ? input.pairingUrl.trim() : '';
  if (rawUrl) {
    // Support full pairing URL: http://192.168.1.50:47821/remoto/parear/<32hex>
    // or compact format: 192.168.1.50:47821#<32hex>
    const compactMatch = /^([a-zA-Z0-9.-]+):(\d{4,5})[#\s]+([a-fA-F0-9]{32})$/.exec(rawUrl);
    if (compactMatch) {
      return {
        host: compactMatch[1],
        port: Number(compactMatch[2]),
        code: compactMatch[3].toLowerCase(),
      };
    }
    try {
      const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`;
      const u = new URL(normalized);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      const m = /\/remoto\/parear\/([a-fA-F0-9]{32})/.exec(u.pathname);
      const code = (m?.[1] || u.hash.replace(/^#/, '') || '').toLowerCase();
      const port = Number(u.port || 47821);
      if (u.hostname && PAIR_CODE_RE.test(code)) {
        return { host: u.hostname, port, code };
      }
    } catch {
      return null;
    }
  }

  const host = typeof input.host === 'string' ? input.host.trim() : '';
  const port = Number(input.port || 47821);
  const code = typeof input.code === 'string' ? input.code.trim().toLowerCase() : '';
  if (!host || !PAIR_CODE_RE.test(code)) return null;
  return { host, port, code };
}

function isDirectLocalClientRequest(req: Request): boolean {
  // Reject requests arriving through a reverse proxy (e.g. Cloud Run / public internet)
  if (
    req.headers['x-forwarded-for'] ||
    req.headers['x-real-ip'] ||
    req.headers['forwarded']
  ) {
    return false;
  }
  return isLoopbackAddress(req.socket.remoteAddress);
}

function peerStorePath(): string {
  const baseDir =
    process.env.LOCALDRIVE_USER_DATA ||
    path.join(os.homedir(), '.localdrive-studio');
  return path.join(baseDir, 'network-peers.json');
}

function sanitizePublicPeer(p: StoredNetworkPeer): PublicNetworkPeer {
  return {
    id: p.id,
    name: p.name,
    computer: p.computer,
    host: p.host,
    port: p.port,
    pairedAt: p.pairedAt,
    lastSeen: p.lastSeen,
  };
}

function subnetBroadcasts(): string[] {
  const targets = new Set<string>(['255.255.255.255']);
  const ifaces = os.networkInterfaces();
  for (const infos of Object.values(ifaces)) {
    for (const info of infos ?? []) {
      if (info.internal || info.family !== 'IPv4') continue;
      if (!isRfc1918Ipv4(info.address)) continue;
      const addrParts = info.address.split('.').map(Number);
      const maskParts = (info.netmask || '255.255.255.0').split('.').map(Number);
      if (addrParts.length === 4 && maskParts.length === 4) {
        const bcast = addrParts
          .map((octet, idx) => (octet | (~maskParts[idx] & 255)) & 255)
          .join('.');
        targets.add(bcast);
      }
    }
  }
  return Array.from(targets);
}

function discoverLanHosts(selfPort: number, timeoutMs = 900): Promise<DiscoveredLanHost[]> {
  return new Promise((resolve) => {
    const selfIps = new Set(
      listLanAddresses(os.networkInterfaces()).map((a) => a.address)
    );
    const found = new Map<string, DiscoveredLanHost>();
    let closed = false;
    let sock: dgram.Socket;
    try {
      sock = dgram.createSocket('udp4');
    } catch {
      resolve([]);
      return;
    }

    const finish = () => {
      if (closed) return;
      closed = true;
      try {
        sock.close();
      } catch {
        // ignore
      }
      resolve(
        Array.from(found.values()).sort((a, b) =>
          a.computer.localeCompare(b.computer, 'pt-BR')
        )
      );
    };

    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();

    sock.on('error', () => {
      clearTimeout(timer);
      finish();
    });

    sock.on('message', (msg, rinfo) => {
      const addr = normalizeRemoteAddress(rinfo.address);
      if (!isRfc1918Ipv4(addr)) return;
      try {
        const parsed = JSON.parse(msg.toString('utf8')) as {
          app?: string;
          computer?: string;
          port?: number;
          sharesCount?: number;
        };
        if (parsed?.app !== 'localdrive-studio') return;
        const port = Number(parsed.port);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
        if (selfIps.has(addr) && port === selfPort) return;
        const key = `${addr}:${port}`;
        found.set(key, {
          address: addr,
          port,
          computer:
            typeof parsed.computer === 'string' && parsed.computer.trim()
              ? parsed.computer.trim().slice(0, 64)
              : addr,
          sharesCount: Math.max(0, Number(parsed.sharesCount) || 0),
        });
      } catch {
        // ignore malformed packets
      }
    });

    sock.bind(0, '0.0.0.0', () => {
      try {
        sock.setBroadcast(true);
        const probe = Buffer.from(LAN_DISCOVERY_MAGIC, 'utf8');
        for (const target of subnetBroadcasts()) {
          sock.send(probe, LAN_DISCOVERY_PORT, target, () => {});
        }
      } catch {
        clearTimeout(timer);
        finish();
      }
    });
  });
}

function requestJsonFromLan(opts: {
  ip: string;
  port: number;
  method: 'GET' | 'POST';
  reqPath: string;
  token?: string;
  body?: unknown;
  writeHeader?: boolean;
  timeoutMs?: number;
}): Promise<{ status: number; data: unknown }> {
  return new Promise((resolve, reject) => {
    const payload =
      opts.body !== undefined ? Buffer.from(JSON.stringify(opts.body), 'utf8') : null;
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    if (opts.writeHeader) headers['X-LocalDrive-Remote'] = '1';
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(payload.length);
    }

    const req = http.request(
      {
        hostname: opts.ip,
        port: opts.port,
        path: opts.reqPath,
        method: opts.method,
        headers,
        timeout: opts.timeoutMs ?? 10000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        const MAX_JSON = 12 * 1024 * 1024;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total <= MAX_JSON) chunks.push(chunk);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data: unknown = null;
          try {
            data = text ? JSON.parse(text) : {};
          } catch {
            data = { error: text.slice(0, 300) || `HTTP ${res.statusCode}` };
          }
          resolve({ status: res.statusCode ?? 502, data });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Tempo esgotado ao comunicar com o computador na rede.'));
    });
    req.on('error', (err) => reject(err));
    if (payload) req.write(payload);
    req.end();
  });
}

export function registerNetworkHdClient(
  app: ExpressApp,
  options: { selfPort?: () => number } = {}
): void {
  const storeFile = peerStorePath();
  let peers: StoredNetworkPeer[] = [];

  const loadPeers = () => {
    try {
      const raw = JSON.parse(fsSync.readFileSync(storeFile, 'utf8'));
      if (Array.isArray(raw?.peers)) {
        peers = raw.peers.filter(
          (p: StoredNetworkPeer) =>
            p &&
            typeof p.id === 'string' &&
            typeof p.host === 'string' &&
            typeof p.token === 'string' &&
            Number.isInteger(p.port)
        );
      }
    } catch {
      peers = [];
    }
  };

  const savePeers = () => {
    try {
      fsSync.mkdirSync(path.dirname(storeFile), { recursive: true, mode: 0o700 });
      fsSync.writeFileSync(storeFile, JSON.stringify({ peers }, null, 2), {
        mode: 0o600,
      });
    } catch {
      // ignore persistence errors on read-only environments
    }
  };

  loadPeers();

  const jsonBody = express.json({ limit: '16kb' });

  const localOnly = (req: Request, res: Response, next: NextFunction) => {
    if (!isDirectLocalClientRequest(req)) {
      res.status(403).json({
        error:
          'Conectar HDs na rede local está disponível apenas rodando o app localmente ou no aplicativo desktop instalado.',
      });
      return;
    }
    next();
  };

  const writeClientGuard = (req: Request, res: Response, next: NextFunction) => {
    if (req.get('X-LocalDrive-Client') !== '1') {
      res.status(400).json({ error: 'Cabeçalho de confirmação ausente.' });
      return;
    }
    next();
  };

  const resolvePeerTarget = async (
    req: Request,
    res: Response
  ): Promise<{ peer: StoredNetworkPeer; ip: string; port: number } | null> => {
    const peerId = String(req.params.peerId || '');
    if (!PEER_ID_RE.test(peerId)) {
      res.status(400).json({ error: 'Computador inválido.' });
      return null;
    }
    const peer = peers.find((p) => p.id === peerId);
    if (!peer) {
      res.status(404).json({ error: 'Computador não encontrado.' });
      return null;
    }
    const target = await resolveAndValidateLanTarget(peer.host, peer.port);
    if (!target) {
      res.status(403).json({
        error: 'Endereço fora da rede local permitida.',
      });
      return null;
    }
    return { peer, ip: target.ip, port: target.port };
  };

  // Status endpoint (safe to call anywhere; reports available=false on hosted cloud preview)
  app.get('/api/network-hd/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isDirectLocalClientRequest(req)) {
      res.json({
        available: false,
        computer: '',
        peers: [],
      });
      return;
    }
    res.json({
      available: true,
      computer: os.hostname(),
      peers: peers.map(sanitizePublicPeer),
    });
  });

  // UDP LAN Discovery
  app.get('/api/network-hd/discover', localOnly, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const hosts = await discoverLanHosts(options.selfPort?.() ?? 0, 950);
    res.json({ hosts });
  });

  // Pair with another PC on the local network
  app.post('/api/network-hd/pair', localOnly, writeClientGuard, jsonBody, async (req, res) => {
    const body = (req.body ?? {}) as {
      pairingUrl?: unknown;
      host?: unknown;
      port?: unknown;
      code?: unknown;
      customName?: unknown;
    };
    const parsed = parsePairInput(body);
    if (!parsed) {
      res.status(400).json({
        error:
          'Informe um link de pareamento válido ou o endereço IP, porta e código de 32 caracteres do outro PC.',
      });
      return;
    }
    const target = await resolveAndValidateLanTarget(parsed.host, parsed.port);
    if (!target) {
      res.status(403).json({
        error:
          'Só é permitido conectar computadores na mesma rede local (ex.: 192.168.x.x ou 10.x.x.x).',
      });
      return;
    }

    try {
      const reply = await requestJsonFromLan({
        ip: target.ip,
        port: target.port,
        method: 'POST',
        reqPath: '/api/remote/pair',
        body: {
          code: parsed.code,
          deviceName: os.hostname() || 'PC LocalDrive Studio',
        },
        timeoutMs: 8000,
      });

      const data = reply.data as {
        error?: string;
        token?: string;
        computer?: string;
        shares?: Array<{ id: string; name: string; writable: boolean }>;
      };
      if (reply.status < 200 || reply.status >= 300 || !data?.token) {
        res.status(reply.status >= 400 ? reply.status : 502).json({
          error:
            data?.error ||
            'Não foi possível parear com o computador informado.',
        });
        return;
      }

      const customName =
        typeof body.customName === 'string'
          ? body.customName.trim().replace(/[\u0000-\u001f]/g, '').slice(0, 60)
          : '';
      const computerName =
        typeof data.computer === 'string' && data.computer.trim()
          ? data.computer.trim().slice(0, 64)
          : target.ip;
      const now = Date.now();
      const existingIdx = peers.findIndex(
        (p) => p.host === target.ip && p.port === target.port
      );
      const record: StoredNetworkPeer = {
        id:
          existingIdx >= 0
            ? peers[existingIdx].id
            : crypto.randomBytes(8).toString('hex'),
        name: customName || computerName,
        computer: computerName,
        host: target.ip,
        port: target.port,
        token: data.token,
        pairedAt: now,
        lastSeen: now,
      };
      if (existingIdx >= 0) peers[existingIdx] = record;
      else peers.unshift(record);
      peers = peers.slice(0, 20);
      savePeers();

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        peer: sanitizePublicPeer(record),
        shares: Array.isArray(data.shares) ? data.shares : [],
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Não foi possível alcançar ${target.ip}:${target.port} (${err.message}). Verifique se o compartilhamento está ligado e se ambos estão na mesma rede.`
            : 'Falha ao conectar com o computador na rede.',
      });
    }
  });

  // Remove a saved peer
  app.delete('/api/network-hd/peers/:peerId', localOnly, writeClientGuard, (req, res) => {
    const peerId = String(req.params.peerId || '');
    peers = peers.filter((p) => p.id !== peerId);
    savePeers();
    res.json({ ok: true });
  });

  // Live session check & shares list
  app.get('/api/network-hd/peers/:peerId/session', localOnly, async (req, res) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;
    try {
      const reply = await requestJsonFromLan({
        ip: resolved.ip,
        port: resolved.port,
        method: 'GET',
        reqPath: '/api/remote/session',
        token: resolved.peer.token,
        timeoutMs: 6000,
      });
      if (reply.status >= 200 && reply.status < 300) {
        resolved.peer.lastSeen = Date.now();
        const comp = (reply.data as { computer?: string })?.computer;
        if (typeof comp === 'string' && comp.trim()) {
          resolved.peer.computer = comp.trim().slice(0, 64);
        }
        savePeers();
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(reply.status).json(reply.data);
    } catch {
      res.status(503).json({
        error: `O computador "${resolved.peer.name}" está offline ou com o compartilhamento desligado.`,
      });
    }
  });

  // Directory listing
  app.get('/api/network-hd/peers/:peerId/list', localOnly, async (req, res) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
    });
    try {
      const reply = await requestJsonFromLan({
        ip: resolved.ip,
        port: resolved.port,
        method: 'GET',
        reqPath: `/api/remote/list?${qs.toString()}`,
        token: resolved.peer.token,
        timeoutMs: 12000,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(reply.status).json(reply.data);
    } catch {
      res.status(503).json({ error: 'Não foi possível ler a pasta no outro computador.' });
    }
  });

  // Server-side recursive filename search on Host PC
  app.get('/api/network-hd/peers/:peerId/search', localOnly, async (req, res) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      q: String(req.query.q || ''),
    });
    try {
      const reply = await requestJsonFromLan({
        ip: resolved.ip,
        port: resolved.port,
        method: 'GET',
        reqPath: `/api/remote/search?${qs.toString()}`,
        token: resolved.peer.token,
        timeoutMs: 15000,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(reply.status).json(reply.data);
    } catch {
      res.status(503).json({ error: 'Falha ao pesquisar no HD da rede.' });
    }
  });

  // Streaming GET proxy helper (files with Range support, video transcode stream, thumbnails)
  const pipeGetFromPeer = async (
    req: Request,
    res: Response,
    upstreamPath: string
  ) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;

    const forwardHeaders: Record<string, string> = {
      Authorization: `Bearer ${resolved.peer.token}`,
    };
    if (typeof req.headers.range === 'string') {
      forwardHeaders.Range = req.headers.range;
    }
    if (typeof req.headers['if-none-match'] === 'string') {
      forwardHeaders['If-None-Match'] = req.headers['if-none-match'];
    }
    if (typeof req.headers['if-modified-since'] === 'string') {
      forwardHeaders['If-Modified-Since'] = req.headers['if-modified-since'];
    }

    const upstreamReq = http.request(
      {
        hostname: resolved.ip,
        port: resolved.port,
        path: upstreamPath,
        method: 'GET',
        headers: forwardHeaders,
      },
      (upstreamRes) => {
        const status = upstreamRes.statusCode ?? 502;
        const passHeaders = [
          'content-type',
          'content-length',
          'content-range',
          'accept-ranges',
          'content-disposition',
          'cache-control',
          'last-modified',
          'etag',
        ];
        for (const h of passHeaders) {
          const val = upstreamRes.headers[h];
          if (val !== undefined) res.setHeader(h, val);
        }
        res.status(status);
        upstreamRes.pipe(res);
      }
    );

    const abortUpstream = () => {
      if (!upstreamReq.destroyed) upstreamReq.destroy();
    };
    req.on('close', abortUpstream);
    res.on('close', abortUpstream);
    upstreamReq.on('error', () => {
      if (!res.headersSent) {
        res.status(503).json({ error: 'Conexão perdida com o computador na rede.' });
      } else {
        res.end();
      }
    });
    upstreamReq.end();
  };

  app.get('/api/network-hd/peers/:peerId/file', localOnly, (req, res) => {
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
    });
    if (req.query.download === '1') qs.set('download', '1');
    void pipeGetFromPeer(req, res, `/api/remote/file?${qs.toString()}`);
  });

  app.get('/api/network-hd/peers/:peerId/stream', localOnly, (req, res) => {
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
    });
    if (req.query.t) qs.set('t', String(req.query.t));
    void pipeGetFromPeer(req, res, `/api/remote/stream?${qs.toString()}`);
  });

  app.get('/api/network-hd/peers/:peerId/thumb', localOnly, (req, res) => {
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
    });
    void pipeGetFromPeer(req, res, `/api/remote/thumb?${qs.toString()}`);
  });

  // Zero-buffer streaming upload / direct file save to remote PC
  app.put('/api/network-hd/peers/:peerId/file', localOnly, writeClientGuard, async (req, res) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;

    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
      mode: req.query.mode === 'new' ? 'new' : 'replace',
    });

    const headers: Record<string, string> = {
      Authorization: `Bearer ${resolved.peer.token}`,
      'X-LocalDrive-Remote': '1',
      'Content-Type': req.get('content-type') || 'application/octet-stream',
    };
    const contentLength = req.get('content-length');
    if (contentLength) headers['Content-Length'] = contentLength;
    // Chunked resumable upload: forward the block headers untouched.
    const contentRange = req.get('content-range');
    if (contentRange) headers['Content-Range'] = contentRange;
    const uploadId = req.get('x-localdrive-upload-id');
    if (uploadId) headers['X-LocalDrive-Upload-Id'] = uploadId;

    const upstreamReq = http.request(
      {
        hostname: resolved.ip,
        port: resolved.port,
        path: `/api/remote/file?${qs.toString()}`,
        method: 'PUT',
        headers,
      },
      (upstreamRes) => {
        const chunks: Buffer[] = [];
        upstreamRes.on('data', (c: Buffer) => chunks.push(c));
        upstreamRes.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          res.status(upstreamRes.statusCode ?? 502);
          try {
            res.json(text ? JSON.parse(text) : { ok: true });
          } catch {
            res.json({ error: text || 'Erro ao salvar no computador remoto.' });
          }
        });
      }
    );

    req.on('aborted', () => upstreamReq.destroy());
    upstreamReq.on('error', () => {
      if (!res.headersSent) {
        res.status(503).json({ error: 'Não foi possível enviar o arquivo para o outro computador.' });
      }
    });
    req.pipe(upstreamReq);
  });

  // Folder creation, rename, move, delete on remote PC
  app.post('/api/network-hd/peers/:peerId/mkdir', localOnly, writeClientGuard, async (req, res) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
      name: String(req.query.name || ''),
    });
    try {
      const reply = await requestJsonFromLan({
        ip: resolved.ip,
        port: resolved.port,
        method: 'POST',
        reqPath: `/api/remote/mkdir?${qs.toString()}`,
        token: resolved.peer.token,
        writeHeader: true,
      });
      res.status(reply.status).json(reply.data);
    } catch {
      res.status(503).json({ error: 'Não foi possível criar a pasta no HD da rede.' });
    }
  });

  app.post('/api/network-hd/peers/:peerId/rename', localOnly, writeClientGuard, async (req, res) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
      name: String(req.query.name || ''),
    });
    try {
      const reply = await requestJsonFromLan({
        ip: resolved.ip,
        port: resolved.port,
        method: 'POST',
        reqPath: `/api/remote/rename?${qs.toString()}`,
        token: resolved.peer.token,
        writeHeader: true,
      });
      res.status(reply.status).json(reply.data);
    } catch {
      res.status(503).json({ error: 'Não foi possível renomear o item no HD da rede.' });
    }
  });

  app.post('/api/network-hd/peers/:peerId/move', localOnly, writeClientGuard, async (req, res) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
      dest: String(req.query.dest || ''),
    });
    try {
      const reply = await requestJsonFromLan({
        ip: resolved.ip,
        port: resolved.port,
        method: 'POST',
        reqPath: `/api/remote/move?${qs.toString()}`,
        token: resolved.peer.token,
        writeHeader: true,
      });
      res.status(reply.status).json(reply.data);
    } catch {
      res.status(503).json({ error: 'Não foi possível mover o item no HD da rede.' });
    }
  });

  app.post('/api/network-hd/peers/:peerId/delete', localOnly, writeClientGuard, async (req, res) => {
    const resolved = await resolvePeerTarget(req, res);
    if (!resolved) return;
    const qs = new URLSearchParams({
      share: String(req.query.share || ''),
      path: String(req.query.path || ''),
    });
    try {
      const reply = await requestJsonFromLan({
        ip: resolved.ip,
        port: resolved.port,
        method: 'POST',
        reqPath: `/api/remote/delete?${qs.toString()}`,
        token: resolved.peer.token,
        writeHeader: true,
      });
      res.status(reply.status).json(reply.data);
    } catch {
      res.status(503).json({ error: 'Não foi possível mover o item para a lixeira do outro PC.' });
    }
  });
}
