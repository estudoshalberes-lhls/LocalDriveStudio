import type { IncomingMessage, ServerResponse } from 'node:http';
import crypto from 'node:crypto';
import type { GetPoToken } from '@distube/ytdl-core';

type VercelRequest = IncomingMessage & {
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

const REAL_BROWSER_USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
] as const;

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const PIPED_INSTANCES = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
] as const;

const FALLBACK_INVIDIOUS_INSTANCES = [
  'https://invidious.nerdvpn.de',
  'https://inv.nadeko.net',
  'https://invidious.protokolla.fi',
] as const;

interface InnerTubeClientProfile {
  id: string;
  ua: string;
  context: Record<string, unknown>;
}

const INNERTUBE_CLIENTS: readonly InnerTubeClientProfile[] = [
  {
    id: 'ios',
    ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    context: {
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2.22D82',
        hl: 'pt',
        gl: 'BR',
      },
    },
  },
  {
    id: 'android_vr',
    ua: 'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    context: {
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.61.48',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        androidSdkVersion: 32,
        osName: 'Android',
        osVersion: '12L',
        hl: 'pt',
        gl: 'BR',
      },
    },
  },
  {
    id: 'tv_embedded',
    ua: 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version',
    context: {
      client: {
        clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
        clientVersion: '2.0',
        hl: 'pt',
        gl: 'BR',
      },
      thirdParty: {
        embedUrl: 'https://www.youtube.com',
      },
    },
  },
];

// Keep each serverless invocation fast (under gateway 10s-15s limits) and under Vercel 4.5 MB payload cap
const MAX_SINGLE_RESPONSE_BYTES = 2_600_000;
const CHUNK_SIZE_BYTES = 2_400_000;
const RESOLVE_DEADLINE_MS = 7_500;
const CHUNK_FETCH_TIMEOUT_MS = 14_000;

const EPHEMERAL_HMAC_KEY = crypto.randomBytes(32);

interface ResolvedStreamEntry {
  streamUrl: string;
  ua: string;
  mimeType: string;
  totalBytes: number;
  title: string;
  author: string;
  source: string;
  expiresAt: number;
}

interface SignedChunkPayload {
  v: 1;
  vid: string;
  u: string;
  ua: string;
  m: string;
  t: string;
  a: string;
  s: string;
  tb: number;
  exp: number;
}

let cachedPoToken: { token: string; expiresAt: number } | null = null;
let poTokenWarming = false;
let cachedInvidiousList: { origins: string[]; expiresAt: number } | null = null;
let invidiousWarming = false;
const trustedDynamicHosts = new Set<string>();
const resolvedStreamCache = new Map<string, ResolvedStreamEntry>();

function getChunkSigningKey(): Buffer {
  const envSecret = process.env.YT_CHUNK_SECRET?.trim();
  return envSecret ? Buffer.from(envSecret, 'utf8') : EPHEMERAL_HMAC_KEY;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (h === '::1' || h === '0.0.0.0' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function isAllowedMediaHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(h)) return false;
  if (h === 'googlevideo.com' || h.endsWith('.googlevideo.com')) return true;
  if (
    h === 'piped.private.coffee' ||
    h.endsWith('.piped.private.coffee') ||
    h.endsWith('.kavin.rocks') ||
    h.endsWith('.adminforge.de') ||
    h.endsWith('.nerdvpn.de') ||
    h.endsWith('.nadeko.net') ||
    h.endsWith('.protokolla.fi')
  ) {
    return true;
  }
  if (trustedDynamicHosts.has(h)) return true;
  return false;
}

function isDisallowedStreamUrl(urlStr: string, mime = ''): boolean {
  const lowerUrl = urlStr.toLowerCase();
  const lowerMime = mime.toLowerCase();
  if (!lowerUrl.startsWith('https://')) return true;
  if (lowerUrl.includes('odycdn.com')) return true;
  if (lowerUrl.includes('.m3u8') || lowerMime.includes('mpegurl')) return true;
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return true;
    if (!isAllowedMediaHost(parsed.hostname)) return true;
  } catch {
    return true;
  }
  return false;
}

function signChunkToken(payload: SignedChunkPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getChunkSigningKey())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyChunkToken(token: string, expectedVideoId: string): ResolvedStreamEntry | null {
  if (!token || typeof token !== 'string' || token.length > 8192) return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== token.lastIndexOf('.')) return null;
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', getChunkSigningKey())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedChunkPayload;
    if (
      parsed.v !== 1 ||
      parsed.vid !== expectedVideoId ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now() ||
      typeof parsed.u !== 'string' ||
      isDisallowedStreamUrl(parsed.u, parsed.m || '')
    ) {
      return null;
    }
    return {
      streamUrl: parsed.u,
      ua: typeof parsed.ua === 'string' && parsed.ua ? parsed.ua : REAL_BROWSER_USER_AGENTS[0],
      mimeType: typeof parsed.m === 'string' && parsed.m ? parsed.m : 'audio/mp4',
      totalBytes: typeof parsed.tb === 'number' && parsed.tb > 0 ? parsed.tb : 0,
      title: typeof parsed.t === 'string' && parsed.t ? parsed.t : `YouTube_${expectedVideoId}`,
      author: typeof parsed.a === 'string' && parsed.a ? parsed.a : 'YouTube',
      source: typeof parsed.s === 'string' && parsed.s ? parsed.s : 'innertube-serverless',
      expiresAt: parsed.exp,
    };
  } catch {
    return null;
  }
}

