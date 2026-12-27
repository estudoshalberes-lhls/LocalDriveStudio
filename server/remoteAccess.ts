import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import express, { type Express as ExpressApp, type NextFunction, type Request, type Response } from 'express';
import { isLocalNetworkPeer, listLanAddresses } from './lanUtils.ts';
import { certificateNames, ensureTls, fingerprint, type TlsMaterial } from './remoteTls.ts';
import { mapLimit, parseUploadRange, Semaphore, TtlCache } from './remotePerf.ts';

/**
 * "Acesso pelo celular": a phone on the same Wi-Fi browses, streams and edits
 * the folders the user shared from the installed app.
 *
 * - Off by default; only the desktop app turns it on (through
 *   globalThis.__localDriveRemote, never through HTTP).
 * - A phone pairs once by opening a one-time QR link (valid 5 min); it gets a
 *   random device key in an HttpOnly cookie. Keys are stored only as hashes.
 * - Every request must come from the local network, carry a known device key
 *   and stay inside one shared folder (symlinks resolved).
 * - Writes need the folder to be shared as "editar", a custom header (blocks
 *   cross-site forms) and go to a temporary file renamed into place at the end.
 */

export interface RemoteShare {
  id: string;
  name: string;
  absPath: string;
  writable: boolean;
}

interface Device {
  id: string;
  keyHash: string;
  name: string;
  kind?: 'pc' | 'phone';
  pairedAt: number;
  lastSeen: number;
  /** Server-side expiry (ms epoch). Absent on legacy devices: derived from lastSeen/pairedAt. */
  expiresAt?: number;
  /**
   * True once the device paired (or was promoted) over HTTPS: its key is
   * then refused over plain HTTP, so a sniffed HTTP request cannot reuse it.
   * Only cookie (phone/browser) devices are promoted; PC Bearer devices keep
   * working over HTTP (networkHdClient), see deviceOnly.
   */
  secureOnly?: boolean;
}

export interface RemoteStatus {
  enabled: boolean;
  port: number;
  computer: string;
  addresses: string[];
  /** Same addresses with interface names, best first (for the address picker). */
  addressDetails: Array<{ address: string; interface: string }>;
  shares: RemoteShare[];
  devices: Array<Omit<Device, 'keyHash'>>;
  pairing: { url: string; urls: string[]; path: string; code: string; expiresAt: number } | null;
  /** HTTPS address for phones that installed this computer's certificate. */
  secure: { port: number; fingerprint: string } | null;
}

export interface ProgressRecord {
  position: number;
  duration: number;
  updatedAt: number;
}

export interface RemoteController {
  enable(opts: { shares: RemoteShare[]; stateFile?: string }): RemoteStatus;
  disable(): RemoteStatus;
  setShares(shares: RemoteShare[]): RemoteStatus;
  newPairingCode(): RemoteStatus;
  revokeDevice(id: string): RemoteStatus;
  status(): RemoteStatus;
  /** Watch progress shared by the computer and the phones, keyed by absolute path. */
  setProgressFile(file: string): void;
  progressUnder(absRoot: string): Record<string, ProgressRecord>;
  putProgress(absPath: string, rec: ProgressRecord | null): void;
  /** Folder of the Organizador ('' = not shared with phones). */
  setOrganizerDir(absPath: string): void;
}

export interface RemoteAccessOptions {
  getFfmpeg?: () => Promise<string | null>;
  /** sharp (image library), loaded lazily by the server. */
  getSharp?: () => Promise<((input: Buffer | string) => { rotate(): { resize(w: number, h: number, o: object): { jpeg(o: object): { toBuffer(): Promise<Buffer> } } } }) | null>;
  thumbCacheDir?: string;
  /** Moves a file to the OS recycle bin (provided by the desktop app). */
  trashItem?: (absPath: string) => Promise<void>;
  isAllowedPeer?: (address: string | undefined) => boolean;
  port?: () => number;
  /** Max simultaneous thumbnail generations (ffmpeg/sharp). Default 4. */
  thumbConcurrency?: number;
  /** Disk cap for the thumbnail cache; oldest files are evicted. Default 512 MB. */
  thumbCacheMaxBytes?: number;
  /** Minimum interval between thumbnail-cache eviction sweeps. Default 60 s. */
  thumbCacheEvictIntervalMs?: number;
}

const COOKIE = 'ld_remote';
const PAIR_TTL = 5 * 60 * 1000;
/** Device validity: 90 days, sliding — renewed on every authenticated use. */
const DEVICE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const DEVICE_COOKIE_MAX_AGE = Math.floor(DEVICE_TTL_MS / 1000);
const MAX_UPLOAD = 8 * 1024 * 1024 * 1024;
const VIDEO_INDEX_LIMIT = 20000;
const SEARCH_RESULT_LIMIT = 200;
/** Name-index cap per share (built once, reused across searches). */
const SEARCH_INDEX_LIMIT = 100000;
const STAT_CONCURRENCY = 32;
const DIR_CONCURRENCY = 8;
const LIST_CACHE_TTL_MS = 5000;
const MEDIA_INDEX_CACHE_TTL_MS = 10000;
const SEARCH_INDEX_TTL_MS = 60000;
const UPLOAD_STALE_MS = 24 * 60 * 60 * 1000;
export const LAN_DISCOVERY_PORT = 47829;
export const LAN_DISCOVERY_MAGIC = 'LOCALDRIVE_DISCOVER_V1';

const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function readCookie(req: Request, name: string): string {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return '';
}

function readBearerToken(req: Request): string {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

function isHttpsRequest(req: Request): boolean {
  return Boolean(req.secure) || Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

function deviceCookie(key: string, secure: boolean): string {
  return `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DEVICE_COOKIE_MAX_AGE}${secure ? '; Secure' : ''}`;
}

function deviceName(ua: string): string {
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  const m = /Android[^;)]*;\s*([^;)]+?)(?:\sBuild|\))/i.exec(ua);
  if (m && m[1] && !/^(K|wv)$/i.test(m[1].trim())) return m[1].trim();
  if (/Android/i.test(ua)) return 'Celular Android';
  if (/Windows|Macintosh|Linux/i.test(ua)) return 'Computador (navegador)';
  return 'Navegador';
}

/** Name safe for one path segment on Windows and elsewhere. */
export function safeSegment(name: string): string {
  const cleaned = String(name)
    .normalize('NFC')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return '';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(cleaned)) return `_${cleaned}`;
  return cleaned.slice(0, 240);
}

/**
 * Resolves a relative path inside a share. Returns null when it would leave
 * the share (.., absolute paths, drive letters, symlinks pointing outside).
 */
