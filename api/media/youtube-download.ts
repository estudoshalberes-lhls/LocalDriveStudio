import type { IncomingMessage, ServerResponse } from 'node:http';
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

// Stay safely under Vercel's 4.5 MB single serverless response body limit
const MAX_SINGLE_RESPONSE_BYTES = 3_600_000;
const CHUNK_SIZE_BYTES = 3_000_000;

interface CachedPublicStream {
  streamUrl: string;
  mimeType: string;
  totalBytes: number;
  title: string;
  author: string;
  source: string;
  expiresAt: number;
}

let cachedPoToken: { token: string; expiresAt: number } | null = null;
let cachedInvidiousList: { origins: string[]; expiresAt: number } | null = null;
const publicStreamCache = new Map<string, CachedPublicStream>();

async function getCachedPoTokenProvider(): Promise<GetPoToken | undefined> {
  const now = Date.now();
  if (cachedPoToken && cachedPoToken.expiresAt > now) {
    const token = cachedPoToken.token;
    return async () => token;
  }
  try {
    const mod = await import('youtube-po-token-generator');
    if (typeof mod.generate !== 'function') return undefined;
    const generated = await Promise.race([
      mod.generate(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('poToken timeout')), 4500)
      ),
    ]);
    if (generated?.poToken) {
      cachedPoToken = {
        token: generated.poToken,
        expiresAt: now + 10 * 60_000,
      };
      return async () => generated.poToken;
    }
  } catch {
    // Graceful fallback if botguard PO generation is unavailable in serverless
  }
  return undefined;
}