function warmPoTokenInBackground(): void {
  const now = Date.now();
  if (poTokenWarming || (cachedPoToken && cachedPoToken.expiresAt > now + 60_000)) return;
  poTokenWarming = true;
  void (async () => {
    try {
      const mod = await import('youtube-po-token-generator');
      if (typeof mod.generate !== 'function') return;
      const generated = await Promise.race([
        mod.generate(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('poToken timeout')), 4500)),
      ]);
      if (generated?.poToken) {
        cachedPoToken = {
          token: generated.poToken,
          expiresAt: Date.now() + 10 * 60_000,
        };
      }
    } catch {
      // ignore optional PO token error
    } finally {
      poTokenWarming = false;
    }
  })();
}

function getWarmPoTokenProvider(): GetPoToken | undefined {
  if (cachedPoToken && cachedPoToken.expiresAt > Date.now()) {
    const token = cachedPoToken.token;
    return async () => token;
  }
  warmPoTokenInBackground();
  return undefined;
}

function getInvidiousOriginsFast(ua: string): string[] {
  const now = Date.now();
  if (cachedInvidiousList && cachedInvidiousList.expiresAt > now) {
    return cachedInvidiousList.origins;
  }
  if (!invidiousWarming) {
    invidiousWarming = true;
    void (async () => {
      try {
        const res = await fetch('https://api.invidious.io/instances.json?sort_by=api,health', {
          signal: AbortSignal.timeout(2500),
          headers: { 'User-Agent': ua, Accept: 'application/json' },
        });
        if (res.ok) {
          const data = (await res.json()) as unknown;
          const origins = new Set<string>(FALLBACK_INVIDIOUS_INSTANCES);
          if (Array.isArray(data)) {
            for (const item of data) {
              if (!Array.isArray(item) || item.length < 2) continue;
              const meta = item[1] as { type?: string; api?: boolean; uri?: string } | undefined;
              if (meta?.type === 'https' && meta.api && typeof meta.uri === 'string' && meta.uri.startsWith('https://')) {
                try {
                  const u = new URL(meta.uri);
                  if (!isPrivateOrLoopbackHost(u.hostname)) {
                    origins.add(u.origin);
                    trustedDynamicHosts.add(u.hostname.toLowerCase());
                    if (origins.size >= 6) break;
                  }
                } catch {
                  // skip invalid URI
                }
              }
            }
          }
          cachedInvidiousList = { origins: Array.from(origins), expiresAt: Date.now() + 10 * 60_000 };
        }
      } catch {
        // keep static fallback list
      } finally {
        invidiousWarming = false;
      }
    })();
  }
  return [...FALLBACK_INVIDIOUS_INSTANCES];
}

function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_YT_HOSTS.has(host)) return null;
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    const vParam = parsed.searchParams.get('v') || parsed.searchParams.get('vi');
    if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && ['shorts', 'embed', 'live', 'v', 'e'].includes(parts[0])) {
      return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
    }
    return null;
  } catch {
    return null;
  }
}