export async function resolveInside(shareRoot: string, rel: string, mustExist = true): Promise<string | null> {
  const parts = String(rel || '')
    .split(/[\\/]+/)
    .filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.' || /^[a-zA-Z]:$/.test(p) || p.includes('\0'))) return null;
  const root = await fs.realpath(shareRoot).catch(() => null);
  if (!root) return null;
  const target = path.resolve(root, ...parts);
  const within = (p: string) => {
    const r = path.relative(root, p);
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
  };
  if (!within(target)) return null;
  const real = await fs.realpath(target).catch(() => null);
  if (real) return within(real) ? real : null;
  if (mustExist) return null;
  // New file: its parent must exist and be inside.
  const parentReal = await fs.realpath(path.dirname(target)).catch(() => null);
  if (!parentReal || !within(parentReal)) return null;
  return path.join(parentReal, path.basename(target));
}

async function uniquePath(dir: string, name: string): Promise<string> {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let i = 2; fsSync.existsSync(candidate); i += 1) candidate = path.join(dir, `${base} (${i})${ext}`);
  return candidate;
}

const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'm2ts', '3gp', 'ogv']);
const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'oga', 'opus', 'wma', 'alac', 'aiff', 'aif']);
const SUB_EXT = new Set(['srt', 'vtt', 'ass', 'ssa']);
const extOf = (n: string) => (n.includes('.') ? n.split('.').pop()!.toLowerCase() : '');

