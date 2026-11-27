import type { IncomingMessage, ServerResponse } from 'node:http';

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

// Stay safely under Vercel's 4.5 MB single serverless response body limit
const MAX_SINGLE_RESPONSE_BYTES = 3_600_000;
const CHUNK_SIZE_BYTES = 3_000_000;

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

  try {
    const mod = await import('@distube/ytdl-core');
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
          [Client.Tv, Client.Mweb],
        ]
      : [undefined];

    let info: import('@distube/ytdl-core').VideoInfo | null = null;
    let activeYtdl: InstanceType<typeof YtdlCtor> | null = null;
    let lastErr: unknown = null;

    const parseYtdlCookie = (raw?: string): string | undefined => {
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
    };

    let effectiveCookie = parseYtdlCookie(cookie);

    for (let attempt = 0; attempt < clientProfiles.length; attempt++) {
      const ua = REAL_BROWSER_USER_AGENTS[attempt % REAL_BROWSER_USER_AGENTS.length];
      try {
        const ytdl = new YtdlCtor({
          fetch: createPatchedFetch(ua),
          timeoutMs: 22000,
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
        if (code === 'PRIVATE' || code === 'AGE_RESTRICTED') {
          break;
        }
      }
    }

    if (!info || !activeYtdl) {
      const errCode = String((lastErr as { code?: unknown })?.code || 'BOT_CHECK').toUpperCase();
      const errMsg = lastErr instanceof Error ? lastErr.message : 'Falha ao extrair stream do YouTube.';
      const status =
        errCode === 'NOT_FOUND' ? 404 : errCode === 'BOT_CHECK' ? 429 : 502;
      sendJson(res, status, {
        error:
          errCode === 'BOT_CHECK'
            ? 'O YouTube aplicou verificação anti-bot no IP serverless. Abra "Opções avançadas" e cole um cookie do YouTube, ou tente novamente em instantes.'
            : errMsg,
        errorCode: errCode,
      });
      return;
    }

    // Select best browser-decodable audio format (MP4/AAC preferred for universal AudioContext decoding) or combined MP4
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
            .filter((f) => f.hasVideo && /mp4/i.test(f.mimeType || '') && (f.height || 0) <= maxVideoHeight)
            .sort((a, b) => (b.height || 0) - (a.height || 0))[0];

    if (!chosen?.url) {
      sendJson(res, 502, {
        error: 'Nenhum stream de mídia compatível encontrado para este vídeo.',
        errorCode: 'NO_COMPATIBLE_FORMAT',
      });
      return;
    }

    const title = customTitle || info.videoDetails.title || `YouTube_${videoId}`;
    const author = info.videoDetails.author?.name || 'YouTube';
    const rawMime = (chosen.mimeType || (format === 'mp3' ? 'audio/mp4' : 'video/mp4')).split(';')[0];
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

    // If caller didn't request a specific byte range and file exceeds Vercel's safe response size,
    // return chunked-download metadata so the client fetches 3 MB slices cleanly without hitting 413.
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
        source: 'ytdl-core-serverless',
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
          stream.destroy(new Error('Arquivo excede o limite de uma única resposta serverless.'));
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

    if (buf.byteLength === 0) {
      sendJson(res, 502, {
        error: 'O YouTube retornou um stream vazio.',
        errorCode: 'EMPTY_STREAM',
      });
      return;
    }

    const asciiOut = safeAsciiFilename(outFileName, `YouTube_${videoId}.${format}`);

    res.setHeader('Content-Type', rawMime);
    res.setHeader('Content-Length', String(buf.byteLength));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiOut}"; filename*=UTF-8''${encodeURIComponent(outFileName)}`
    );
    res.setHeader('X-Video-Title', encodeURIComponent(title));
    res.setHeader('X-Video-Author', encodeURIComponent(author));
    res.setHeader('X-Download-Source', 'ytdl-core-serverless');
    if (format === 'mp3') {
      res.setHeader('X-Needs-Client-Mp3-Encode', '1');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 200;
    res.end(buf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro interno ao baixar vídeo do YouTube.';
    sendJson(res, 500, {
      error: msg,
      errorCode: 'SERVERLESS_ERROR',
    });
  }
}