function createPatchedFetch(ua: string): typeof fetch {
  return async (input, init) => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const headers = new Headers(init?.headers);
    if (!headers.has('User-Agent')) headers.set('User-Agent', ua);
    if (!headers.has('Accept-Language')) {
      headers.set('Accept-Language', 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7');
    }
    let res = await fetch(input, { ...init, headers });
    if (res.status === 404 && urlStr.includes('/s/player/') && urlStr.endsWith('/base.js')) {
      try {
        const iframeRes = await fetch('https://www.youtube.com/iframe_api', {
          signal: AbortSignal.timeout(2500),
          headers: { 'User-Agent': ua },
        });
        if (iframeRes.ok) {
          const txt = await iframeRes.text();
          const currentId = /player\\?\/([\da-f]{8})\\?\//u.exec(txt)?.[1];
          if (currentId) {
            res = await fetch(
              `https://www.youtube.com/s/player/${currentId}/player_ias.vflset/en_US/base.js`,
              { ...init, headers }
            );
          }
        }
      } catch {
        // keep original response
      }
    }
    if (res.ok && urlStr.includes('/s/player/') && urlStr.includes('/base.js')) {
      const src = await res.text();
      const patched = src.replace(
        /([a-zA-Z_$][\w$]*)\.addOnDisposeCallback\(/g,
        '$1.addOnDisposeCallback&&$1.addOnDisposeCallback('
      );
      return new Response(patched, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    }
    return res;
  };
}

async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function sendJson(res: VercelResponse, statusCode: number, body: unknown) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = statusCode;
  res.end(JSON.stringify(body));
}

function safeAsciiFilename(name: string, fallback: string): string {
  const ascii = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ascii || fallback;
}

function parseYtdlCookie(raw?: string): string | undefined {
  const trimmed = (raw || '').trim();
  if (!trimmed) return undefined;
  const pairs = new Map<string, string>();
  const isNetscape =
    trimmed.includes('\t') &&
    trimmed.split(/\r?\n/).some((l) => !l.startsWith('#') && l.split('\t').length >= 7);
  if (isNetscape) {
    for (const rawLine of trimmed.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const cols = line.split('\t');
      if (cols.length < 7) continue;
      const domain = cols[0].toLowerCase();
      if (
        cols[5].trim() &&
        cols[6].trim() &&
        (domain.includes('youtube.com') || domain.includes('google.com'))
      ) {
        pairs.set(cols[5].trim(), cols[6].trim());
      }
    }
  } else {
    const cleaned = trimmed.replace(/^cookie\s*:\s*/i, '').replace(/[\r\n]+/g, '; ');
    for (const part of cleaned.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) pairs.set(k, v);
    }
  }
  if (
    !pairs.get('SAPISID') &&
    !pairs.get('__Secure-3PAPISID') &&
    !pairs.get('__Secure-1PAPISID')
  ) {
    return undefined;
  }
  return Array.from(pairs.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function probePlayableStreamUrl(
  streamUrl: string,
  ua: string,
  fallbackTotalBytes = 0,
  timeoutMs = 2800
): Promise<{ totalBytes: number; contentType: string } | null> {
  if (isDisallowedStreamUrl(streamUrl)) return null;
  try {
    const probeRes = await fetch(streamUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': ua,
        Range: 'bytes=0-1023',
      },
    });
    if (!probeRes.ok && probeRes.status !== 206) {
      return null;
    }
    const contentType = (probeRes.headers.get('content-type') || '').toLowerCase();
    if (
      contentType.includes('text/html') ||
      contentType.includes('application/json') ||
      contentType.includes('text/plain')
    ) {
      return null;
    }

    let totalBytes = fallbackTotalBytes;
    const contentRange = probeRes.headers.get('content-range') || '';
    const rangeMatch = /bytes\s+\d+-\d+\/(\d+)/i.exec(contentRange);
    if (rangeMatch) {
      totalBytes = Number(rangeMatch[1]) || totalBytes;
    } else if (probeRes.status === 200) {
      const cl = Number(probeRes.headers.get('content-length') || 0);
      if (Number.isFinite(cl) && cl > 0) totalBytes = cl;
    }
    try {
      await probeRes.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    return {
      totalBytes,
      contentType: contentType.split(';')[0] || '',
    };
  } catch {
    return null;
  }
}

interface StreamCandidate {
  url: string;
  mimeType: string;
  contentLength: number;
  score: number;
}

interface InnerTubeFormat {
  url?: string;
  mimeType?: string;
  bitrate?: number;
  averageBitrate?: number;
  audioChannels?: number;
  width?: number;
  height?: number;
  contentLength?: string;
}

async function resolveViaInnerTube(params: {
  videoId: string;
  format: 'mp3' | 'mp4';
  maxVideoHeight: number;
}): Promise<ResolvedStreamEntry> {
  const { videoId, format, maxVideoHeight } = params;

  return await Promise.any(
    INNERTUBE_CLIENTS.map(async (client) => {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        signal: AbortSignal.timeout(3400),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': client.ua,
          'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        },
        body: JSON.stringify({
          videoId,
          context: client.context,
          contentCheckOk: true,
          racyCheckOk: true,
        }),
      });
      if (!res.ok) throw new Error(`InnerTube ${client.id} HTTP ${res.status}`);
      const data = (await res.json()) as {
        playabilityStatus?: { status?: string; reason?: string };
        videoDetails?: { title?: string; author?: string };
        streamingData?: {
          formats?: InnerTubeFormat[];
          adaptiveFormats?: InnerTubeFormat[];
        };
      };

      const status = data.playabilityStatus?.status;
      if (status && status !== 'OK') {
        throw new Error(`InnerTube ${client.id}: ${status}`);
      }

      const combined = Array.isArray(data.streamingData?.formats) ? data.streamingData.formats : [];
      const adaptive = Array.isArray(data.streamingData?.adaptiveFormats)
        ? data.streamingData.adaptiveFormats
        : [];

      const candidates: StreamCandidate[] = [];
      if (format === 'mp3') {
        for (const f of adaptive) {
          const url = typeof f.url === 'string' ? f.url : '';
          const mime = typeof f.mimeType === 'string' ? f.mimeType : '';
          if (!url || !mime.startsWith('audio/') || isDisallowedStreamUrl(url, mime)) continue;
          const br = Number(f.averageBitrate || f.bitrate || 0);
          const isMp4 = /mp4|m4a/i.test(mime) ? 1000 : 0;
          candidates.push({
            url,
            mimeType: mime.split(';')[0] || 'audio/mp4',
            contentLength: Number(f.contentLength || 0) || 0,
            score: 2000 + isMp4 + Math.min(900, Math.round(br / 1000)),
          });
        }
        for (const f of combined) {
          const url = typeof f.url === 'string' ? f.url : '';
          const mime = typeof f.mimeType === 'string' ? f.mimeType : 'video/mp4';
          if (!url || isDisallowedStreamUrl(url, mime)) continue;
          candidates.push({
            url,
            mimeType: mime.split(';')[0] || 'video/mp4',
            contentLength: Number(f.contentLength || 0) || 0,
            score: 700 + (/mp4/i.test(mime) ? 100 : 0),
          });
        }
      } else {
        for (const f of combined) {
          const url = typeof f.url === 'string' ? f.url : '';
          const mime = typeof f.mimeType === 'string' ? f.mimeType : 'video/mp4';
          if (!url || isDisallowedStreamUrl(url, mime)) continue;
          const h = Number(f.height || 360);
          candidates.push({
            url,
            mimeType: mime.split(';')[0] || 'video/mp4',
            contentLength: Number(f.contentLength || 0) || 0,
            score: (h <= maxVideoHeight ? 2500 : 500) + (/mp4/i.test(mime) ? 500 : 0) + Math.min(1080, h),
          });
        }
      }

      if (candidates.length === 0) {
        throw new Error(`InnerTube ${client.id}: no direct stream candidates`);
      }

      candidates.sort((a, b) => b.score - a.score);
      const title = data.videoDetails?.title?.trim() || `YouTube_${videoId}`;
      const author = data.videoDetails?.author?.trim() || 'YouTube';

      const verified = await Promise.any(
        candidates.slice(0, 2).map(async (cand) => {
          const probed = await probePlayableStreamUrl(cand.url, client.ua, cand.contentLength, 2600);
          if (!probed) throw new Error('Probe failed');
          return {
            streamUrl: cand.url,
            ua: client.ua,
            mimeType: probed.contentType || cand.mimeType,
            totalBytes: probed.totalBytes,
            title,
            author,
            source: `innertube-${client.id}`,
            expiresAt: Date.now() + 12 * 60_000,
          } satisfies ResolvedStreamEntry;
        })
      );

      return verified;
    })
  );
}

