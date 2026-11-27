import type { IncomingMessage, ServerResponse } from 'node:http';

type VercelRequest = IncomingMessage & {
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Método não permitido. Use POST.' });
    return;
  }

  const body = await readJsonBody(req);
  const rawUrl = String(body.url || '').trim();
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) {
    sendJson(res, 400, { error: 'Link do YouTube inválido.', ok: false });
    return;
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

  try {
    const watchRes = await fetch(canonicalUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(7500),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+999',
      },
    });

    if (!watchRes.ok || !watchRes.body) {
      sendJson(res, 200, {
        ok: false,
        httpStatus: watchRes.status,
        title: null,
      });
      return;
    }

    const reader = watchRes.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let collected = '';
    let totalBytes = 0;
    const maxBytes = 1_400_000;
    try {
      while (totalBytes < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          collected += decoder.decode(value, { stream: true });
          if (/<\/title>/i.test(collected)) {
            void reader.cancel().catch(() => {});
            break;
          }
        }
      }
      collected += decoder.decode();
    } finally {
      reader.releaseLock();
    }

    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(collected);
    const ogMatch =
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(collected) ||
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(collected);
    const rawTitle =
      (ogMatch?.[1] || titleMatch?.[1] || '').replace(/\s+/g, ' ').trim() || null;
    const isGenericShell =
      !rawTitle || /^-?\s*youtube$/i.test(rawTitle);
    const isBotShell =
      isGenericShell && /sign in to confirm|not a bot|consent\.youtube/i.test(collected);

    sendJson(res, 200, {
      ok: Boolean(rawTitle) && !isGenericShell,
      httpStatus: watchRes.status,
      title: isGenericShell ? null : rawTitle,
      botShell: isBotShell,
    });
  } catch {
    sendJson(res, 200, {
      ok: false,
      httpStatus: null,
      title: null,
    });
  }
}
