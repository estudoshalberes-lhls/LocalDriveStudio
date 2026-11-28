import type { IncomingMessage, ServerResponse } from 'node:http';

type VercelRequest = IncomingMessage & {
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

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

const INVIDIOUS_INSTANCES = [
  'https://invidious.nerdvpn.de',
  'https://inv.nadeko.net',
  'https://invidious.protokolla.fi',
] as const;

const INNERTUBE_INFO_CLIENTS = [
  {
    id: 'IOS',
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
    id: 'ANDROID_VR',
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
] as const;

interface ResolvedInfo {
  title: string;
  author: string;
  thumbnailUrl: string;
  durationSeconds: number;
  metadataSource: 'ytdl-core' | 'invidious' | 'oembed';
  metadataProvider: string;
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

async function fetchInnerTubeInfo(videoId: string): Promise<ResolvedInfo> {
  const defaultThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  return await Promise.any(
    INNERTUBE_INFO_CLIENTS.map(async (client) => {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        signal: AbortSignal.timeout(3000),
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        videoDetails?: {
          title?: string;
          author?: string;
          lengthSeconds?: string;
          thumbnail?: { thumbnails?: { url?: string }[] };
        };
      };
      const title = data.videoDetails?.title?.trim();
      if (!title) throw new Error('Empty title');
      const thumbs = data.videoDetails?.thumbnail?.thumbnails;
      const thumbCandidate =
        Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined;
      return {
        title,
        author: data.videoDetails?.author?.trim() || 'YouTube',
        thumbnailUrl:
          thumbCandidate && thumbCandidate.startsWith('https://') ? thumbCandidate : defaultThumb,
        durationSeconds: Math.max(0, Math.round(Number(data.videoDetails?.lengthSeconds || 0) || 0)),
        metadataSource: 'ytdl-core' as const,
        metadataProvider: `InnerTube ${client.id} (Rápido)`,
      };
    })
  );
}

async function fetchPipedInvidiousInfo(videoId: string): Promise<ResolvedInfo> {
  const defaultThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const candidates = [
    ...PIPED_INSTANCES.map((origin) => ({ kind: 'piped' as const, origin })),
    ...INVIDIOUS_INSTANCES.map((origin) => ({ kind: 'invidious' as const, origin })),
  ];

  return await Promise.any(
    candidates.map(async (cand) => {
      const endpoint =
        cand.kind === 'piped'
          ? `${cand.origin}/streams/${videoId}`
          : `${cand.origin}/api/v1/videos/${videoId}?fields=title,author,lengthSeconds,videoThumbnails`;
      const r = await fetch(endpoint, {
        signal: AbortSignal.timeout(3500),
        headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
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
      const thumb =
        data.thumbnailUrl && data.thumbnailUrl.startsWith('https://')
          ? data.thumbnailUrl
          : data.videoThumbnails?.[0]?.url && data.videoThumbnails[0].url.startsWith('https://')
            ? data.videoThumbnails[0].url
            : defaultThumb;
      const rawLen = typeof data.duration === 'number' ? data.duration : data.lengthSeconds;
      return {
        title: data.title.trim(),
        author: (data.uploader || data.author || 'YouTube').trim(),
        thumbnailUrl: thumb,
        durationSeconds: typeof rawLen === 'number' && rawLen > 0 ? Math.round(rawLen) : 0,
        metadataSource: 'invidious' as const,
        metadataProvider: cand.kind === 'piped' ? 'Piped Public API' : 'Invidious Public API',
      };
    })
  );
}

async function fetchOembedInfo(
  videoId: string,
  canonicalUrl: string
): Promise<{ info: ResolvedInfo | null; notFound: boolean }> {
  const defaultThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  let notFound = false;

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
        signal: AbortSignal.timeout(3200),
        headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' },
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
          return {
            info: {
              title: data.title.trim(),
              author: data.author_name?.trim() || 'YouTube',
              thumbnailUrl:
                data.thumbnail_url && data.thumbnail_url.startsWith('https://')
                  ? data.thumbnail_url
                  : defaultThumb,
              durationSeconds: 0,
              metadataSource: ep.source,
              metadataProvider: ep.label,
            },
            notFound: false,
          };
        }
      }
    } catch {
      // try next
    }
  }
  return { info: null, notFound };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido. Use POST.' });
    return;
  }

  const body = await readJsonBody(req);
  const rawUrl = String(body.url || '').trim();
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
  let resolved: ResolvedInfo | null = null;
  let notFound = false;

  try {
    const racers =
      strategy === 'invidious'
        ? [fetchPipedInvidiousInfo(videoId)]
        : [fetchInnerTubeInfo(videoId), fetchPipedInvidiousInfo(videoId)];
    resolved = await Promise.race([
      Promise.any(racers),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('info timeout')), 3800)),
    ]);
  } catch {
    // Fall through to fast oEmbed
  }

  if (!resolved) {
    const oembedResult = await fetchOembedInfo(videoId, canonicalUrl);
    resolved = oembedResult.info;
    notFound = oembedResult.notFound;
  }

  if (!resolved && notFound) {
    sendJson(res, 404, {
      error: 'Vídeo não encontrado ou privado no YouTube (HTTP 404). Verifique o link.',
      errorCode: 'NOT_FOUND',
    });
    return;
  }

  const title = resolved?.title || `YouTube_${videoId}`;
  const author = resolved?.author || 'YouTube';
  const thumbnailUrl = resolved?.thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const durationSeconds = resolved?.durationSeconds || 0;
  const metadataSource = resolved?.metadataSource || 'oembed';
  const metadataProvider = resolved?.metadataProvider || 'YouTube Fallback';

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
