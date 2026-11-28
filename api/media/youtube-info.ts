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

let cachedPoToken: { token: string; expiresAt: number } | null = null;
let cachedInvidiousList: { origins: string[]; expiresAt: number } | null = null;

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
    // Optional anti-bot helper; fall back gracefully if unavailable in serverless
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
    // use defaults
  }
  const result = Array.from(origins);
  cachedInvidiousList = { origins: result, expiresAt: now + 10 * 60_000 };
  return result;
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
    const res = await fetch(input, { ...init, headers });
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

function normalizeCookieForYtdl(rawCookie?: string): string | undefined {
  const trimmed = (rawCookie || '').trim();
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
      if (cols[5].trim() && cols[6].trim() && (domain.includes('youtube.com') || domain.includes('google.com'))) {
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
  if (!pairs.get('SAPISID') && !pairs.get('__Secure-3PAPISID') && !pairs.get('__Secure-1PAPISID')) {
    return undefined;
  }
  return Array.from(pairs.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido. Use POST.' });
    return;
  }

  const body = await readJsonBody(req);
  const rawUrl = String(body.url || '').trim();
  const cookie = typeof body.cookie === 'string' ? body.cookie.trim() : undefined;
  const strategy = String(body.metadataStrategy || 'auto').toLowerCase().trim();
  const videoId = extractYouTubeVideoId(rawUrl);

  if (!videoId) {
    sendJson(res, 400, {
      error: 'Link do YouTube inválido. Cole um link do tipo youtube.com/watch?v=... ou youtu.be/...',
      errorCode: 'INVALID_URL',
    });
    return;
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const ua = REAL_BROWSER_USER_AGENTS[0];
  let title = `YouTube_${videoId}`;
  let author = 'YouTube';
  let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  let durationSeconds = 0;
  let found = false;
  let metadataSource: 'ytdl-core' | 'invidious' | 'oembed' = 'ytdl-core';
  let metadataProvider = 'ytdl-core (Serverless)';
  let notFound = false;

  // 1. Primary @distube/ytdl-core with PO token unless user explicitly selected invidious
  const safeYtdlCookie = normalizeCookieForYtdl(cookie);
  if (strategy !== 'invidious') {
    try {
      const [mod, poProvider] = await Promise.all([
        import('@distube/ytdl-core'),
        getCachedPoTokenProvider(),
      ]);
      const YtdlCtor =
        mod.Ytdl ?? (mod as unknown as { default?: { Ytdl?: typeof mod.Ytdl } }).default?.Ytdl;
      if (YtdlCtor) {
        const ytdl = new YtdlCtor({
          fetch: createPatchedFetch(ua),
          timeoutMs: 18000,
          ...(poProvider ? { getPoToken: poProvider } : {}),
          ...(safeYtdlCookie ? { cookie: safeYtdlCookie } : {}),
        });
        const info = await ytdl.getInfo(canonicalUrl);
        if (info?.videoDetails?.title) {
          title = info.videoDetails.title;
          author = info.videoDetails.author?.name || author;
          const len = Number(info.videoDetails.lengthSeconds || 0);
          if (Number.isFinite(len) && len > 0) durationSeconds = Math.round(len);
          const thumbs = info.videoDetails.thumbnails;
          if (Array.isArray(thumbs) && thumbs.length > 0) {
            thumbnailUrl = thumbs[thumbs.length - 1]?.url || thumbnailUrl;
          }
          found = true;
          metadataSource = 'ytdl-core';
          metadataProvider = poProvider ? 'ytdl-core + PO Token' : 'ytdl-core (Serverless)';
        }
      }
    } catch (err) {
      const code = String((err as { code?: unknown })?.code || '');
      if (code === 'NOT_FOUND') notFound = true;
    }
  }

  // 2. Concurrent Piped + Invidious public API fallback
  if (!found) {
    try {
      const invidiousOrigins = await getInvidiousOrigins(ua);
      const candidates = [
        ...PIPED_INSTANCES.map((origin) => ({ kind: 'piped' as const, origin })),
        ...invidiousOrigins.slice(0, 4).map((origin) => ({ kind: 'invidious' as const, origin })),
      ];

      const resolved = await Promise.any(
        candidates.map(async (cand) => {
          const endpoint =
            cand.kind === 'piped'
              ? `${cand.origin}/streams/${videoId}`
              : `${cand.origin}/api/v1/videos/${videoId}?fields=title,author,lengthSeconds,videoThumbnails`;
          const r = await fetch(endpoint, {
            signal: AbortSignal.timeout(4500),
            headers: { 'User-Agent': ua, Accept: 'application/json' },
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = (await r.json()) as {
            title?: string;
            uploader?: string;
            author?: string;
            duration?: number;
            lengthSeconds?: number;
            thumbnailUrl?: string;
            videoThumbnails?: { url?: string }[];
            error?: string;
          };
          if (data.error || !data.title) throw new Error('Empty metadata');
          const resolvedThumb =
            data.thumbnailUrl && data.thumbnailUrl.startsWith('https://')
              ? data.thumbnailUrl
              : data.videoThumbnails?.[0]?.url && data.videoThumbnails[0].url.startsWith('https://')
                ? data.videoThumbnails[0].url
                : undefined;
          const rawLen = typeof data.duration === 'number' ? data.duration : data.lengthSeconds;
          return {
            title: data.title.trim(),
            author: (data.uploader || data.author || 'YouTube').trim(),
            duration: typeof rawLen === 'number' && rawLen > 0 ? Math.round(rawLen) : 0,
            thumb: resolvedThumb,
            provider: cand.kind === 'piped' ? 'Piped Public API' : 'Invidious Public API',
          };
        })
      );

      title = resolved.title;
      author = resolved.author || author;
      if (resolved.duration > 0) durationSeconds = resolved.duration;
      if (resolved.thumb) thumbnailUrl = resolved.thumb;
      found = true;
      notFound = false;
      metadataSource = 'invidious';
      metadataProvider = resolved.provider;
    } catch {
      // continue to oEmbed / Noembed
    }
  }

  // 3. YouTube oEmbed + Noembed fallback
  if (!found) {
    for (const ep of [
      {
        url: `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
        source: 'oembed' as const,
        label: 'YouTube oEmbed',
      },
      {
        url: `https://noembed.com/embed?url=${encodeURIComponent(canonicalUrl)}`,
        source: 'invidious' as const,
        label: 'Noembed Public API',
      },
    ]) {
      try {
        const r = await fetch(ep.url, {
          signal: AbortSignal.timeout(4500),
          headers: { 'User-Agent': ua, Accept: 'application/json' },
        });
        if (r.status === 404 || r.status === 400) {
          notFound = true;
          continue;
        }
        if (r.ok) {
          const data = (await r.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
            error?: string;
          };
          if (!data.error && data.title) {
            title = data.title;
            if (data.author_name) author = data.author_name;
            if (data.thumbnail_url && data.thumbnail_url.startsWith('https://')) {
              thumbnailUrl = data.thumbnail_url;
            }
            found = true;
            notFound = false;
            metadataSource = ep.source;
            metadataProvider = ep.label;
            break;
          }
        }
      } catch {
        // continue
      }
    }
  }

  if (!found && notFound) {
    sendJson(res, 404, {
      error: 'Vídeo não encontrado ou privado no YouTube (HTTP 404). Verifique o link.',
      errorCode: 'NOT_FOUND',
    });
    return;
  }

  const suggestedFileName =
    title
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 110) || `YouTube_${videoId}`;

  sendJson(res, 200, {
    videoId,
    canonicalUrl,
    title,
    author,
    thumbnailUrl,
    durationSeconds,
    suggestedFileName,
    metadataSource,
    metadataProvider,
  });
}