async function resolveCookielessPublicStream(params: {
  videoId: string;
  format: 'mp3' | 'mp4';
  maxVideoHeight: number;
  ua: string;
}): Promise<ResolvedStreamEntry> {
  const { videoId, format, maxVideoHeight, ua } = params;
  const invidiousOrigins = getInvidiousOriginsFast(ua);
  const sources = [
    ...PIPED_INSTANCES.map((origin) => ({ kind: 'piped' as const, origin })),
    ...invidiousOrigins.slice(0, 3).map((origin) => ({ kind: 'invidious' as const, origin })),
  ];

  return await Promise.any(
    sources.map(async (src) => {
      const endpoint =
        src.kind === 'piped'
          ? `${src.origin}/streams/${videoId}`
          : `${src.origin}/api/v1/videos/${videoId}?local=true`;
      const r = await fetch(endpoint, {
        signal: AbortSignal.timeout(4000),
        headers: { 'User-Agent': ua, Accept: 'application/json' },
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = (await r.json()) as Record<string, unknown>;
      if (data.error) throw new Error(String(data.error));

      const candidates: StreamCandidate[] = [];
      let title = `YouTube_${videoId}`;
      let author = 'YouTube';

      if (src.kind === 'piped') {
        if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim();
        if (typeof data.uploader === 'string' && data.uploader.trim()) {
          author = data.uploader.trim();
        }
        const audioStreams = Array.isArray(data.audioStreams)
          ? (data.audioStreams as Record<string, unknown>[])
          : [];
        const videoStreams = Array.isArray(data.videoStreams)
          ? (data.videoStreams as Record<string, unknown>[])
          : [];

        if (format === 'mp3') {
          for (const s of audioStreams) {
            const url = typeof s.url === 'string' ? s.url : '';
            const mime = typeof s.mimeType === 'string' ? s.mimeType : 'audio/mp4';
            if (!url || isDisallowedStreamUrl(url, mime)) continue;
            const bitrate = Number(s.bitrate || 0);
            const isMp4 = /mp4|m4a/i.test(mime) ? 1000 : 0;
            candidates.push({
              url,
              mimeType: mime.split(';')[0] || 'audio/mp4',
              contentLength: Number(s.contentLength || 0) || 0,
              score: 2000 + isMp4 + Math.min(900, Math.round(bitrate / 1000)),
            });
          }
          for (const s of videoStreams) {
            if (s.videoOnly === true) continue;
            const url = typeof s.url === 'string' ? s.url : '';
            const mime = typeof s.mimeType === 'string' ? s.mimeType : 'video/mp4';
            if (!url || isDisallowedStreamUrl(url, mime)) continue;
            candidates.push({
              url,
              mimeType: mime.split(';')[0] || 'video/mp4',
              contentLength: Number(s.contentLength || 0) || 0,
              score: 500 + (/mp4/i.test(mime) ? 100 : 0),
            });
          }
        } else {
          for (const s of videoStreams) {
            if (s.videoOnly === true) continue;
            const url = typeof s.url === 'string' ? s.url : '';
            const mime = typeof s.mimeType === 'string' ? s.mimeType : 'video/mp4';
            if (!url || isDisallowedStreamUrl(url, mime)) continue;
            const h = Number(s.height || 0);
            candidates.push({
              url,
              mimeType: mime.split(';')[0] || 'video/mp4',
              contentLength: Number(s.contentLength || 0) || 0,
              score: (h <= maxVideoHeight ? 2000 : 0) + (/mp4/i.test(mime) ? 500 : 0) + Math.min(1080, h),
            });
          }
        }
      } else {
        if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim();
        if (typeof data.author === 'string' && data.author.trim()) author = data.author.trim();
        const formatStreams = Array.isArray(data.formatStreams)
          ? (data.formatStreams as Record<string, unknown>[])
          : [];
        const adaptiveFormats = Array.isArray(data.adaptiveFormats)
          ? (data.adaptiveFormats as Record<string, unknown>[])
          : [];
        const normalizeInvUrl = (u: string) => (u.startsWith('/') ? `${src.origin}${u}` : u);

        if (format === 'mp3') {
          for (const s of adaptiveFormats) {
            const type = typeof s.type === 'string' ? s.type : '';
            if (!type.startsWith('audio/')) continue;
            const rawU = typeof s.url === 'string' ? normalizeInvUrl(s.url) : '';
            if (!rawU || isDisallowedStreamUrl(rawU, type)) continue;
            const br = Number(s.bitrate || 0);
            candidates.push({
              url: rawU,
              mimeType: type.split(';')[0] || 'audio/mp4',
              contentLength: Number(s.clen || 0) || 0,
              score: 2000 + (/mp4/i.test(type) ? 1000 : 0) + Math.min(900, Math.round(br / 1000)),
            });
          }
          for (const s of formatStreams) {
            const type = typeof s.type === 'string' ? s.type : 'video/mp4';
            const rawU = typeof s.url === 'string' ? normalizeInvUrl(s.url) : '';
            if (!rawU || isDisallowedStreamUrl(rawU, type)) continue;
            candidates.push({
              url: rawU,
              mimeType: type.split(';')[0] || 'video/mp4',
              contentLength: Number(s.clen || 0) || 0,
              score: 600,
            });
          }
        } else {
          for (const s of formatStreams) {
            const type = typeof s.type === 'string' ? s.type : 'video/mp4';
            const rawU = typeof s.url === 'string' ? normalizeInvUrl(s.url) : '';
            if (!rawU || isDisallowedStreamUrl(rawU, type)) continue;
            const resStr = typeof s.resolution === 'string' ? s.resolution : '360p';
            const h = Number.parseInt(resStr, 10) || 360;
            candidates.push({
              url: rawU,
              mimeType: type.split(';')[0] || 'video/mp4',
              contentLength: Number(s.clen || 0) || 0,
              score: (h <= maxVideoHeight ? 2000 : 0) + (/mp4/i.test(type) ? 500 : 0) + h,
            });
          }
        }
      }

      if (candidates.length === 0) throw new Error('No candidates');
      candidates.sort((a, b) => b.score - a.score);

      return await Promise.any(
        candidates.slice(0, 2).map(async (cand) => {
          const probed = await probePlayableStreamUrl(cand.url, ua, cand.contentLength, 2500);
          if (!probed) throw new Error('Probe failed');
          return {
            streamUrl: cand.url,
            ua,
            mimeType: probed.contentType || cand.mimeType,
            totalBytes: probed.totalBytes,
            title,
            author,
            source: src.kind === 'piped' ? 'piped-serverless' : 'invidious-serverless',
            expiresAt: Date.now() + 8 * 60_000,
          } satisfies ResolvedStreamEntry;
        })
      );
    })
  );
}

async function resolveViaYtdlFast(params: {
  videoId: string;
  canonicalUrl: string;
  format: 'mp3' | 'mp4';
  maxVideoHeight: number;
  cookie?: string;
  ua: string;
}): Promise<ResolvedStreamEntry> {
  const { videoId, canonicalUrl, format, maxVideoHeight, cookie, ua } = params;
  const mod = await import('@distube/ytdl-core');
  const YtdlCtor =
    mod.Ytdl ?? (mod as unknown as { default?: { Ytdl?: typeof mod.Ytdl } }).default?.Ytdl;
  const Client =
    mod.Client ?? (mod as unknown as { default?: { Client?: typeof mod.Client } }).default?.Client;
  if (!YtdlCtor) throw new Error('ytdl-core unavailable');

  const poProvider = getWarmPoTokenProvider();
  const effectiveCookie = parseYtdlCookie(cookie);

  const ytdl = new YtdlCtor({
    fetch: createPatchedFetch(ua),
    timeoutMs: 5500,
    ...(poProvider ? { getPoToken: poProvider } : {}),
    ...(effectiveCookie ? { cookie: effectiveCookie } : {}),
    ...(Client ? { clients: [Client.WebEmbedded, Client.Tv, Client.Mweb] } : {}),
  });

  const info = await ytdl.getInfo(canonicalUrl);
  const formats = (info?.formats || []).filter(
    (f) => Boolean(f.url) && !isDisallowedStreamUrl(f.url || '', f.mimeType || '')
  );
  if (!formats.length) throw new Error('ytdl-core returned no playable formats');

  const chosen =
    format === 'mp3'
      ? formats
          .filter((f) => f.hasAudio && !f.hasVideo && /mp4|m4a/i.test(f.mimeType || ''))
          .sort((a, b) => (b.audioBitrate || 0) - (a.audioBitrate || 0))[0] ||
        formats
          .filter((f) => f.hasAudio && !f.hasVideo)
          .sort((a, b) => (b.audioBitrate || 0) - (a.audioBitrate || 0))[0] ||
        formats.find((f) => f.hasAudio)
      : formats
          .filter(
            (f) =>
              f.hasAudio &&
              f.hasVideo &&
              /mp4/i.test(f.mimeType || '') &&
              (f.height || 0) <= maxVideoHeight
          )
          .sort((a, b) => (b.height || 0) - (a.height || 0))[0] ||
        formats
          .filter((f) => f.hasAudio && f.hasVideo)
          .sort((a, b) => (b.height || 0) - (a.height || 0))[0];

  if (!chosen?.url) throw new Error('No matching ytdl-core format');

  const rawMime = (chosen.mimeType || (format === 'mp3' ? 'audio/mp4' : 'video/mp4')).split(';')[0];
  const probed = await probePlayableStreamUrl(chosen.url, ua, Number(chosen.contentLength || 0), 2500);
  if (!probed) throw new Error('ytdl-core format probe failed');

  return {
    streamUrl: chosen.url,
    ua,
    mimeType: probed.contentType || rawMime,
    totalBytes: probed.totalBytes,
    title: info.videoDetails?.title?.trim() || `YouTube_${videoId}`,
    author: info.videoDetails?.author?.name?.trim() || 'YouTube',
    source: poProvider ? 'ytdl-core-potoken' : 'ytdl-core-serverless',
    expiresAt: Date.now() + 10 * 60_000,
  };
}

async function resolveFastStream(params: {
  videoId: string;
  canonicalUrl: string;
  format: 'mp3' | 'mp4';
  maxVideoHeight: number;
  cookie?: string;
  ua: string;
  forceRefresh?: boolean;
}): Promise<ResolvedStreamEntry> {
  const { videoId, canonicalUrl, format, maxVideoHeight, cookie, ua, forceRefresh = false } = params;
  const cacheKey = `${videoId}:${format}:${maxVideoHeight}`;
  if (!forceRefresh) {
    const cached = resolvedStreamCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
  }

  const race = Promise.any([
    resolveViaInnerTube({ videoId, format, maxVideoHeight }),
    resolveCookielessPublicStream({ videoId, format, maxVideoHeight, ua }),
    resolveViaYtdlFast({ videoId, canonicalUrl, format, maxVideoHeight, cookie, ua }),
  ]);

  const resolved = await Promise.race([
    race,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Tempo limite ao localizar stream de mídia do YouTube.')), RESOLVE_DEADLINE_MS)
    ),
  ]);

  resolvedStreamCache.set(cacheKey, resolved);
  if (resolvedStreamCache.size > 60) {
    const firstKey = resolvedStreamCache.keys().next().value;
    if (firstKey) resolvedStreamCache.delete(firstKey);
  }
  return resolved;
}

async function fetchStreamBytes(params: {
  url: string;
  ua: string;
  rangeStart: number | null;
  rangeEnd: number | null;
  totalBytes?: number;
}): Promise<Buffer> {
  const { url, ua, rangeStart, rangeEnd, totalBytes = 0 } = params;
  if (isDisallowedStreamUrl(url)) {
    throw new Error('URL de stream não permitida.');
  }

  const parsed = new URL(url);
  const isGoogleVideo =
    parsed.hostname.toLowerCase() === 'googlevideo.com' ||
    parsed.hostname.toLowerCase().endsWith('.googlevideo.com');

  // Native YouTube DASH ?range=start-end slices (<=800 KB) stream at full line speed (~20 MB/s)
  if (isGoogleVideo && (rangeStart !== null || totalBytes > 0)) {
    const start = rangeStart !== null ? rangeStart : 0;
    const rawEnd =
      rangeStart !== null
        ? rangeEnd !== null && rangeEnd >= rangeStart
          ? Math.min(rangeEnd, rangeStart + CHUNK_SIZE_BYTES - 1)
          : rangeStart + CHUNK_SIZE_BYTES - 1
        : Math.min(totalBytes - 1, MAX_SINGLE_RESPONSE_BYTES - 1);
    const effectiveEnd = totalBytes > 0 ? Math.min(rawEnd, totalBytes - 1) : rawEnd;

    if (effectiveEnd >= start) {
      const SUB_SLICE_BYTES = 800_000;
      const slices: Array<{ s: number; e: number }> = [];
      for (let cursor = start; cursor <= effectiveEnd; cursor += SUB_SLICE_BYTES) {
        slices.push({ s: cursor, e: Math.min(effectiveEnd, cursor + SUB_SLICE_BYTES - 1) });
      }

      const sliceBuffers = await Promise.all(
        slices.map(async ({ s, e }) => {
          const sliceUrl = new URL(url);
          sliceUrl.searchParams.set('range', `${s}-${e}`);
          const r = await fetch(sliceUrl.toString(), {
            method: 'GET',
            signal: AbortSignal.timeout(CHUNK_FETCH_TIMEOUT_MS),
            headers: { 'User-Agent': ua },
          });
          if (!r.ok && r.status !== 206) {
            throw new Error(`HTTP ${r.status} ao transferir segmento ${s}-${e}.`);
          }
          return Buffer.from(await r.arrayBuffer());
        })
      );

      const combined = Buffer.concat(sliceBuffers);
      if (combined.byteLength > MAX_SINGLE_RESPONSE_BYTES + 512_000) {
        throw new Error('Arquivo excede o limite de uma única resposta serverless.');
      }
      return combined;
    }
  }

  const headers: Record<string, string> = { 'User-Agent': ua };
  if (rangeStart !== null) {
    const cappedEnd =
      rangeEnd !== null && rangeEnd >= rangeStart
        ? Math.min(rangeEnd, rangeStart + CHUNK_SIZE_BYTES - 1)
        : rangeStart + CHUNK_SIZE_BYTES - 1;
    headers.Range = `bytes=${rangeStart}-${cappedEnd}`;
  }

  const r = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(CHUNK_FETCH_TIMEOUT_MS),
    headers,
  });
  if (!r.ok && r.status !== 206) {
    throw new Error(`HTTP ${r.status} ao transferir mídia.`);
  }
  const ab = await r.arrayBuffer();
  if (ab.byteLength > MAX_SINGLE_RESPONSE_BYTES + 512_000) {
    throw new Error('Arquivo excede o limite de uma única resposta serverless.');
  }
  return Buffer.from(ab);
}