export function registerRemoteAccess(app: ExpressApp, options: RemoteAccessOptions = {}): RemoteController {
  const isAllowedPeer = options.isAllowedPeer ?? isLocalNetworkPeer;
  let enabled = false;
  let shares: RemoteShare[] = [];
  let devices: Device[] = [];
  let stateFile = '';
  let pairing: { codeHash: string; code: string; expiresAt: number } | null = null;
  let port = 0;
  let organizerDir = '';
  // ---- speed caches (listing / media index / search name-index) ----
  // Short TTLs + invalidation on every API write; writes themselves always
  // re-resolve against the real filesystem, never against a cache.
  interface ListEntry { name: string; kind: string; size: number; lastModified: number }
  interface IndexEntry { name: string; path: string; parentPath: string; kind: 'file' | 'directory'; size: number; lastModified: number }
  const listCache = new TtlCache<{ dirMtimeMs: number; entries: ListEntry[] }>(512);
  const mediaIndexCache = new TtlCache<{ files: Array<{ path: string; size: number; lastModified: number }>; truncated: boolean }>(64);
  const searchIndexCache = new TtlCache<{ entries: IndexEntry[]; truncated: boolean }>(64);
  const searchIndexJobs = new Map<string, Promise<{ entries: IndexEntry[]; truncated: boolean }>>();
  const indexWatchers = new Map<string, fsSync.FSWatcher>();
  const invalidateShareCaches = (shareId?: string) => {
    const prefix = shareId ? `${shareId}|` : undefined;
    listCache.invalidate(prefix);
    mediaIndexCache.invalidate(prefix);
    searchIndexCache.invalidate(prefix);
  };
  const stopIndexWatchers = () => {
    for (const w of indexWatchers.values()) { try { w.close(); } catch { /* ignore */ } }
    indexWatchers.clear();
  };
  // ---- HTTPS (own certificate authority, see remoteTls.ts) ----
  let tls: TlsMaterial | null = null;
  let httpsServer: https.Server | null = null;
  let httpsPort = 0;
  const tlsDir = () => (stateFile ? path.join(path.dirname(stateFile), 'remote-tls') : '');
  const refreshTls = () => {
    if (!httpsServer || !tlsDir()) return;
    const names = certificateNames(addresses());
    if (tls && JSON.stringify(tls.names) === JSON.stringify(names)) return;
    try {
      tls = ensureTls(tlsDir(), names);
      httpsServer.setSecureContext({ key: tls.key, cert: tls.cert });
    } catch {
      // keep the previous certificate
    }
  };
  const startHttps = () => {
    if (httpsServer || !tlsDir()) return;
    try {
      tls = ensureTls(tlsDir(), certificateNames(addresses()));
    } catch {
      tls = null;
      return;
    }
    const server = https.createServer({ key: tls.key, cert: tls.cert }, app);
    const listen = (p: number) => server.listen(p, '0.0.0.0');
    server.on('listening', () => {
      httpsPort = (server.address() as { port: number }).port;
    });
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && httpsPort === 0) listen(0);
    });
    httpsServer = server;
    const base = currentPort();
    listen(base ? base + 1 : 0);
  };
  const stopHttps = () => {
    httpsServer?.close();
    httpsServer = null;
    httpsPort = 0;
  };

  // ---- LAN UDP Discovery responder (only active while remote sharing is ON) ----
  let discoverySocket: dgram.Socket | null = null;
  const startDiscovery = () => {
    if (discoverySocket) return;
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => {
        try {
          sock.close();
        } catch {
          // ignore
        }
        if (discoverySocket === sock) discoverySocket = null;
      });
      sock.on('message', (msg, rinfo) => {
        if (!enabled) return;
        if (!isAllowedPeer(rinfo.address)) return;
        if (msg.toString('utf8').trim() !== LAN_DISCOVERY_MAGIC) return;
        const payload = Buffer.from(
          JSON.stringify({
            app: 'localdrive-studio',
            version: 1,
            computer: os.hostname(),
            port: currentPort(),
            sharesCount: shares.length,
          }),
          'utf8'
        );
        sock.send(payload, rinfo.port, rinfo.address, () => {});
      });
      sock.bind(LAN_DISCOVERY_PORT, '0.0.0.0', () => {
        sock.unref?.();
      });
      discoverySocket = sock;
    } catch {
      discoverySocket = null;
    }
  };
  const stopDiscovery = () => {
    if (!discoverySocket) return;
    try {
      discoverySocket.close();
    } catch {
      // ignore
    }
    discoverySocket = null;
  };

  const save = () => {
    if (!stateFile) return;
    try {
      fsSync.writeFileSync(stateFile, JSON.stringify({ devices }));
    } catch {
      // not critical
    }
  };
  const load = () => {
    if (!stateFile) return;
    try {
      const data = JSON.parse(fsSync.readFileSync(stateFile, 'utf8'));
      devices = Array.isArray(data.devices)
        ? data.devices
            .filter((d: Device) => d && typeof d.keyHash === 'string' && typeof d.id === 'string')
            .map((d: Device) => ({
              ...d,
              expiresAt: typeof d.expiresAt === 'number' && Number.isFinite(d.expiresAt) ? d.expiresAt : undefined,
              secureOnly: d.secureOnly === true ? true : undefined,
            }))
        : [];
    } catch {
      devices = [];
    }
  };

  // ---- shared watch progress (computer + phones) ----
  let progressFile = '';
  let progress: Record<string, ProgressRecord & { abs: string }> = {};
  const progressKey = (abs: string) => {
    const r = path.resolve(abs);
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  let progressTimer: NodeJS.Timeout | null = null;
  const saveProgressSoon = () => {
    if (!progressFile || progressTimer) return;
    progressTimer = setTimeout(() => {
      progressTimer = null;
      try {
        fsSync.writeFileSync(progressFile, JSON.stringify(progress));
      } catch {
        // not critical
      }
    }, 1500);
    progressTimer.unref?.();
  };
  const putProgress = (abs: string, rec: ProgressRecord | null) => {
    const key = progressKey(abs);
    if (!rec || !(rec.position > 0)) delete progress[key];
    else {
      const prev = progress[key];
      if (prev && prev.updatedAt > rec.updatedAt) return; // keep the newest
      progress[key] = { abs: path.resolve(abs), position: rec.position, duration: rec.duration || 0, updatedAt: rec.updatedAt || Date.now() };
    }
    const keys = Object.keys(progress);
    if (keys.length > 5000) {
      keys.sort((a, b) => progress[a].updatedAt - progress[b].updatedAt).slice(0, keys.length - 5000).forEach((k) => delete progress[k]);
    }
    saveProgressSoon();
  };
  const progressUnder = (absRoot: string) => {
    const root = progressKey(absRoot);
    const out: Record<string, ProgressRecord> = {};
    for (const [key, rec] of Object.entries(progress)) {
      if (key === root || key.startsWith(root + path.sep)) {
        out[rec.abs] = { position: rec.position, duration: rec.duration, updatedAt: rec.updatedAt };
      }
    }
    return out;
  };

  const addresses = () => listLanAddresses(os.networkInterfaces()).map((a) => a.address);
  const currentPort = () => options.port?.() || port;

  const status = (): RemoteStatus => {
    refreshTls();
    const details = listLanAddresses(os.networkInterfaces());
    const addrs = details.map((a) => a.address);
    const p = currentPort();
    const live = pairing && pairing.expiresAt > Date.now() ? pairing : null;
    const urls = live ? addrs.map((a) => `http://${a}:${p}/remoto/parear/${live.code}`) : [];
    return {
      enabled,
      port: p,
      computer: os.hostname(),
      addresses: addrs,
      addressDetails: details,
      shares: shares.map((s) => ({ ...s })),
      devices: devices.map(({ keyHash: _k, ...d }) => d),
      pairing: live ? { url: urls[0] ?? '', urls, path: `/remoto/parear/${live.code}`, code: live.code, expiresAt: live.expiresAt } : null,
      secure: httpsPort && tls ? { port: httpsPort, fingerprint: fingerprint(tls.caDer) } : null,
    };
  };

  const newPairing = () => {
    const code = crypto.randomBytes(16).toString('hex');
    pairing = { code, codeHash: hash(code), expiresAt: Date.now() + PAIR_TTL };
  };

  const controller: RemoteController = {
    enable(opts) {
      stateFile = opts.stateFile || stateFile;
      load();
      shares = opts.shares;
      enabled = true;
      newPairing();
      startHttps();
      startDiscovery();
      return status();
    },
    disable() {
      enabled = false;
      invalidateShareCaches();
      stopIndexWatchers();
      pairing = null;
      stopHttps();
      stopDiscovery();
      return status();
    },
    setShares(next) {
      shares = next;
      invalidateShareCaches();
      stopIndexWatchers();
      return status();
    },
    newPairingCode() {
      newPairing();
      return status();
    },
    revokeDevice(id) {
      devices = devices.filter((d) => d.id !== id);
      save();
      return status();
    },
    status,
    setProgressFile(file) {
      progressFile = file;
      try {
        const data = JSON.parse(fsSync.readFileSync(file, 'utf8'));
        if (data && typeof data === 'object') progress = data;
      } catch {
        progress = {};
      }
    },
    progressUnder,
    putProgress,
    setOrganizerDir(absPath) {
      organizerDir = absPath ? path.resolve(absPath) : '';
    },
  };

  // ---------------------------------------------------------------- guards
  const peerOnly = (req: Request, res: Response, next: NextFunction) => {
    if (!enabled) {
      res.status(503).json({ error: 'O acesso pelo celular está desligado no computador.' });
      return;
    }
    if (!isAllowedPeer(req.socket.remoteAddress)) {
      res.status(403).json({ error: 'Acesso permitido apenas pela rede local.' });
      return;
    }
    next();
  };

  const deviceOnly = (req: Request, res: Response, next: NextFunction) => {
    const bearer = readBearerToken(req);
    const key = bearer || readCookie(req, COOKIE);
    const viaCookie = !bearer && Boolean(key);
    const keyDigest = key ? hash(key) : '';
    const dev = keyDigest
      ? devices.find((d) => timingSafeHexEqual(d.keyHash, keyDigest))
      : undefined;
    if (!dev) {
      res.status(401).json({ error: 'Este aparelho não está pareado. Gere um novo código no computador.' });
      return;
    }
    const now = Date.now();
    const https = isHttpsRequest(req);
    // Expiry: 90 days. Legacy devices without expiresAt count from their
    // last activity, so an actively used device is never kicked out by the
    // upgrade; one idle for 90+ days must pair again.
    const expiresAt = dev.expiresAt ?? Math.max(dev.lastSeen || 0, dev.pairedAt || 0) + DEVICE_TTL_MS;
    if (now > expiresAt) {
      res.status(401).json({
        error: 'O pareamento deste aparelho expirou. Gere um novo código no computador e pareie de novo.',
      });
      return;
    }
    if (dev.secureOnly && !https) {
      res.status(403).json({
        error:
          'Este aparelho já usa a conexão segura e não é mais aceito na conexão comum (http). Abra o endereço seguro (https) no celular.',
      });
      return;
    }
    let dirty = false;
    // Promotion: a cookie device that arrives over HTTPS becomes secureOnly
    // from now on (the same cookie is sent on https, port aside). Bearer
    // (PC-to-PC) auth is deliberately NOT promoted: networkHdClient talks
    // http on the LAN and would break; its token still expires/renews.
    if (https && viaCookie && !dev.secureOnly) {
      dev.secureOnly = true;
      dirty = true;
    }
    // Sliding renewal on use.
    dev.expiresAt = now + DEVICE_TTL_MS;
    if (now - dev.lastSeen > 60_000) {
      dev.lastSeen = now;
      dirty = true;
    }
    if (dirty) save();
    if (viaCookie && !res.headersSent) {
      res.setHeader('Set-Cookie', deviceCookie(key, https || Boolean(dev.secureOnly)));
    }
    next();
  };

  const writeGuard = (req: Request, res: Response, next: NextFunction) => {
    if (req.get('X-LocalDrive-Remote') !== '1') {
      res.status(400).json({ error: 'Requisição inválida.' });
      return;
    }
    next();
  };

  const shareFor = (req: Request, res: Response, write = false): RemoteShare | null => {
    const id = String(req.query.share || '');
    const share = shares.find((s) => s.id === id);
    if (!share) {
      res.status(404).json({ error: 'Pasta não compartilhada.' });
      return null;
    }
    if (write && !share.writable) {
      res.status(403).json({ error: 'Esta pasta foi liberada só para assistir e ler.' });
      return null;
    }
    return share;
  };

  const relOf = (req: Request) => String(req.query.path || '');
  const express_json = express.json({ limit: '4kb' });

  // ---------------------------------------------------------------- pairing
  app.get('/remoto/parear/:code', peerOnly, (req, res) => {
    const code = String(req.params.code || '');
    const live = pairing && pairing.expiresAt > Date.now() ? pairing : null;
    if (!live || !/^[a-f0-9]{32}$/.test(code) || !timingSafeHexEqual(hash(code), live.codeHash)) {
      res.status(410).type('html').send(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Código expirado</title><body style="font-family:system-ui;padding:24px;background:#111318;color:#e6e8ee"><h1 style="font-size:20px">Este código expirou</h1><p>No computador, abra “Compartilhar HD na rede” e gere um novo código.</p></body>'
      );
      return;
    }
    pairing = null; // one device per code
    const key = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const ua = String(req.headers['user-agent'] || '');
    const isPhone = /iPhone|iPad|Android|Mobile/i.test(ua);
    // Pairing over HTTPS binds the device to HTTPS from the start (Secure
    // cookie + secureOnly). Pairing over HTTP stays as before — the QR must
    // keep working before the certificate is installed — but with a 90-day
    // sliding validity, and it is promoted on the first HTTPS visit.
    const https = isHttpsRequest(req);
    devices.push({
      id: crypto.randomBytes(6).toString('hex'),
      keyHash: hash(key),
      name: deviceName(ua),
      kind: isPhone ? 'phone' : 'pc',
      pairedAt: now,
      lastSeen: now,
      expiresAt: now + DEVICE_TTL_MS,
      secureOnly: https ? true : undefined,
    });
    devices = devices.slice(-20);
    save();
    res.setHeader('Set-Cookie', deviceCookie(key, https));
    res.redirect(302, '/remoto');
  });

  /** PC-to-PC pairing over LAN: exchanges one-time pairing code for a Bearer device token. */
  app.post('/api/remote/pair', peerOnly, express_json, (req, res) => {
    const body = (req.body ?? {}) as { code?: unknown; deviceName?: unknown };
    const code = typeof body.code === 'string' ? body.code.trim().toLowerCase() : '';
    const live = pairing && pairing.expiresAt > Date.now() ? pairing : null;
    if (!live || !/^[a-f0-9]{32}$/.test(code) || !timingSafeHexEqual(hash(code), live.codeHash)) {
      res.status(410).json({ error: 'Código de pareamento inválido ou expirado. Gere um novo código no computador de origem.' });
      return;
    }
    pairing = null; // one-time code consumed
    const key = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const rawName = typeof body.deviceName === 'string' ? body.deviceName.trim() : '';
    const cleanName = rawName.replace(/[\u0000-\u001f<>]/g, '').slice(0, 64) || 'Computador na rede';
    const deviceId = crypto.randomBytes(6).toString('hex');
    devices.push({
      id: deviceId,
      keyHash: hash(key),
      name: cleanName,
      kind: 'pc',
      pairedAt: now,
      lastSeen: now,
      // Bearer PC devices get the same 90-day sliding expiry, but are not
      // made secureOnly: networkHdClient uses http on the LAN.
      expiresAt: now + DEVICE_TTL_MS,
    });
    devices = devices.slice(-20);
    save();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      deviceId,
      token: key,
      computer: os.hostname(),
      shares: shares.map((s) => ({ id: s.id, name: s.name, writable: s.writable })),
    });
  });

  // ---------------------------------------------------------------- reading
  app.get('/api/remote/session', peerOnly, deviceOnly, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      computer: os.hostname(),
      shares: shares.map((s) => ({ id: s.id, name: s.name, writable: s.writable })),
      organizer: Boolean(organizerDir),
      secure: httpsPort ? { port: httpsPort, active: req.secure } : null,
    });
  });

  /** This computer's certificate, for the phone to install once (then https works). */
  app.get('/remoto/certificado', peerOnly, (_req, res) => {
    if (!tls) {
      res.status(404).json({ error: 'Conexão segura indisponível.' });
      return;
    }
    res.setHeader('Content-Type', 'application/x-x509-ca-cert');
    res.setHeader('Content-Disposition', 'attachment; filename="LocalDrive-Studio.crt"');
    res.setHeader('Cache-Control', 'no-store');
    res.end(tls.caDer);
  });

  // ---------------------------------------------------------------- organizer
  // The phone reads and writes organizador.json as text (it may be password
  // protected: then it is decrypted on the phone, never here). Writes carry the
  // modification time they started from; a newer file answers 409.
  const organizerFile = () => (organizerDir ? path.join(organizerDir, 'organizador.json') : '');
  const organizerJson = express.json({ limit: '8mb' });

  app.get('/api/remote/organizer', peerOnly, deviceOnly, async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const file = organizerFile();
    if (!file) {
      res.status(404).json({ error: 'O organizador não está liberado para o celular.' });
      return;
    }
    try {
      const [text, st] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)]);
      res.json({ text, mtime: st.mtimeMs });
    } catch {
      res.status(404).json({ error: 'Abra o organizador uma vez no computador.' });
    }
  });

  app.put('/api/remote/organizer', peerOnly, deviceOnly, writeGuard, organizerJson, async (req, res) => {
    const file = organizerFile();
    if (!file) {
      res.status(404).json({ error: 'O organizador não está liberado para o celular.' });
      return;
    }
    const body = (req.body ?? {}) as { text?: unknown; baseMtime?: unknown };
    const text = typeof body.text === 'string' ? body.text : '';
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    const ok = Boolean(parsed) && typeof parsed === 'object' && (Array.isArray((parsed as { boards?: unknown }).boards) || (parsed as { format?: unknown }).format === 'localdrive-organizador-protegido');
    if (!ok) {
      res.status(400).json({ error: 'Conteúdo inválido.' });
      return;
    }
    try {
      const st = await fs.stat(file).catch(() => null);
      if (st && Math.abs(st.mtimeMs - Number(body.baseMtime)) > 1) {
        res.status(409).json({ error: 'O organizador mudou no computador.', text: await fs.readFile(file, 'utf8'), mtime: st.mtimeMs });
        return;
      }
      const tmp = `${file}.celular-${process.pid}.tmp`;
      await fs.writeFile(tmp, text, 'utf8');
      await fs.rename(tmp, file);
      res.json({ ok: true, mtime: (await fs.stat(file)).mtimeMs });
    } catch {
      res.status(500).json({ error: 'Não foi possível salvar no computador.' });
    }
  });

  const hiddenName = (name: string) =>
    name.startsWith('.') ||
    /^(desktop\.ini|thumbs\.db|\$recycle\.bin|system volume information)$/i.test(name) ||
    name.startsWith('~$') ||
    name.endsWith('.crswap');

  app.get('/api/remote/list', peerOnly, deviceOnly, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const dir = await resolveInside(share.absPath, relOf(req));
    if (!dir) {
      res.status(404).json({ error: 'Pasta não encontrada.' });
      return;
    }
    try {
      const dirStat = await fs.stat(dir);
      const cacheKey = `${share.id}|${dir}`;
      const hit = listCache.get(cacheKey);
      if (hit && hit.dirMtimeMs === dirStat.mtimeMs) {
        res.setHeader('Cache-Control', 'no-store');
        res.json({ entries: hit.entries });
        return;
      }
      const names = (await fs.readdir(dir, { withFileTypes: true })).filter((d) => !hiddenName(d.name));
      // Stat in parallel (bounded): a 3,000-file folder listed 2-3x faster
      // than the old one-by-one await, before the cache even helps.
      const stated = await mapLimit(names, STAT_CONCURRENCY, async (d) => {
        const st = await fs.stat(path.join(dir, d.name)).catch(() => null);
        if (!st) return null;
        return {
          name: d.name,
          kind: st.isDirectory() ? 'directory' : 'file',
          size: st.isDirectory() ? 0 : st.size,
          lastModified: Math.round(st.mtimeMs),
        };
      });
      const entries = stated.filter((e): e is ListEntry => e !== null);
      listCache.set(cacheKey, { dirMtimeMs: dirStat.mtimeMs, entries }, LIST_CACHE_TTL_MS);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ entries });
    } catch {
      res.status(500).json({ error: 'Não foi possível ler a pasta.' });
    }
  });

  /** All videos, audio and subtitle files of a share (for Vídeos / Músicas). */
  app.get('/api/remote/media-index', peerOnly, deviceOnly, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const root = await resolveInside(share.absPath, '');
    if (!root) {
      res.status(404).json({ error: 'Pasta não encontrada.' });
      return;
    }
    const cacheKey = `${share.id}|media`;
    const hit = mediaIndexCache.get(cacheKey);
    if (hit) {
      res.setHeader('Cache-Control', 'no-store');
      res.json(hit);
      return;
    }
    const out: Array<{ path: string; size: number; lastModified: number }> = [];
    let level: string[] = [''];
    while (level.length && out.length < VIDEO_INDEX_LIMIT) {
      const nextLevel: string[] = [];
      const media: string[] = [];
      await mapLimit(level, DIR_CONCURRENCY, async (rel) => {
        const items = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
        for (const d of items) {
          if (d.name.startsWith('.') || d.name.startsWith('$')) continue;
          const childRel = rel ? `${rel}/${d.name}` : d.name;
          if (d.isDirectory()) nextLevel.push(childRel);
          else if (d.isFile()) {
            const e = extOf(d.name);
            if (VIDEO_EXT.has(e) || AUDIO_EXT.has(e) || SUB_EXT.has(e)) media.push(childRel);
          }
        }
      });
      const stated = await mapLimit(media.slice(0, VIDEO_INDEX_LIMIT - out.length), STAT_CONCURRENCY, async (childRel) => {
        const st = await fs.stat(path.join(root, childRel)).catch(() => null);
        return st ? { path: childRel, size: st.size, lastModified: Math.round(st.mtimeMs) } : null;
      });
      for (const f of stated) if (f) out.push(f);
      level = nextLevel;
    }
    const payload = { files: out, truncated: out.length >= VIDEO_INDEX_LIMIT };
    mediaIndexCache.set(cacheKey, payload, MEDIA_INDEX_CACHE_TTL_MS);
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  /**
   * Recursive filename search across a shared folder (PC-to-PC HD browsing).
   * Answers from a reusable name index of the share (idea from rustyfiles'
   * name index): built once with parallel directory reads, kept fresh by a
   * folder watcher when the OS supports it, a 60 s TTL and invalidation on
   * every API write. The first search pays the walk; the next ones are
   * answered from memory.
   */
  const buildSearchIndex = async (share: RemoteShare, root: string) => {
    const entries: IndexEntry[] = [];
    let level: string[] = [''];
    let truncated = false;
    while (level.length && entries.length < SEARCH_INDEX_LIMIT) {
      const nextLevel: string[] = [];
      const found: Array<{ rel: string; parentRel: string; name: string }> = [];
      await mapLimit(level, DIR_CONCURRENCY, async (rel) => {
        const items = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
        for (const d of items) {
          if (hiddenName(d.name)) continue;
          const childRel = rel ? `${rel}/${d.name}` : d.name;
          if (d.isDirectory()) nextLevel.push(childRel);
          found.push({ rel: childRel, parentRel: rel, name: d.name });
        }
      });
      const room = SEARCH_INDEX_LIMIT - entries.length;
      if (found.length > room) truncated = true;
      const stated = await mapLimit(found.slice(0, room), STAT_CONCURRENCY, async (f) => {
        const st = await fs.stat(path.join(root, f.rel)).catch(() => null);
        if (!st) return null;
        return {
          name: f.name,
          path: f.rel,
          parentPath: f.parentRel,
          kind: st.isDirectory() ? ('directory' as const) : ('file' as const),
          size: st.isDirectory() ? 0 : st.size,
          lastModified: Math.round(st.mtimeMs),
        };
      });
      for (const e of stated) if (e) entries.push(e);
      level = nextLevel;
    }
    if (level.length) truncated = true;
    const index = { entries, truncated };
    searchIndexCache.set(`${share.id}|search`, index, SEARCH_INDEX_TTL_MS);
    // Watch for changes so the index does not serve stale names for long.
    if (!indexWatchers.has(share.id)) {
      try {
        const watcher = fsSync.watch(root, { recursive: true }, () => {
          searchIndexCache.invalidate(`${share.id}|`);
          mediaIndexCache.invalidate(`${share.id}|`);
          listCache.invalidate(`${share.id}|`);
        });
        watcher.on('error', () => {
          try { watcher.close(); } catch { /* ignore */ }
          indexWatchers.delete(share.id);
        });
        indexWatchers.set(share.id, watcher);
      } catch {
        // Recursive watch unsupported: TTL + write invalidation still apply.
      }
    }
    return index;
  };

  app.get('/api/remote/search', peerOnly, deviceOnly, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const rawQ = String(req.query.q || '').trim().toLowerCase();
    if (!rawQ) {
      res.json({ entries: [], truncated: false });
      return;
    }
    const root = await resolveInside(share.absPath, '');
    if (!root) {
      res.status(404).json({ error: 'Pasta não encontrada.' });
      return;
    }
    let index = searchIndexCache.get(`${share.id}|search`);
    if (!index) {
      let job = searchIndexJobs.get(share.id);
      if (!job) {
        job = buildSearchIndex(share, root).finally(() => searchIndexJobs.delete(share.id));
        searchIndexJobs.set(share.id, job);
      }
      index = await job;
    }
    const out: IndexEntry[] = [];
    for (const e of index.entries) {
      if (e.name.toLowerCase().includes(rawQ)) {
        out.push(e);
        if (out.length >= SEARCH_RESULT_LIMIT) break;
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      entries: out,
      truncated: index.truncated || out.length >= SEARCH_RESULT_LIMIT,
    });
  });

  /** The file itself, with Range support (seeking in videos without downloading everything). */
  app.get('/api/remote/file', peerOnly, deviceOnly, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const file = await resolveInside(share.absPath, relOf(req));
    const st = file ? await fs.stat(file).catch(() => null) : null;
    if (!file || !st || !st.isFile()) {
      res.status(404).json({ error: 'Arquivo não encontrado.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`);
    }
    res.sendFile(file, { dotfiles: 'allow', acceptRanges: true, lastModified: true }, (err) => {
      if (err && !res.headersSent) res.status(500).end();
    });
  });

  /**
   * Videos the phone cannot play (MKV with HEVC, AVI, WMV…): converted on the
   * fly to fragmented MP4 by ffmpeg. `t` starts at a given second (seeking).
   */
  app.get('/api/remote/stream', peerOnly, deviceOnly, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const file = await resolveInside(share.absPath, relOf(req));
    const ffmpeg = await options.getFfmpeg?.();
    if (!file) {
      res.status(404).json({ error: 'Arquivo não encontrado.' });
      return;
    }
    if (!ffmpeg) {
      res.status(501).json({ error: 'Conversão indisponível: o ffmpeg não está instalado neste computador.' });
      return;
    }
    const start = Math.max(0, Number(req.query.t) || 0);
    const args = [
      '-hide_banner', '-loglevel', 'error',
      ...(start > 0 ? ['-ss', String(start)] : []),
      '-i', file,
      '-map', '0:v:0?', '-map', '0:a:0?',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-vf', "scale='min(1920,iw)':-2",
      '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-f', 'mp4', 'pipe:1',
    ];
    const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    proc.stdout.pipe(res);
    const stop = () => {
      if (proc.exitCode === null) proc.kill('SIGKILL');
    };
    req.on('close', stop);
    res.on('close', stop);
    proc.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
  });

  /** Progress of every video in the share (paths relative to it). */
  app.get('/api/remote/progress', peerOnly, deviceOnly, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const root = await resolveInside(share.absPath, '');
    if (!root) {
      res.status(404).json({ error: 'Pasta não encontrada.' });
      return;
    }
    const out: Record<string, ProgressRecord> = {};
    for (const [abs, rec] of Object.entries(progressUnder(root))) {
      out[path.relative(root, abs).split(path.sep).join('/')] = rec;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ progress: out });
  });

  app.put('/api/remote/progress', peerOnly, deviceOnly, writeGuard, express_json, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const file = await resolveInside(share.absPath, relOf(req));
    const body = (req.body ?? {}) as Partial<ProgressRecord>;
    if (!file) {
      res.status(404).json({ error: 'Arquivo não encontrado.' });
      return;
    }
    const position = Number(body.position);
    putProgress(
      file,
      Number.isFinite(position) && position > 0
        ? { position, duration: Number(body.duration) || 0, updatedAt: Number(body.updatedAt) || Date.now() }
        : null
    );
    res.json({ ok: true });
  });

  /** Duration of a video (seconds), to seek inside converted streams. */
  app.get('/api/remote/probe', peerOnly, deviceOnly, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const file = await resolveInside(share.absPath, relOf(req));
    const ffmpeg = await options.getFfmpeg?.();
    if (!file || !ffmpeg) {
      res.json({ duration: 0 });
      return;
    }
    const proc = spawn(ffmpeg, ['-hide_banner', '-i', file], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let err = '';
    proc.stderr.on('data', (d: Buffer) => {
      if (err.length < 20000) err += d.toString();
    });
    const timer = setTimeout(() => proc.kill('SIGKILL'), 10000);
    proc.on('close', () => {
      clearTimeout(timer);
      const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      res.json({ duration: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0 });
    });
    proc.on('error', () => {
      clearTimeout(timer);
      if (!res.headersSent) res.json({ duration: 0 });
    });
  });

  /**
   * Small JPEG preview: photos (sharp), a frame of a video or the embedded
   * cover of a song (ffmpeg). Cached on disk by path + modification time.
   */
  const thumbDir = options.thumbCacheDir ?? path.join(os.tmpdir(), 'localdrive-remote-thumbs');
  const thumbJobs = new Map<string, Promise<Buffer | null>>();
  // Bounded generation: a folder full of videos must not spawn one ffmpeg
  // per file at once and saturate the CPU (the phone already queues 3-4).
  const thumbSemaphore = new Semaphore(Math.max(1, options.thumbConcurrency ?? 4));
  const thumbCacheMaxBytes = options.thumbCacheMaxBytes ?? 512 * 1024 * 1024;
  let thumbEvicting = false;
  let lastThumbEviction = 0;
  const evictThumbCache = async () => {
    if (thumbEvicting || Date.now() - lastThumbEviction < (options.thumbCacheEvictIntervalMs ?? 60_000)) return;
    thumbEvicting = true;
    lastThumbEviction = Date.now();
    try {
      const names = await fs.readdir(thumbDir).catch(() => [] as string[]);
      const files = await mapLimit(names.filter((n) => n.endsWith('.jpg')), STAT_CONCURRENCY, async (n) => {
        const st = await fs.stat(path.join(thumbDir, n)).catch(() => null);
        return st ? { file: path.join(thumbDir, n), size: st.size, mtimeMs: st.mtimeMs } : null;
      });
      let total = 0;
      const present = files.filter((f): f is NonNullable<typeof f> => f !== null);
      for (const f of present) total += f.size;
      if (total <= thumbCacheMaxBytes) return;
      present.sort((a, b) => a.mtimeMs - b.mtimeMs); // oldest first
      for (const f of present) {
        if (total <= thumbCacheMaxBytes) break;
        await fs.rm(f.file, { force: true }).catch(() => {});
        total -= f.size;
      }
    } finally {
      thumbEvicting = false;
    }
  };
  const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff', 'heic', 'heif']);
  const runFrame = (ffmpeg: string, args: string[]) =>
    new Promise<Buffer | null>((resolve) => {
      const proc = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      const chunks: Buffer[] = [];
      proc.stdout.on('data', (d: Buffer) => chunks.push(d));
      const timer = setTimeout(() => proc.kill('SIGKILL'), 15000);
      proc.on('close', () => {
        clearTimeout(timer);
        const buf = Buffer.concat(chunks);
        resolve(buf.length > 0 ? buf : null);
      });
      proc.on('error', () => {
        clearTimeout(timer);
        resolve(null);
      });
    });
  app.get('/api/remote/thumb', peerOnly, deviceOnly, async (req, res) => {
    const share = shareFor(req, res);
    if (!share) return;
    const file = await resolveInside(share.absPath, relOf(req));
    const st = file ? await fs.stat(file).catch(() => null) : null;
    if (!file || !st || !st.isFile()) {
      res.status(404).end();
      return;
    }
    const e = extOf(file);
    const key = hash(`${file}|${st.mtimeMs}|${st.size}`);
    const cached = path.join(thumbDir, `${key}.jpg`);
    const send = (buf: Buffer) => {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=604800');
      res.end(buf);
    };
    // Cache hit streams from disk instead of loading the JPEG into memory.
    if (fsSync.existsSync(cached)) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=604800');
      res.sendFile(cached, { dotfiles: 'allow' }, (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
      return;
    }
    let job = thumbJobs.get(key);
    if (!job) {
      job = thumbSemaphore.run(async () => {
        const sharp = await options.getSharp?.();
        let source: Buffer | string | null = null;
        if (IMAGE_EXT.has(e)) source = file;
        else if (VIDEO_EXT.has(e) || AUDIO_EXT.has(e)) {
          const ffmpeg = await options.getFfmpeg?.();
          if (!ffmpeg) return null;
          source = VIDEO_EXT.has(e)
            ? (await runFrame(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-ss', '30', '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'])) ??
              (await runFrame(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1']))
            : await runFrame(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-an', '-frames:v', '1', '-vf', 'scale=480:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1']);
        }
        if (!source) return null;
        let out: Buffer | null = null;
        if (sharp) {
          out = await sharp(source)
            .rotate()
            .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 72 })
            .toBuffer()
            .catch(() => null);
        } else if (Buffer.isBuffer(source)) out = source;
        if (out) {
          await fs.mkdir(thumbDir, { recursive: true }).catch(() => {});
          await fs.writeFile(cached, out).catch(() => {});
          void evictThumbCache();
        }
        return out;
      }).finally(() => thumbJobs.delete(key));
      thumbJobs.set(key, job);
    }
    const buf = await job;
    if (buf) send(buf);
    else res.status(404).end();
  });

  /** Lets the phone install "LocalDrive" on the home screen, opening at /remoto. */
  app.get('/remoto/manifest.webmanifest', (_req, res) => {
    res.type('application/manifest+json').send(
      JSON.stringify({
        name: 'LocalDrive no celular',
        short_name: 'LocalDrive',
        start_url: '/remoto',
        scope: '/remoto',
        display: 'standalone',
        background_color: '#111318',
        theme_color: '#2f5bd3',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      })
    );
  });

  // ---------------------------------------------------------------- writing
  /**
   * Saves a file. mode=replace overwrites (safely), mode=new picks a free name
   * ("Foto (2).jpg") — used for uploads from the phone.
   *
   * Two protocols:
   * - Legacy whole-file PUT (no Content-Range): streamed to a temp file and
   *   renamed into place at the end, as before.
   * - Chunked resumable PUT: the client sends sequential blocks with
   *   `Content-Range: bytes start-end/total` and a stable
   *   `X-LocalDrive-Upload-Id`. Blocks land in a deterministic temp file in
   *   the destination folder; a dropped connection keeps the temp, and the
   *   next block (same id) resumes from the received offset. Retrying a
   *   block whose answer was lost truncates back to its start and rewrites
   *   the same bytes. Only a complete, size-checked temp is renamed into
   *   place — the Ferry/rustyfiles "checked before it takes its name" idea.
   */
  const uploadLocks = new Set<string>();
  const cleanupStaleUploads = async (dir: string) => {
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    const now = Date.now();
    await mapLimit(names.filter((n) => n.startsWith('.ld-upload-')), 8, async (n) => {
      const st = await fs.stat(path.join(dir, n)).catch(() => null);
      if (st && now - st.mtimeMs > UPLOAD_STALE_MS) {
        await fs.rm(path.join(dir, n), { force: true }).catch(() => {});
      }
    });
  };

  app.put('/api/remote/file', peerOnly, deviceOnly, writeGuard, async (req, res) => {
    const share = shareFor(req, res, true);
    if (!share) return;
    const rel = relOf(req);
    const parts = rel.split('/').filter(Boolean);
    const name = safeSegment(parts.pop() || '');
    if (!name) {
      res.status(400).json({ error: 'Nome de arquivo inválido.' });
      return;
    }
    const dir = await resolveInside(share.absPath, parts.join('/'));
    if (!dir) {
      res.status(404).json({ error: 'Pasta de destino não encontrada.' });
      return;
    }
    const mode = req.query.mode === 'new' ? 'new' : 'replace';
    if (mode === 'replace') {
      const checked = await resolveInside(share.absPath, [...parts, name].join('/'), false);
      if (!checked) {
        res.status(400).json({ error: 'Caminho inválido.' });
        return;
      }
    }
    const range = parseUploadRange(req.get('content-range'));
    if (range === 'invalid') {
      res.status(400).json({ error: 'Bloco de envio inválido.' });
      return;
    }

    const finishIntoPlace = async (temp: string) => {
      const finalPath = mode === 'new' ? await uniquePath(dir, name) : path.join(dir, name);
      await fs.rename(temp, finalPath);
      invalidateShareCaches(share.id);
      const st = await fs.stat(finalPath);
      res.json({ ok: true, complete: true, name: path.basename(finalPath), size: st.size, lastModified: Math.round(st.mtimeMs) });
    };

    if (!range) {
      // Legacy whole-file PUT.
      const declared = Number(req.get('content-length') || 0);
      if (declared > MAX_UPLOAD) {
        res.status(413).json({ error: 'Arquivo grande demais.' });
        return;
      }
      const temp = path.join(dir, `.ld-remote-${crypto.randomBytes(6).toString('hex')}.part`);
      let written = 0;
      let failed = false;
      const out = fsSync.createWriteStream(temp, { flags: 'wx' });
      const fail = async (status: number, msg: string) => {
        if (failed) return;
        failed = true;
        out.destroy();
        await fs.rm(temp, { force: true }).catch(() => {});
        if (!res.headersSent) res.status(status).json({ error: msg });
      };
      req.on('data', (chunk: Buffer) => {
        written += chunk.length;
        if (written > MAX_UPLOAD) void fail(413, 'Arquivo grande demais.');
      });
      req.on('aborted', () => void fail(499, 'Envio interrompido.'));
      out.on('error', () => void fail(500, 'Não foi possível gravar no computador.'));
      req.pipe(out);
      out.on('finish', async () => {
        if (failed) return;
        try {
          await finishIntoPlace(temp);
        } catch {
          await fail(500, 'O arquivo está aberto em outro programa no computador. Feche-o e tente de novo.');
        }
      });
      return;
    }

    // Chunked resumable PUT.
    if (range.total > MAX_UPLOAD) {
      res.status(413).json({ error: 'Arquivo grande demais.' });
      return;
    }
    const uploadId = String(req.get('x-localdrive-upload-id') || '');
    if (!/^[A-Za-z0-9-]{16,64}$/.test(uploadId)) {
      res.status(400).json({ error: 'Identificador de envio inválido.' });
      return;
    }
    const declared = Number(req.get('content-length') || 0);
    const chunkBytes = range.end - range.start + 1;
    if (declared > 0 && declared !== chunkBytes) {
      res.status(400).json({ error: 'Bloco de envio inválido.' });
      return;
    }
    const key = hash(`${share.id}|${parts.join('/')}|${name}|${mode}|${uploadId}`).slice(0, 32);
    if (uploadLocks.has(key)) {
      res.status(409).json({ error: 'Este envio já está em andamento.', received: -1 });
      return;
    }
    uploadLocks.add(key);
    const temp = path.join(dir, `.ld-upload-${key}.part`);
    const metaFile = path.join(dir, `.ld-upload-${key}.json`);
    let lockReleased = false;
    const release = () => {
      if (!lockReleased) {
        lockReleased = true;
        uploadLocks.delete(key);
      }
    };
    try {
      void cleanupStaleUploads(dir);
      // The meta sidecar pins total/name/mode for this upload id: resuming
      // with a different file under the same id is refused, never mixed.
      const meta = await fs.readFile(metaFile, 'utf8').then((t) => JSON.parse(t)).catch(() => null);
      if (meta && (meta.total !== range.total || meta.name !== name || meta.mode !== mode)) {
        res.status(409).json({ error: 'Este envio não corresponde ao arquivo original.', received: -1 });
        return;
      }
      if (!meta) {
        await fs.writeFile(metaFile, JSON.stringify({ total: range.total, name, mode, createdAt: Date.now() })).catch(() => {});
      }
      let received = (await fs.stat(temp).catch(() => null))?.size ?? 0;
      if (received > range.total) {
        await fs.rm(temp, { force: true }).catch(() => {});
        received = 0;
      }
      if (range.start > received) {
        // Gap: tell the client where to resume from.
        req.resume();
        res.status(409).json({ error: 'Envio fora de ordem.', received });
        return;
      }
      if (range.start < received) {
        // Retry of a block whose answer was lost: rewind and rewrite it.
        await fs.truncate(temp, range.start).catch(() => {});
        received = range.start;
      }
      if (range.total === 0) {
        await fs.writeFile(temp, '');
        await fs.rm(metaFile, { force: true }).catch(() => {});
        await finishIntoPlace(temp);
        return;
      }
      let written = 0;
      let failed = false;
      await new Promise<void>((resolve) => {
        const out = fsSync.createWriteStream(temp, { flags: 'a' });
        const done = () => resolve();
        req.on('data', (chunk: Buffer) => {
          written += chunk.length;
          if (written > chunkBytes && !failed) {
            failed = true;
            out.destroy();
            req.destroy();
            resolve();
          }
        });
        req.on('aborted', () => {
          // Keep the temp: the client resumes from `received + written`.
          out.end(() => resolve());
        });
        out.on('error', () => {
          failed = true;
          resolve();
        });
        req.pipe(out);
        out.on('finish', done);
      });
      if (failed || written !== chunkBytes) {
        const nowReceived = (await fs.stat(temp).catch(() => null))?.size ?? received;
        if (!res.headersSent) {
          res.status(499).json({ error: 'Envio interrompido.', received: nowReceived });
        }
        return;
      }
      const complete = range.end + 1 >= range.total;
      if (!complete) {
        res.json({ ok: true, complete: false, received: range.end + 1 });
        return;
      }
      const finalSize = (await fs.stat(temp).catch(() => null))?.size ?? -1;
      if (finalSize !== range.total) {
        res.status(409).json({ error: 'O arquivo recebido está incompleto.', received: Math.max(0, finalSize) });
        return;
      }
      await fs.rm(metaFile, { force: true }).catch(() => {});
      await finishIntoPlace(temp);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Não foi possível gravar no computador.' });
      }
    } finally {
      release();
    }
  });

  app.post('/api/remote/mkdir', peerOnly, deviceOnly, writeGuard, async (req, res) => {
    const share = shareFor(req, res, true);
    if (!share) return;
    const name = safeSegment(String(req.query.name || ''));
    const dir = await resolveInside(share.absPath, relOf(req));
    if (!name || !dir) {
      res.status(400).json({ error: 'Nome inválido.' });
      return;
    }
    const target = path.join(dir, name);
    if (fsSync.existsSync(target)) {
      res.status(409).json({ error: 'Já existe um item com esse nome.' });
      return;
    }
    await fs.mkdir(target);
    invalidateShareCaches(share.id);
    res.json({ ok: true });
  });

  app.post('/api/remote/rename', peerOnly, deviceOnly, writeGuard, async (req, res) => {
    const share = shareFor(req, res, true);
    if (!share) return;
    const rel = relOf(req);
    const name = safeSegment(String(req.query.name || ''));
    const src = await resolveInside(share.absPath, rel);
    const root = await resolveInside(share.absPath, '');
    if (!name || !src || src === root) {
      res.status(400).json({ error: 'Nome inválido.' });
      return;
    }
    const target = path.join(path.dirname(src), name);
    if (fsSync.existsSync(target) && target.toLowerCase() !== src.toLowerCase()) {
      res.status(409).json({ error: 'Já existe um item com esse nome.' });
      return;
    }
    try {
      await fs.rename(src, target);
      invalidateShareCaches(share.id);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Não foi possível renomear (o item pode estar aberto em outro programa).' });
    }
  });

  app.post('/api/remote/move', peerOnly, deviceOnly, writeGuard, async (req, res) => {
    const share = shareFor(req, res, true);
    if (!share) return;
    const rel = relOf(req);
    const destRel = String(req.query.dest || '');
    const src = await resolveInside(share.absPath, rel);
    const root = await resolveInside(share.absPath, '');
    const destDir = await resolveInside(share.absPath, destRel);
    if (!src || !root || src === root || !destDir) {
      res.status(400).json({ error: 'Origem ou destino inválido.' });
      return;
    }
    const destStat = await fs.stat(destDir).catch(() => null);
    if (!destStat || !destStat.isDirectory()) {
      res.status(400).json({ error: 'A pasta de destino não é válida.' });
      return;
    }
    if (destDir === src || destDir.startsWith(src + path.sep)) {
      res.status(400).json({ error: 'Não é possível mover uma pasta para dentro de si mesma.' });
      return;
    }
    const target = await uniquePath(destDir, path.basename(src));
    try {
      await fs.rename(src, target);
      invalidateShareCaches(share.id);
      res.json({ ok: true, name: path.basename(target) });
    } catch {
      res.status(500).json({ error: 'Não foi possível mover o item (pode estar aberto em outro programa).' });
    }
  });

  app.post('/api/remote/delete', peerOnly, deviceOnly, writeGuard, async (req, res) => {
    const share = shareFor(req, res, true);
    if (!share) return;
    const target = await resolveInside(share.absPath, relOf(req));
    const root = await resolveInside(share.absPath, '');
    if (!target || target === root) {
      res.status(400).json({ error: 'Item inválido.' });
      return;
    }
    if (!options.trashItem) {
      res.status(501).json({ error: 'Excluir remotamente só funciona no aplicativo instalado.' });
      return;
    }
    try {
      await options.trashItem(target); // to the Recycle Bin, never permanent
      invalidateShareCaches(share.id);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Não foi possível mover para a Lixeira.' });
    }
  });

  return controller;
}