async function getInvidiousOrigins(ua: string): Promise<string[]> {
  const now = Date.now();
  if (cachedInvidiousList && cachedInvidiousList.expiresAt > now) {
    return cachedInvidiousList.origins;
  }
  const origins = new Set<string>(FALLBACK_INVIDIOUS_INSTANCES);
  try {
    const res = await fetch('https://api.invidious.io/instances.json?sort_by=api,health', {
      signal: AbortSignal.timeout(3000),
      headers: { 'User-Agent': ua, Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as unknown;
      if (Array.isArray(data)) {
        for (const item of data) {
          if (!Array.isArray(item) || item.length < 2) continue;
          const meta = item[1] as { type?: string; api?: boolean; uri?: string } | undefined;
          if (meta?.type === 'https' && meta.api && typeof meta.uri === 'string' && meta.uri.startsWith('https://')) {
            origins.add(meta.uri.replace(/\/+$/, ''));
            if (origins.size >= 8) break;
          }
        }
      }
    }
  } catch {
    // keep static fallback list
  }
  const list = Array.from(origins);
  cachedInvidiousList = { origins: list, expiresAt: now + 10 * 60_000 };
  return list;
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

function isDisallowedStreamUrl(urlStr: string, mime = ''): boolean {
  const lowerUrl = urlStr.toLowerCase();
  const lowerMime = mime.toLowerCase();
  if (!lowerUrl.startsWith('https://')) return true;
  if (lowerUrl.includes('odycdn.com')) return true;
  if (lowerUrl.includes('.m3u8') || lowerMime.includes('mpegurl')) return true;
  return false;
}

async function probePlayableStreamUrl(
  streamUrl: string,
  ua: string,
  fallbackTotalBytes = 0
): Promise<{ totalBytes: number; contentType: string } | null> {
  try {
    const probeRes = await fetch(streamUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(4500),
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

interface PublicStreamCandidate {
  url: string;
  mimeType: string;
  contentLength: number;
  score: number;
}

async function resolveCookielessPublicStream(params: {
  videoId: string;
  format: 'mp3' | 'mp4';
  maxVideoHeight: number;
  ua: string;
  forceRefresh?: boolean;
}): Promise<CachedPublicStream | null> {
  const { videoId, format, maxVideoHeight, ua, forceRefresh = false } = params;
  const cacheKey = `${videoId}:${format}:${maxVideoHeight}`;
  const now = Date.now();
  if (!forceRefresh) {
    const cached = publicStreamCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached;
    }
  }

  const invidiousOrigins = await getInvidiousOrigins(ua);
  const sources = [
    ...PIPED_INSTANCES.map((origin) => ({ kind: 'piped' as const, origin })),
    ...invidiousOrigins.slice(0, 4).map((origin) => ({ kind: 'invidious' as const, origin })),
  ];

  // Fetch candidates from public instances concurrently
  const resolvedResponses = await Promise.allSettled(
    sources.map(async (src) => {
      const endpoint =
        src.kind === 'piped'
          ? `${src.origin}/streams/${videoId}`
          : `${src.origin}/api/v1/videos/${videoId}?local=true`;
      const r = await fetch(endpoint, {
        signal: AbortSignal.timeout(5000),
        headers: { 'User-Agent': ua, Accept: 'application/json' },
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = (await r.json()) as Record<string, unknown>;
      if (data.error) throw new Error(String(data.error));

      const candidates: PublicStreamCandidate[] = [];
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
            const h = Number(s.height || 360);
            candidates.push({
              url,
              mimeType: mime.split(';')[0] || 'video/mp4',
              contentLength: Number(s.contentLength || 0) || 0,
              score: 500 + (/mp4/i.test(mime) ? 100 : 0) + (h <= 720 ? 50 : 0),
            });
          }
        } else {
          for (const s of videoStreams) {
            if (s.videoOnly === true) continue;
            const url = typeof s.url === 'string' ? s.url : '';
            const mime = typeof s.mimeType === 'string' ? s.mimeType : 'video/mp4';
            if (!url || isDisallowedStreamUrl(url, mime)) continue;
            const h = Number(s.height || 0);
            const fitsCap = h <= maxVideoHeight ? 2000 : 0;
            const isMp4 = /mp4/i.test(mime) ? 500 : 0;
            candidates.push({
              url,
              mimeType: mime.split(';')[0] || 'video/mp4',
              contentLength: Number(s.contentLength || 0) || 0,
              score: fitsCap + isMp4 + Math.min(1080, h),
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

        const normalizeInvUrl = (u: string) =>
          u.startsWith('/') ? `${src.origin}${u}` : u;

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

      candidates.sort((a, b) => b.score - a.score);
      return {
        sourceLabel: src.kind === 'piped' ? 'piped-serverless' : 'invidious-serverless',
        title,
        author,
        candidates,
      };
    })
  );

  for (const res of resolvedResponses) {
    if (res.status !== 'fulfilled' || res.value.candidates.length === 0) continue;
    const { sourceLabel, title, author, candidates } = res.value;
    for (const cand of candidates.slice(0, 4)) {
      const probed = await probePlayableStreamUrl(cand.url, ua, cand.contentLength);
      if (!probed) continue;
      const entry: CachedPublicStream = {
        streamUrl: cand.url,
        mimeType: probed.contentType || cand.mimeType,
        totalBytes: probed.totalBytes,
        title,
        author,
        source: sourceLabel,
        expiresAt: Date.now() + 4 * 60_000,
      };
      publicStreamCache.set(cacheKey, entry);
      if (publicStreamCache.size > 40) {
        const firstKey = publicStreamCache.keys().next().value;
        if (firstKey) publicStreamCache.delete(firstKey);
      }
      return entry;
    }
  }

  return null;
}

async function fetchUrlBytesWithCap(params: {
  url: string;
  ua: string;
  rangeStart: number | null;
  rangeEnd: number | null;
}): Promise<Buffer> {
  const { url, ua, rangeStart, rangeEnd } = params;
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
    signal: AbortSignal.timeout(45000),
    headers,
  });
  if (!r.ok && r.status !== 206) {
    throw new Error(`HTTP ${r.status} ao baixar stream público.`);
  }
  const ab = await r.arrayBuffer();
  if (ab.byteLength > MAX_SINGLE_RESPONSE_BYTES + 512_000) {
    throw new Error('Arquivo excede o limite de uma única resposta serverless.');
  }
  return Buffer.from(ab);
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
  const maxVideoHeight = [360, 480, 720, 1080].includes(videoQualityRaw)
    ? videoQualityRaw
    : 720;
  const cookie = typeof body.cookie === 'string' ? body.cookie.trim() : undefined;
  const customTitle = String(body.customFileName || '').trim();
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

  // Fast-path for chunked continuation if a public cookieless stream is already cached
  if (chunkStart !== null) {
    const cachedPublic = publicStreamCache.get(`${videoId}:${format}:${maxVideoHeight}`);
    if (cachedPublic && cachedPublic.expiresAt > Date.now()) {
      try {
        const chunkBuf = await fetchUrlBytesWithCap({
          url: cachedPublic.streamUrl,
          ua: REAL_BROWSER_USER_AGENTS[0],
          rangeStart: chunkStart,
          rangeEnd: chunkEnd,
        });
        if (chunkBuf.byteLength > 0) {
          const finalTitle = customTitle || cachedPublic.title;
          const cleanBase =
            finalTitle
              .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 110) || `YouTube_${videoId}`;
          const outFileName = `${cleanBase}.${format}`;
          const asciiOut = safeAsciiFilename(outFileName, `YouTube_${videoId}.${format}`);
          res.setHeader('Content-Type', cachedPublic.mimeType);
          res.setHeader('Content-Length', String(chunkBuf.byteLength));
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${asciiOut}"; filename*=UTF-8''${encodeURIComponent(outFileName)}`
          );
          res.setHeader('X-Video-Title', encodeURIComponent(finalTitle));
          res.setHeader('X-Video-Author', encodeURIComponent(cachedPublic.author));
          res.setHeader('X-Download-Source', cachedPublic.source);
          if (format === 'mp3') {
            res.setHeader('X-Needs-Client-Mp3-Encode', '1');
          }
          res.setHeader('Cache-Control', 'no-store');
          res.statusCode = 200;
          res.end(chunkBuf);
          return;
        }
      } catch {
        publicStreamCache.delete(`${videoId}:${format}:${maxVideoHeight}`);
      }
    }
  }

  try {
    const [mod, poProvider] = await Promise.all([
      import('@distube/ytdl-core'),
      getCachedPoTokenProvider(),
    ]);
    const YtdlCtor =
      mod.Ytdl ?? (mod as unknown as { default?: { Ytdl?: typeof mod.Ytdl } }).default?.Ytdl;
    const Client =
      mod.Client ?? (mod as unknown as { default?: { Client?: typeof mod.Client } }).default?.Client;

    if (!YtdlCtor) {
      throw new Error('Biblioteca ytdl-core indisponível no runtime serverless.');
    }

    const clientProfiles = Client
      ? [
          undefined,
          [Client.WebEmbedded, Client.Tv, Client.Mweb, Client.WebMusic],
          [Client.Tv, Client.Mweb, Client.VisionOS],
        ]
      : [undefined];

    let info: import('@distube/ytdl-core').VideoInfo | null = null;
    let activeYtdl: InstanceType<typeof YtdlCtor> | null = null;
    let lastErr: unknown = null;

    let effectiveCookie = parseYtdlCookie(cookie);

    for (let attempt = 0; attempt < clientProfiles.length; attempt++) {
      const ua = REAL_BROWSER_USER_AGENTS[attempt % REAL_BROWSER_USER_AGENTS.length];
      try {
        const ytdl = new YtdlCtor({
          fetch: createPatchedFetch(ua),
          timeoutMs: 22000,
          ...(poProvider ? { getPoToken: poProvider } : {}),
          ...(effectiveCookie ? { cookie: effectiveCookie } : {}),
          ...(clientProfiles[attempt] ? { clients: clientProfiles[attempt] } : {}),
        });
        const candidate = await ytdl.getInfo(canonicalUrl);
        if (candidate?.formats?.length) {
          info = candidate;
          activeYtdl = ytdl;
          break;
        }
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err || '');
        if (/sapisid|signed out|cookie/i.test(msg) && effectiveCookie) {
          effectiveCookie = undefined;
          attempt -= 1;
          continue;
        }
        const code = String((err as { code?: unknown })?.code || '').toUpperCase();
        if (code === 'PRIVATE' || code === 'AGE_RESTRICTED' || code === 'NOT_FOUND') {
          break;
        }
      }
    }

    // Primary succeeded: download via ytdl-core
    if (info && activeYtdl) {
      const formats = info.formats.filter((f) => Boolean(f.url));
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
              .sort((a, b) => (b.height || 0) - (a.height || 0))[0] ||
            formats
              .filter(
                (f) =>
                  f.hasVideo && /mp4/i.test(f.mimeType || '') && (f.height || 0) <= maxVideoHeight
              )
              .sort((a, b) => (b.height || 0) - (a.height || 0))[0];

      if (chosen?.url) {
        const title = customTitle || info.videoDetails.title || `YouTube_${videoId}`;
        const author = info.videoDetails.author?.name || 'YouTube';
        const rawMime = (chosen.mimeType || (format === 'mp3' ? 'audio/mp4' : 'video/mp4')).split(
          ';'
        )[0];
        const cleanBase =
          title
            .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 110) || `YouTube_${videoId}`;
        const outFileName = `${cleanBase}.${format}`;
        let totalBytes = Number(chosen.contentLength || 0);
        if (!totalBytes && chunkStart === null) {
          try {
            const headRes = await fetch(chosen.url, {
              method: 'HEAD',
              signal: AbortSignal.timeout(4000),
              headers: { 'User-Agent': REAL_BROWSER_USER_AGENTS[0] },
            });
            const cl = Number(headRes.headers.get('content-length') || 0);
            if (Number.isFinite(cl) && cl > 0) totalBytes = cl;
          } catch {
            // ignore HEAD failure
          }
        }

        if (chunkStart === null && totalBytes > MAX_SINGLE_RESPONSE_BYTES) {
          sendJson(res, 200, {
            mode: 'chunked',
            totalBytes,
            chunkSize: CHUNK_SIZE_BYTES,
            mimeType: rawMime,
            fileName: outFileName,
            title,
            author,
            needsClientMp3Encode: format === 'mp3',
            source: poProvider ? 'ytdl-core-potoken' : 'ytdl-core-serverless',
          });
          return;
        }

        const rangeOpt =
          chunkStart !== null
            ? {
                start: chunkStart,
                end:
                  chunkEnd !== null && chunkEnd >= chunkStart
                    ? Math.min(chunkEnd, chunkStart + CHUNK_SIZE_BYTES - 1)
                    : chunkStart + CHUNK_SIZE_BYTES - 1,
              }
            : undefined;

        try {
          const buf = await new Promise<Buffer>((resolve, reject) => {
            const stream = activeYtdl!.download(info!, {
              format: chosen,
              ...(rangeOpt ? { range: rangeOpt } : {}),
            });
            const chunks: Buffer[] = [];
            let received = 0;
            const timer = setTimeout(() => {
              stream.destroy(new Error('Tempo limite excedido ao baixar o stream do YouTube.'));
            }, 45000);

            stream.on('data', (chunk: Buffer | Uint8Array) => {
              const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              received += b.byteLength;
              if (received > MAX_SINGLE_RESPONSE_BYTES + 512_000) {
                clearTimeout(timer);
                stream.destroy(
                  new Error('Arquivo excede o limite de uma única resposta serverless.')
                );
                return;
              }
              chunks.push(b);
            });
            stream.on('end', () => {
              clearTimeout(timer);
              resolve(Buffer.concat(chunks));
            });
            stream.on('error', (err) => {
              clearTimeout(timer);
              reject(err);
            });
          });

          if (buf.byteLength > 0) {
            const asciiOut = safeAsciiFilename(outFileName, `YouTube_${videoId}.${format}`);
            res.setHeader('Content-Type', rawMime);
            res.setHeader('Content-Length', String(buf.byteLength));
            res.setHeader(
              'Content-Disposition',
              `attachment; filename="${asciiOut}"; filename*=UTF-8''${encodeURIComponent(outFileName)}`
            );
            res.setHeader('X-Video-Title', encodeURIComponent(title));
            res.setHeader('X-Video-Author', encodeURIComponent(author));
            res.setHeader(
              'X-Download-Source',
              poProvider ? 'ytdl-core-potoken' : 'ytdl-core-serverless'
            );
            if (format === 'mp3') {
              res.setHeader('X-Needs-Client-Mp3-Encode', '1');
            }
            res.setHeader('Cache-Control', 'no-store');
            res.statusCode = 200;
            res.end(buf);
            return;
          }
        } catch (dlErr) {
          lastErr = dlErr;
        }
      }
    }

    // Cookieless fallback via Piped / Invidious public instances (when not strictly PRIVATE / AGE_RESTRICTED / NOT_FOUND)
    const terminalCode = String((lastErr as { code?: unknown })?.code || '').toUpperCase();
    if (
      terminalCode !== 'PRIVATE' &&
      terminalCode !== 'AGE_RESTRICTED' &&
      terminalCode !== 'NOT_FOUND'
    ) {
      const publicStream = await resolveCookielessPublicStream({
        videoId,
        format,
        maxVideoHeight,
        ua: REAL_BROWSER_USER_AGENTS[0],
        forceRefresh: chunkStart === null,
      });

      if (publicStream) {
        const finalTitle = customTitle || publicStream.title || `YouTube_${videoId}`;
        const cleanBase =
          finalTitle
            .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 110) || `YouTube_${videoId}`;
        const outFileName = `${cleanBase}.${format}`;

        if (chunkStart === null && publicStream.totalBytes > MAX_SINGLE_RESPONSE_BYTES) {
          sendJson(res, 200, {
            mode: 'chunked',
            totalBytes: publicStream.totalBytes,
            chunkSize: CHUNK_SIZE_BYTES,
            mimeType: publicStream.mimeType,
            fileName: outFileName,
            title: finalTitle,
            author: publicStream.author,
            needsClientMp3Encode: format === 'mp3',
            source: publicStream.source,
          });
          return;
        }

        try {
          const buf = await fetchUrlBytesWithCap({
            url: publicStream.streamUrl,
            ua: REAL_BROWSER_USER_AGENTS[0],
            rangeStart: chunkStart,
            rangeEnd: chunkEnd,
          });
          if (buf.byteLength > 0) {
            const asciiOut = safeAsciiFilename(outFileName, `YouTube_${videoId}.${format}`);
            res.setHeader('Content-Type', publicStream.mimeType);
            res.setHeader('Content-Length', String(buf.byteLength));
            res.setHeader(
              'Content-Disposition',
              `attachment; filename="${asciiOut}"; filename*=UTF-8''${encodeURIComponent(outFileName)}`
            );
            res.setHeader('X-Video-Title', encodeURIComponent(finalTitle));
            res.setHeader('X-Video-Author', encodeURIComponent(publicStream.author));
            res.setHeader('X-Download-Source', publicStream.source);
            if (format === 'mp3') {
              res.setHeader('X-Needs-Client-Mp3-Encode', '1');
            }
            res.setHeader('Cache-Control', 'no-store');
            res.statusCode = 200;
            res.end(buf);
            return;
          }
        } catch {
          // Fall through to structured error response so browser client fallback can also try
        }
      }
    }

    const errCode = String((lastErr as { code?: unknown })?.code || 'BOT_CHECK').toUpperCase();
    const errMsg = lastErr instanceof Error ? lastErr.message : 'Falha ao extrair stream do YouTube.';
    const status = errCode === 'NOT_FOUND' ? 404 : errCode === 'BOT_CHECK' ? 429 : 502;
    sendJson(res, status, {
      error:
        errCode === 'BOT_CHECK'
          ? 'O YouTube aplicou verificação anti-bot no IP serverless. Abra "Opções avançadas" e cole um cookie do YouTube, ou tente novamente em instantes.'
          : errMsg,
      errorCode: errCode,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro interno ao baixar vídeo do YouTube.';
    sendJson(res, 500, {
      error: msg,
      errorCode: 'SERVERLESS_ERROR',
    });
  }
}