function sendBinaryMediaResponse(params: {
  res: VercelResponse;
  buf: Buffer;
  videoId: string;
  format: 'mp3' | 'mp4';
  customTitle: string;
  entry: ResolvedStreamEntry;
}) {
  const { res, buf, videoId, format, customTitle, entry } = params;
  const finalTitle = customTitle || entry.title || `YouTube_${videoId}`;
  const cleanBase =
    finalTitle
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 110) || `YouTube_${videoId}`;
  const outFileName = `${cleanBase}.${format}`;
  const asciiOut = safeAsciiFilename(outFileName, `YouTube_${videoId}.${format}`);

  res.setHeader('Content-Type', entry.mimeType || (format === 'mp3' ? 'audio/mp4' : 'video/mp4'));
  res.setHeader('Content-Length', String(buf.byteLength));
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiOut}"; filename*=UTF-8''${encodeURIComponent(outFileName)}`
  );
  res.setHeader('X-Video-Title', encodeURIComponent(finalTitle));
  res.setHeader('X-Video-Author', encodeURIComponent(entry.author || 'YouTube'));
  res.setHeader('X-Download-Source', entry.source);
  if (format === 'mp3') {
    res.setHeader('X-Needs-Client-Mp3-Encode', '1');
  }
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 200;
  res.end(buf);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido. Use POST.' });
    return;
  }

  const body = await readJsonBody(req);
  const rawUrl = String(body.url || '').trim();
  const format = String(body.format || 'mp3').toLowerCase() === 'mp4' ? 'mp4' : 'mp3';
  const videoQualityRaw = Number(body.videoQuality || 720);
  const maxVideoHeight = [360, 480, 720, 1080].includes(videoQualityRaw) ? videoQualityRaw : 720;
  const cookie = typeof body.cookie === 'string' ? body.cookie.trim() : undefined;
  const customTitle = String(body.customFileName || '').trim();
  const chunkTokenRaw = typeof body.chunkToken === 'string' ? body.chunkToken.trim() : '';
  const chunkStart =
    typeof body.chunkStart === 'number' && Number.isFinite(body.chunkStart) && body.chunkStart >= 0
      ? Math.floor(body.chunkStart)
      : null;
  const chunkEnd =
    typeof body.chunkEnd === 'number' && Number.isFinite(body.chunkEnd) && body.chunkEnd >= 0
      ? Math.floor(body.chunkEnd)
      : null;

  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) {
    sendJson(res, 400, {
      error: 'Link do YouTube inválido. Verifique o endereço e tente novamente.',
      errorCode: 'INVALID_URL',
    });
    return;
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const ua = REAL_BROWSER_USER_AGENTS[0];
  const cacheKey = `${videoId}:${format}:${maxVideoHeight}`;

  try {
    if (chunkStart !== null) {
      const tokenEntry = chunkTokenRaw ? verifyChunkToken(chunkTokenRaw, videoId) : null;
      const cachedEntry = resolvedStreamCache.get(cacheKey);
      const activeEntry =
        tokenEntry || (cachedEntry && cachedEntry.expiresAt > Date.now() ? cachedEntry : null);

      if (activeEntry) {
        try {
          const chunkBuf = await fetchStreamBytes({
            url: activeEntry.streamUrl,
            ua: activeEntry.ua,
            rangeStart: chunkStart,
            rangeEnd: chunkEnd,
            totalBytes: activeEntry.totalBytes,
          });
          if (chunkBuf.byteLength > 0) {
            sendBinaryMediaResponse({
              res,
              buf: chunkBuf,
              videoId,
              format,
              customTitle,
              entry: activeEntry,
            });
            return;
          }
        } catch {
          resolvedStreamCache.delete(cacheKey);
        }
      }
    }

    const resolved = await resolveFastStream({
      videoId,
      canonicalUrl,
      format,
      maxVideoHeight,
      cookie,
      ua,
      forceRefresh: chunkStart === null,
    });

    const finalTitle = customTitle || resolved.title || `YouTube_${videoId}`;
    const cleanBase =
      finalTitle
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 110) || `YouTube_${videoId}`;
    const outFileName = `${cleanBase}.${format}`;

    if (chunkStart === null && resolved.totalBytes > MAX_SINGLE_RESPONSE_BYTES) {
      const chunkToken = signChunkToken({
        v: 1,
        vid: videoId,
        u: resolved.streamUrl,
        ua: resolved.ua,
        m: resolved.mimeType,
        t: finalTitle,
        a: resolved.author,
        s: resolved.source,
        tb: resolved.totalBytes,
        exp: Date.now() + 15 * 60_000,
      });

      sendJson(res, 200, {
        mode: 'chunked',
        totalBytes: resolved.totalBytes,
        chunkSize: CHUNK_SIZE_BYTES,
        chunkToken,
        mimeType: resolved.mimeType,
        fileName: outFileName,
        title: finalTitle,
        author: resolved.author,
        needsClientMp3Encode: format === 'mp3',
        source: resolved.source,
      });
      return;
    }

    const buf = await fetchStreamBytes({
      url: resolved.streamUrl,
      ua: resolved.ua,
      rangeStart: chunkStart,
      rangeEnd: chunkEnd,
      totalBytes: resolved.totalBytes,
    });

    if (buf.byteLength > 0) {
      sendBinaryMediaResponse({
        res,
        buf,
        videoId,
        format,
        customTitle,
        entry: resolved,
      });
      return;
    }

    sendJson(res, 502, {
      error: 'O stream retornado estava vazio. Tente novamente.',
      errorCode: 'EMPTY_STREAM',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Falha ao extrair stream do YouTube.';
    const isBot = /sign in|bot|login_required|429/i.test(msg);
    sendJson(res, isBot ? 429 : 502, {
      error: isBot
        ? 'O YouTube aplicou verificação anti-bot no IP serverless. Abra "Opções avançadas" e cole um cookie do YouTube, ou aguarde o fallback automático do navegador.'
        : msg,
      errorCode: isBot ? 'BOT_CHECK' : 'STREAM_UNAVAILABLE',
    });
  }
}
