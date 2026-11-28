import type { ConversionOption, ServerCapabilities } from '../types/files';
import {
  decodeMediaAudioBuffer,
  encodeAudioBufferToMp3Blob,
} from './audioTools';

const MEDIA_API_BASE_STORAGE_KEY = 'localdrive_media_api_base';

export function getMediaApiBaseUrl(): string {
  try {
    const raw = window.localStorage.getItem(MEDIA_API_BASE_STORAGE_KEY) || '';
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
    return '';
  } catch {
    return '';
  }
}

export function setMediaApiBaseUrl(rawUrl: string): void {
  try {
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    if (!trimmed) {
      window.localStorage.removeItem(MEDIA_API_BASE_STORAGE_KEY);
      return;
    }
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      window.localStorage.setItem(MEDIA_API_BASE_STORAGE_KEY, parsed.origin);
    }
  } catch {
    // ignore invalid URL while user is typing
  }
}

let cachedCapabilities: ServerCapabilities | null = null;
let capabilitiesPromise: Promise<ServerCapabilities | null> | null = null;

export async function fetchServerCapabilities(
  force = false
): Promise<ServerCapabilities | null> {
  if (!force && cachedCapabilities) return cachedCapabilities;
  if (!force && capabilitiesPromise) return capabilitiesPromise;

  capabilitiesPromise = fetch('/api/capabilities')
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as ServerCapabilities;
      cachedCapabilities = data;
      return data;
    })
    .catch(() => null)
    .finally(() => {
      capabilitiesPromise = null;
    });

  return capabilitiesPromise;
}

export function getAvailableConversionsForExt(
  rawExt: string,
  caps: ServerCapabilities | null
): ConversionOption[] {
  const ext = rawExt.toLowerCase().replace(/^\./, '');
  const list: ConversionOption[] = [];

  // Native Node.js converters (always available)
  if (ext === 'md' || ext === 'markdown') {
    list.push({ ext: 'html', label: 'HTML (.html)' });
    list.push({ ext: 'txt', label: 'Texto (.txt)' });
  } else if (ext === 'html' || ext === 'htm') {
    list.push({ ext: 'md', label: 'Markdown (.md)' });
    list.push({ ext: 'txt', label: 'Texto (.txt)' });
  } else if (ext === 'csv') {
    list.push({ ext: 'xlsx', label: 'Excel (.xlsx)' });
    list.push({ ext: 'json', label: 'JSON (.json)' });
  } else if (ext === 'json') {
    list.push({ ext: 'csv', label: 'CSV (.csv)' });
    list.push({ ext: 'xlsx', label: 'Excel (.xlsx)' });
  } else if (ext === 'xlsx' || ext === 'xls' || ext === 'ods') {
    list.push({ ext: 'csv', label: 'CSV (.csv)' });
    list.push({ ext: 'json', label: 'JSON (.json)' });
    list.push({ ext: 'html', label: 'HTML (.html)' });
  } else if (ext === 'docx') {
    list.push({ ext: 'html', label: 'HTML (.html)' });
    list.push({ ext: 'md', label: 'Markdown (.md)' });
    list.push({ ext: 'txt', label: 'Texto (.txt)' });
  }

  // Native Sharp image conversions
  const imageExts = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'tiff'];
  if ((caps?.sharp ?? true) && imageExts.includes(ext)) {
    const targets: { ext: string; label: string }[] = [
      { ext: 'webp', label: 'WebP (.webp)' },
      { ext: 'jpg', label: 'JPEG (.jpg)' },
      { ext: 'png', label: 'PNG (.png)' },
      { ext: 'avif', label: 'AVIF (.avif)' },
    ];
    for (const t of targets) {
      if (t.ext !== ext && !(ext === 'jpeg' && t.ext === 'jpg')) {
        list.push(t);
      }
    }
  }

  // Optional LibreOffice / Pandoc host converters
  if (
    caps &&
    (caps.libreoffice || caps.pandoc) &&
    ['docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'txt', 'html'].includes(ext)
  ) {
    if (caps.libreoffice && ext !== 'pdf') {
      list.push({ ext: 'pdf', label: 'PDF (.pdf)' });
    }
    if (
      (caps.libreoffice || caps.pandoc) &&
      ext !== 'docx' &&
      ['doc', 'odt', 'rtf', 'html', 'txt'].includes(ext)
    ) {
      list.push({ ext: 'docx', label: 'Word (.docx)' });
    }
    if ((caps.libreoffice || caps.pandoc) && ext !== 'html') {
      list.push({ ext: 'html', label: 'HTML (.html)' });
    }
    if ((caps.libreoffice || caps.pandoc) && ext !== 'txt') {
      list.push({ ext: 'txt', label: 'Texto (.txt)' });
    }
  }

  // Optional FFmpeg host converters
  const allFfmpegVideoExts = [
    'mp4',
    'm4v',
    'webm',
    'mov',
    'avi',
    'mkv',
    'ogg',
    'ogv',
    'flv',
    'f4v',
    'wmv',
    'asf',
    'ts',
    'mts',
    'm2ts',
    'vob',
    'mpg',
    'mpeg',
    '3gp',
    '3g2',
    'divx',
    'rmvb',
    'rm',
    'wtv',
    'mxf',
  ];
  const allFfmpegAudioExts = ['mp3', 'wav', 'm4a', 'flac', 'aac'];
  if (
    caps?.ffmpeg &&
    (allFfmpegVideoExts.includes(ext) || allFfmpegAudioExts.includes(ext))
  ) {
    const mediaTargets = allFfmpegVideoExts.includes(ext)
      ? ['mp4', 'webm', 'mp3', 'wav']
      : ['mp3', 'wav'];
    for (const t of mediaTargets) {
      if (t !== ext) {
        list.push({ ext: t, label: `${t.toUpperCase()} (.${t})` });
      }
    }
  }

  const seen = new Set<string>();
  return list.filter((item) => {
    if (seen.has(item.ext)) return false;
    seen.add(item.ext);
    return true;
  });
}

export interface UniversalVideoStreamResult {
  sessionId: string;
  streamUrl: string;
  width: number;
  height: number;
  duration: number;
  vcodec: string;
  acodec: string;
  mode: 'remux' | 'transcode';
}

export async function requestUniversalVideoStream(
  file: Blob,
  fileName: string,
  signal?: AbortSignal
): Promise<UniversalVideoStreamResult> {
  const apiBase = getMediaApiBaseUrl();
  const formData = new FormData();
  formData.append('file', file, fileName);

  const res = await fetch(`${apiBase}/api/media/video-preview`, {
    method: 'POST',
    body: formData,
    signal,
  });

  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      payload.error || `Erro HTTP ${res.status} ao preparar vídeo no leitor universal.`
    );
  }

  const data = (await res.json()) as UniversalVideoStreamResult;
  if (apiBase && data.streamUrl && data.streamUrl.startsWith('/')) {
    return { ...data, streamUrl: `${apiBase}${data.streamUrl}` };
  }
  return data;
}

export function releaseUniversalVideoStream(sessionId: string): void {
  if (!sessionId) return;
  const apiBase = getMediaApiBaseUrl();
  void fetch(`${apiBase}/api/media/video-preview/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  }).catch(() => {});
}

export function isOptimizableExtension(rawExt: string): boolean {
  const ext = rawExt.toLowerCase().replace(/^\./, '');
  return ['png', 'jpg', 'jpeg', 'webp', 'avif', 'pdf'].includes(ext);
}

function parseFilenameFromDisposition(
  headerValue: string | null,
  fallback: string
): string {
  if (!headerValue) return fallback;
  const utf8Match = headerValue.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      // ignore
    }
  }
  const plainMatch = headerValue.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1] || fallback;
}

export interface ServerConvertJobParams {
  file: Blob;
  fileName: string;
  targetFormat: string;
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
  signal?: AbortSignal;
  onProgress?: (progress: number, detail?: string) => void;
}

export interface ServerConvertResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
}

/**
 * Streams file via multipart/form-data to the async job queue, tracks real SSE progress,
 * supports cancellation, and downloads the binary output stream.
 */
export async function runServerConvertJob({
  file,
  fileName,
  targetFormat,
  quality,
  maxWidth,
  maxHeight,
  signal,
  onProgress,
}: ServerConvertJobParams): Promise<ServerConvertResult> {
  if (file.size > 50 * 1024 * 1024) {
    throw new Error('Arquivo excede o limite de 50 MB para conversão no servidor.');
  }

  onProgress?.(10, 'Enviando arquivo...');

  const formData = new FormData();
  formData.append('file', file, fileName);
  formData.append('targetFormat', targetFormat);
  if (typeof quality === 'number') formData.append('quality', String(quality));
  if (typeof maxWidth === 'number' && maxWidth > 0) {
    formData.append('maxWidth', String(maxWidth));
  }
  if (typeof maxHeight === 'number' && maxHeight > 0) {
    formData.append('maxHeight', String(maxHeight));
  }

  const createRes = await fetch('/api/jobs/convert', {
    method: 'POST',
    body: formData,
    signal,
  });

  if (!createRes.ok) {
    const errPayload = (await createRes.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      errPayload.error || `Erro HTTP ${createRes.status} ao iniciar conversão.`
    );
  }

  const { jobId } = (await createRes.json()) as { jobId: string };
  if (!jobId) {
    throw new Error('Servidor não retornou identificador do trabalho.');
  }

  onProgress?.(20, 'Na fila do servidor...');

  // Wait for completion via Server-Sent Events (SSE)
  await new Promise<void>((resolve, reject) => {
    const source = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
    let settled = false;

    const cleanup = () => {
      source.close();
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      void fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
      }).catch(() => {});
      reject(new DOMException('Operação cancelada pelo usuário.', 'AbortError'));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    source.onmessage = (evt) => {
      if (settled) return;
      try {
        const msg = JSON.parse(evt.data) as {
          status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
          progress?: number;
          detail?: string;
          error?: string;
        };
        if (typeof msg.progress === 'number') {
          onProgress?.(msg.progress, msg.detail);
        }
        if (msg.status === 'done') {
          settled = true;
          cleanup();
          resolve();
        } else if (msg.status === 'cancelled') {
          settled = true;
          cleanup();
          reject(new DOMException('Conversão cancelada.', 'AbortError'));
        } else if (msg.status === 'error') {
          settled = true;
          cleanup();
          reject(new Error(msg.error || 'Falha durante a conversão no servidor.'));
        }
      } catch {
        // Ignore malformed heartbeat
      }
    };

    source.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Conexão de progresso interrompida com o servidor.'));
    };
  });

  onProgress?.(92, 'Baixando resultado...');

  const dlRes = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/download`, {
    signal,
  });
  if (!dlRes.ok) {
    const errPayload = (await dlRes.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      errPayload.error || `Erro HTTP ${dlRes.status} ao baixar arquivo convertido.`
    );
  }

  const outBlob = await dlRes.blob();
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'arquivo';
  const outName = parseFilenameFromDisposition(
    dlRes.headers.get('Content-Disposition'),
    `${baseName}.${targetFormat}`
  );
  const outMime =
    dlRes.headers.get('Content-Type') || outBlob.type || 'application/octet-stream';

  onProgress?.(100, 'Concluído');
  return { blob: outBlob, fileName: outName, mimeType: outMime };
}

export interface OptimizeFileParams {
  file: Blob;
  fileName: string;
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
  targetFormat?: string;
  signal?: AbortSignal;
}

export interface OptimizeFileResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  originalSize: number;
  optimizedSize: number;
}

export async function optimizeFileOnServer({
  file,
  fileName,
  quality = 80,
  maxWidth,
  maxHeight,
  targetFormat,
  signal,
}: OptimizeFileParams): Promise<OptimizeFileResult> {
  const formData = new FormData();
  formData.append('file', file, fileName);
  formData.append('quality', String(quality));
  if (typeof maxWidth === 'number' && maxWidth > 0) {
    formData.append('maxWidth', String(maxWidth));
  }
  if (typeof maxHeight === 'number' && maxHeight > 0) {
    formData.append('maxHeight', String(maxHeight));
  }
  if (targetFormat) {
    formData.append('targetFormat', targetFormat);
  }

  const res = await fetch('/api/optimize', {
    method: 'POST',
    body: formData,
    signal,
  });

  if (!res.ok) {
    const errPayload = (await res.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      errPayload.error || `Erro HTTP ${res.status} ao otimizar arquivo.`
    );
  }

  const blob = await res.blob();
  const outName = parseFilenameFromDisposition(
    res.headers.get('Content-Disposition'),
    fileName
  );
  const mimeType =
    res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
  const originalSize = Number(res.headers.get('X-Original-Size')) || file.size;
  const optimizedSize = Number(res.headers.get('X-Optimized-Size')) || blob.size;

  return {
    blob,
    fileName: outName,
    mimeType,
    originalSize,
    optimizedSize,
  };
}

export interface VideoToolParams {
  file: Blob;
  fileName: string;
  mode: 'gif' | 'mute' | 'trim' | 'audio';
  startTime: number;
  endTime: number;
  bitrate?: '128' | '192' | '320';
  signal?: AbortSignal;
}

export async function runVideoToolOnServer({
  file,
  fileName,
  mode,
  startTime,
  endTime,
  bitrate,
  signal,
}: VideoToolParams): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const formData = new FormData();
  formData.append('file', file, fileName);
  formData.append('mode', mode);
  formData.append('startTime', String(startTime));
  formData.append('endTime', String(endTime));
  if (bitrate) {
    formData.append('bitrate', bitrate);
  }

  const res = await fetch('/api/media/video-tool', {
    method: 'POST',
    body: formData,
    signal,
  });

  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      payload.error || `Erro HTTP ${res.status} ao executar ferramenta de vídeo.`
    );
  }

  const blob = await res.blob();
  const base = fileName.replace(/\.[^.]+$/, '') || 'video';
  const fallbackName =
    mode === 'gif'
      ? `${base}_trecho.gif`
      : mode === 'audio'
        ? `${base}_audio.mp3`
        : mode === 'trim'
          ? `${base}_cortado.mp4`
          : `${base}_mudo.mp4`;
  const outName = parseFilenameFromDisposition(
    res.headers.get('Content-Disposition'),
    fallbackName
  );
  const mimeType =
    res.headers.get('Content-Type') ||
    (mode === 'gif'
      ? 'image/gif'
      : mode === 'audio'
        ? 'audio/mpeg'
        : 'video/mp4');

  return { blob, fileName: outName, mimeType };
}

export type YouTubeMetadataStrategy = 'auto' | 'ytdl-core' | 'invidious' | 'yt-dlp';

export interface YouTubeVideoInfo {
  videoId: string;
  canonicalUrl: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  durationSeconds: number;
  suggestedFileName: string;
  metadataSource?: 'ytdl-core' | 'invidious' | 'yt-dlp' | 'ytdl-discovery' | 'oembed';
  metadataProvider?: string;
  diagnostics?: string[];
}

export class YouTubeApiError extends Error {
  readonly status: number;
  readonly errorCode?: string;
  readonly diagnostics?: string[];

  constructor(
    message: string,
    options: { status?: number; errorCode?: string; diagnostics?: string[] } = {}
  ) {
    super(
      typeof message === 'string' && message.trim() && message !== '[object Object]'
        ? message
        : 'Erro inesperado na comunicação com o servidor do YouTube.'
    );
    this.name = 'YouTubeApiError';
    this.status = options.status ?? 500;
    this.errorCode = options.errorCode;
    this.diagnostics = options.diagnostics;
  }
}

function extractApiErrorMessage(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const obj = payload as Record<string, unknown>;

  const unwrap = (val: unknown): string | undefined => {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      return trimmed && trimmed !== '[object Object]' ? trimmed : undefined;
    }
    if (val && typeof val === 'object') {
      const nested = val as Record<string, unknown>;
      const nestedMsg =
        unwrap(nested.message) ||
        unwrap(nested.error) ||
        unwrap(nested.detail) ||
        unwrap(nested.status);
      if (nestedMsg) {
        const nestedCode =
          typeof nested.code === 'string' || typeof nested.code === 'number'
            ? ` (${nested.code})`
            : '';
        return `${nestedMsg}${nestedCode}`;
      }
      try {
        const serialized = JSON.stringify(val);
        if (serialized && serialized !== '{}') return serialized.slice(0, 240);
      } catch {
        // ignore circular JSON
      }
    }
    return undefined;
  };

  return unwrap(obj.error) || unwrap(obj.message) || unwrap(obj.detail);
}

function extractClientVideoIdForFallback(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const allowed = new Set([
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
      'www.youtu.be',
      'youtube-nocookie.com',
      'www.youtube-nocookie.com',
    ]);
    if (!allowed.has(host)) return null;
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

async function fetchYouTubeVideoInfoClientFallback(
  rawUrl: string,
  signal?: AbortSignal
): Promise<YouTubeVideoInfo | null> {
  const videoId = extractClientVideoIdForFallback(rawUrl);
  if (!videoId) return null;

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  let title = '';
  let author = 'YouTube';
  let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  let durationSeconds = 0;
  let metadataSource: YouTubeVideoInfo['metadataSource'] = 'oembed';
  let metadataProvider = 'YouTube oEmbed (Navegador)';

  // 1. Try multiple Piped & Invidious public CORS APIs for full metadata including duration
  const pipedOrigins = [
    'https://api.piped.private.coffee',
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.adminforge.de',
  ];
  for (const origin of pipedOrigins) {
    if (title) break;
    try {
      const pipedRes = await fetch(`${origin}/streams/${videoId}`, {
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        signal,
      });
      if (pipedRes.ok) {
        const data = (await pipedRes.json()) as {
          title?: string;
          uploader?: string;
          duration?: number;
          thumbnailUrl?: string;
        };
        if (data.title) {
          title = data.title.trim();
          if (data.uploader) author = data.uploader.trim();
          if (typeof data.duration === 'number' && data.duration > 0) {
            durationSeconds = Math.round(data.duration);
          }
          if (data.thumbnailUrl && data.thumbnailUrl.startsWith('https://')) {
            thumbnailUrl = data.thumbnailUrl;
          }
          metadataSource = 'invidious';
          metadataProvider = 'Piped Public API (Cliente)';
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
    }
  }

  if (!title) {
    for (const origin of ['https://invidious.nerdvpn.de', 'https://inv.nadeko.net']) {
      if (title) break;
      try {
        const invRes = await fetch(
          `${origin}/api/v1/videos/${videoId}?fields=title,author,lengthSeconds,videoThumbnails`,
          {
            mode: 'cors',
            credentials: 'omit',
            cache: 'no-store',
            signal,
          }
        );
        if (invRes.ok) {
          const data = (await invRes.json()) as {
            title?: string;
            author?: string;
            lengthSeconds?: number;
            videoThumbnails?: { url?: string }[];
          };
          if (data.title) {
            title = data.title.trim();
            if (data.author) author = data.author.trim();
            if (typeof data.lengthSeconds === 'number' && data.lengthSeconds > 0) {
              durationSeconds = Math.round(data.lengthSeconds);
            }
            const tUrl = data.videoThumbnails?.[0]?.url;
            if (tUrl && tUrl.startsWith('https://')) {
              thumbnailUrl = tUrl;
            }
            metadataSource = 'invidious';
            metadataProvider = 'Invidious Public API (Cliente)';
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
      }
    }
  }

  // 2. Try YouTube official oEmbed directly from browser
  if (!title) {
    try {
      const oeRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
        { mode: 'cors', credentials: 'omit', cache: 'no-store', signal }
      );
      if (oeRes.ok) {
        const data = (await oeRes.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        if (data.title) {
          title = data.title.trim();
          if (data.author_name) author = data.author_name.trim();
          if (data.thumbnail_url && data.thumbnail_url.startsWith('https://')) {
            thumbnailUrl = data.thumbnail_url;
          }
          metadataSource = 'oembed';
          metadataProvider = 'YouTube oEmbed (Cliente)';
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
    }
  }

  // 3. Try Noembed public CORS API
  if (!title) {
    try {
      const neRes = await fetch(
        `https://noembed.com/embed?url=${encodeURIComponent(canonicalUrl)}`,
        { mode: 'cors', credentials: 'omit', cache: 'no-store', signal }
      );
      if (neRes.ok) {
        const data = (await neRes.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
          error?: string;
        };
        if (!data.error && data.title) {
          title = data.title.trim();
          if (data.author_name) author = data.author_name.trim();
          if (data.thumbnail_url && data.thumbnail_url.startsWith('https://')) {
            thumbnailUrl = data.thumbnail_url;
          }
          metadataSource = 'invidious';
          metadataProvider = 'Noembed Public API (Cliente)';
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
    }
  }

  if (!title) return null;

  const suggestedFileName =
    title
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 110) || `YouTube_${videoId}`;

  return {
    videoId,
    canonicalUrl,
    title,
    author,
    thumbnailUrl,
    durationSeconds,
    suggestedFileName,
    metadataSource,
    metadataProvider,
  };
}

export async function fetchYouTubeVideoInfo(
  url: string,
  signal?: AbortSignal,
  cookie?: string,
  metadataStrategy: YouTubeMetadataStrategy = 'auto'
): Promise<YouTubeVideoInfo> {
  const apiBase = getMediaApiBaseUrl();
  let res: Response | null = null;
  try {
    res = await fetch(`${apiBase}/api/media/youtube-info`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        url,
        metadataStrategy,
        ...(cookie ? { cookie } : {}),
      }),
      signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    // Backend unreachable — try client-side metadata fallback immediately
    const clientInfo = await fetchYouTubeVideoInfoClientFallback(url, signal);
    if (clientInfo) return clientInfo;
    throw new YouTubeApiError(
      'Falha de conexão com o servidor local ao consultar o vídeo do YouTube.',
      { status: 0, errorCode: 'NETWORK_ERROR' }
    );
  }

  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    let payload: Record<string, unknown> = {};
    try {
      if (rawText) payload = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // Non-JSON response (e.g., static host or proxy 404)
    }
    const parsedMessage = extractApiErrorMessage(payload);
    const parsedCode =
      typeof payload.errorCode === 'string' ? payload.errorCode : undefined;
    const parsedDiagnostics = Array.isArray(payload.diagnostics)
      ? payload.diagnostics.filter((d): d is string => typeof d === 'string')
      : undefined;

    // If the host returned a static-route 404 (e.g., Vercel "The page could not be found (404)")
    // rather than an explicit YouTube NOT_FOUND, seamlessly recover metadata on the client!
    const isStaticRoute404 =
      res.status === 404 &&
      parsedCode !== 'NOT_FOUND' &&
      (!parsedMessage ||
        /page could not be found|not found|cannot post/i.test(parsedMessage));

    if (isStaticRoute404) {
      const clientInfo = await fetchYouTubeVideoInfoClientFallback(url, signal);
      if (clientInfo) return clientInfo;
    }

    const fallbackMessage =
      res.status === 404
        ? 'Rota do servidor indisponível neste host (HTTP 404). Verifique se o backend /api está ativo.'
        : `Erro HTTP ${res.status} ao consultar vídeo do YouTube.`;
    throw new YouTubeApiError(
      isStaticRoute404 ? fallbackMessage : parsedMessage || fallbackMessage,
      {
        status: res.status,
        errorCode:
          parsedCode || (res.status === 404 ? 'ROUTE_NOT_FOUND' : undefined),
        diagnostics: parsedDiagnostics,
      }
    );
  }

  return (await res.json()) as YouTubeVideoInfo;
}

export interface YouTubeDownloadParams {
  url: string;
  format?: 'mp3' | 'mp4';
  bitrate?: '128' | '192' | '320';
  videoQuality?: '360' | '480' | '720' | '1080';
  customFileName?: string;
  startTime?: number;
  endTime?: number;
  normalizeAudio?: boolean;
  cookie?: string;
  signal?: AbortSignal;
  onProgress?: (statusText: string) => void;
}

export interface YouTubeDownloadResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  title: string;
  author: string;
  source?: string;
}

async function encodeRawAudioBlobToMp3Client(params: {
  rawBlob: Blob;
  bitrate: '128' | '192' | '320';
  startTime?: number;
  endTime?: number;
  signal?: AbortSignal;
  onProgress?: (statusText: string) => void;
}): Promise<Blob> {
  const { rawBlob, bitrate, startTime = 0, endTime = 0, signal, onProgress } = params;
  onProgress?.('Decodificando faixa de áudio no navegador...');
  const tempFile = new File([rawBlob], 'youtube-audio-source.m4a', {
    type: rawBlob.type || 'audio/mp4',
  });
  const kbps = Number(bitrate) || 192;
  try {
    const audioBuffer = await decodeMediaAudioBuffer(tempFile);
    onProgress?.(`Convertendo para MP3 ${kbps} kbps no navegador (0%)...`);
    return await encodeAudioBufferToMp3Blob(audioBuffer, {
      startSec: startTime > 0 ? startTime : undefined,
      endSec: endTime > startTime + 0.5 ? endTime : undefined,
      kbps,
      signal,
      onProgress: (pct) => {
        onProgress?.(`Convertendo para MP3 ${kbps} kbps no navegador (${pct}%)...`);
      },
    });
  } catch (decodeErr) {
    if (decodeErr instanceof Error && decodeErr.name === 'AbortError') throw decodeErr;
    // Fallback to browser FFmpeg.wasm if Web Audio API cannot decode Opus/WebM
    onProgress?.('AudioContext incompatível — convertendo para MP3 via FFmpeg.wasm...');
    const { extractAudioWithBrowserWasm } = await import('./videoPlayerEngine');
    const wasmResult = await extractAudioWithBrowserWasm(tempFile, {
      bitrate,
      startTime,
      endTime,
      signal,
      onProgress: (p) => onProgress?.(p.message),
    });
    return wasmResult.blob;
  }
}

async function downloadYouTubeViaBrowserFallback(params: {
  url: string;
  format: 'mp3' | 'mp4';
  bitrate: '128' | '192' | '320';
  videoQuality: '360' | '480' | '720' | '1080';
  customFileName?: string;
  startTime?: number;
  endTime?: number;
  signal?: AbortSignal;
  onProgress?: (statusText: string) => void;
}): Promise<YouTubeDownloadResult | null> {
  const {
    url,
    format,
    bitrate,
    videoQuality,
    customFileName,
    startTime = 0,
    endTime = 0,
    signal,
    onProgress,
  } = params;
  const videoId = extractClientVideoIdForFallback(url);
  if (!videoId) return null;

  const maxH = Number(videoQuality) || 720;
  onProgress?.('Tentando extração direta sem cookies no navegador (Piped / Invidious)...');

  const endpoints = [
    ...['https://api.piped.private.coffee', 'https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de'].map(
      (origin) => ({ kind: 'piped' as const, origin, apiUrl: `${origin}/streams/${videoId}` })
    ),
    ...['https://invidious.nerdvpn.de', 'https://inv.nadeko.net'].map(
      (origin) => ({ kind: 'invidious' as const, origin, apiUrl: `${origin}/api/v1/videos/${videoId}?local=true` })
    ),
  ];

  interface BrowserCandidate {
    url: string;
    mimeType: string;
    score: number;
  }

  interface BrowserMirrorPlan {
    kind: 'piped' | 'invidious';
    title: string;
    author: string;
    candidates: BrowserCandidate[];
  }

  const isValidDirectUrl = (u: string, mime: string) => {
    const lu = u.toLowerCase();
    const lm = mime.toLowerCase();
    if (!lu.startsWith('https://')) return false;
    if (lu.includes('odycdn.com')) return false;
    if (lu.includes('.m3u8') || lm.includes('mpegurl')) return false;
    return true;
  };

  const settledPlans = await Promise.allSettled(
    endpoints.map(async (ep): Promise<BrowserMirrorPlan> => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const onParentAbort = () => controller.abort();
      signal?.addEventListener('abort', onParentAbort, { once: true });
      try {
        const metaRes = await fetch(ep.apiUrl, {
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!metaRes.ok) throw new Error(`HTTP ${metaRes.status}`);
        const data = (await metaRes.json()) as Record<string, unknown>;
        if (data.error) throw new Error(String(data.error));

        let title = customFileName?.trim() || '';
        let author = 'YouTube';
        const candidates: BrowserCandidate[] = [];

        if (ep.kind === 'piped') {
          if (!title && typeof data.title === 'string') title = data.title.trim();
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
              const streamUrl = typeof s.url === 'string' ? s.url : '';
              const mime = typeof s.mimeType === 'string' ? s.mimeType : 'audio/mp4';
              if (!isValidDirectUrl(streamUrl, mime)) continue;
              const br = Number(s.bitrate || 0);
              candidates.push({
                url: streamUrl,
                mimeType: mime.split(';')[0] || 'audio/mp4',
                score: 2000 + (/mp4|m4a/i.test(mime) ? 1000 : 0) + Math.min(900, Math.round(br / 1000)),
              });
            }
            for (const s of videoStreams) {
              if (s.videoOnly === true) continue;
              const streamUrl = typeof s.url === 'string' ? s.url : '';
              const mime = typeof s.mimeType === 'string' ? s.mimeType : 'video/mp4';
              if (!isValidDirectUrl(streamUrl, mime)) continue;
              candidates.push({
                url: streamUrl,
                mimeType: mime.split(';')[0] || 'video/mp4',
                score: 500 + (/mp4/i.test(mime) ? 100 : 0),
              });
            }
          } else {
            for (const s of videoStreams) {
              if (s.videoOnly === true) continue;
              const streamUrl = typeof s.url === 'string' ? s.url : '';
              const mime = typeof s.mimeType === 'string' ? s.mimeType : 'video/mp4';
              if (!isValidDirectUrl(streamUrl, mime)) continue;
              const h = Number(s.height || 0);
              candidates.push({
                url: streamUrl,
                mimeType: mime.split(';')[0] || 'video/mp4',
                score: (h <= maxH ? 2000 : 0) + (/mp4/i.test(mime) ? 500 : 0) + Math.min(1080, h),
              });
            }
          }
        } else {
          if (!title && typeof data.title === 'string') title = data.title.trim();
          if (typeof data.author === 'string' && data.author.trim()) author = data.author.trim();
          const formatStreams = Array.isArray(data.formatStreams)
            ? (data.formatStreams as Record<string, unknown>[])
            : [];
          const adaptiveFormats = Array.isArray(data.adaptiveFormats)
            ? (data.adaptiveFormats as Record<string, unknown>[])
            : [];
          const normUrl = (u: string) => (u.startsWith('/') ? `${ep.origin}${u}` : u);

          if (format === 'mp3') {
            for (const s of adaptiveFormats) {
              const type = typeof s.type === 'string' ? s.type : '';
              if (!type.startsWith('audio/')) continue;
              const rawU = typeof s.url === 'string' ? normUrl(s.url) : '';
              if (!isValidDirectUrl(rawU, type)) continue;
              const br = Number(s.bitrate || 0);
              candidates.push({
                url: rawU,
                mimeType: type.split(';')[0] || 'audio/mp4',
                score: 2000 + (/mp4/i.test(type) ? 1000 : 0) + Math.min(900, Math.round(br / 1000)),
              });
            }
            for (const s of formatStreams) {
              const type = typeof s.type === 'string' ? s.type : 'video/mp4';
              const rawU = typeof s.url === 'string' ? normUrl(s.url) : '';
              if (!isValidDirectUrl(rawU, type)) continue;
              candidates.push({
                url: rawU,
                mimeType: type.split(';')[0] || 'video/mp4',
                score: 600,
              });
            }
          } else {
            for (const s of formatStreams) {
              const type = typeof s.type === 'string' ? s.type : 'video/mp4';
              const rawU = typeof s.url === 'string' ? normUrl(s.url) : '';
              if (!isValidDirectUrl(rawU, type)) continue;
              const h = Number.parseInt(typeof s.resolution === 'string' ? s.resolution : '360', 10) || 360;
              candidates.push({
                url: rawU,
                mimeType: type.split(';')[0] || 'video/mp4',
                score: (h <= maxH ? 2000 : 0) + (/mp4/i.test(type) ? 500 : 0) + h,
              });
            }
          }
        }

        candidates.sort((a, b) => b.score - a.score);
        if (candidates.length === 0) throw new Error('No candidates');
        return { kind: ep.kind, title, author, candidates };
      } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', onParentAbort);
      }
    })
  );

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  for (const settled of settledPlans) {
    if (settled.status !== 'fulfilled') continue;
    const plan = settled.value;
    for (const cand of plan.candidates.slice(0, 3)) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        onProgress?.(
          `Baixando stream direto via ${plan.kind === 'piped' ? 'Piped' : 'Invidious'} (sem cookies)...`
        );
        const streamRes = await fetch(cand.url, {
          mode: 'cors',
          credentials: 'omit',
          cache: 'no-store',
          signal,
        });
        if (!streamRes.ok) continue;
        const ct = (streamRes.headers.get('content-type') || cand.mimeType).toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/json')) continue;

        const total = Number(streamRes.headers.get('content-length') || 0);
        let rawBlob: Blob;
        if (streamRes.body && total > 0) {
          const reader = streamRes.body.getReader();
          const chunks: BlobPart[] = [];
          let loaded = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              loaded += value.byteLength;
              const pct = Math.min(99, Math.round((loaded / total) * 100));
              onProgress?.(`Baixando stream sem cookies (${pct}%)...`);
            }
          }
          rawBlob = new Blob(chunks, { type: ct.split(';')[0] || cand.mimeType });
        } else {
          rawBlob = await streamRes.blob();
        }

        if (rawBlob.size < 2048) continue;

        const finalBlob =
          format === 'mp3'
            ? await encodeRawAudioBlobToMp3Client({
                rawBlob,
                bitrate,
                startTime,
                endTime,
                signal,
                onProgress,
              })
            : rawBlob;

        const cleanTitle = (plan.title || `YouTube_${videoId}`)
          .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 110) || `YouTube_${videoId}`;
        const fileName = `${cleanTitle}.${format}`;

        return {
          blob: finalBlob,
          fileName,
          mimeType: format === 'mp3' ? 'audio/mpeg' : ct.split(';')[0] || 'video/mp4',
          title: plan.title || cleanTitle,
          author: plan.author,
          source: plan.kind === 'piped' ? 'piped-navegador' : 'invidious-navegador',
        };
      } catch (streamErr) {
        if (streamErr instanceof Error && streamErr.name === 'AbortError') throw streamErr;
      }
    }
  }

  return null;
}

async function tryDownloadViaAsyncJob(params: {
  apiBase: string;
  baseBody: Record<string, unknown>;
  format: 'mp3' | 'mp4';
  bitrate: '128' | '192' | '320';
  startTime: number;
  endTime: number;
  customFileName?: string;
  signal?: AbortSignal;
  onProgress?: (statusText: string) => void;
}): Promise<{ kind: 'ok'; result: YouTubeDownloadResult } | { kind: 'unsupported' } | { kind: 'error'; error: YouTubeApiError }> {
  const { apiBase, baseBody, format, bitrate, startTime, endTime, customFileName, signal, onProgress } = params;
  const jobsEndpoint = `${apiBase}/api/media/youtube-jobs`;

  let createRes: Response;
  try {
    createRes = await fetch(jobsEndpoint, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(baseBody),
      signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    return { kind: 'unsupported' };
  }

  if (createRes.status === 404 || createRes.status === 405) {
    return { kind: 'unsupported' };
  }

  if (!createRes.ok) {
    const rawText = await createRes.text().catch(() => '');
    let payload: Record<string, unknown> = {};
    try {
      if (rawText) payload = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // ignore non-JSON
    }
    return {
      kind: 'error',
      error: new YouTubeApiError(
        extractApiErrorMessage(payload) || `Erro HTTP ${createRes.status} ao iniciar conversão.`,
        {
          status: createRes.status,
          errorCode: typeof payload.errorCode === 'string' ? payload.errorCode : undefined,
        }
      ),
    };
  }

  const created = (await createRes.json().catch(() => ({}))) as {
    jobId?: string;
    stage?: string;
    progressPct?: number;
  };
  if (!created.jobId) {
    return { kind: 'unsupported' };
  }

  const jobId = created.jobId;
  const onAbortCleanup = () => {
    void fetch(`${jobsEndpoint}/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
      keepalive: true,
    }).catch(() => {});
  };
  signal?.addEventListener('abort', onAbortCleanup, { once: true });

  try {
    onProgress?.(created.stage || 'Tarefa de conversão iniciada no servidor...');
    const maxPolls = 400;
    let consecutiveNetErrors = 0;

    for (let poll = 0; poll < maxPolls; poll++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, poll === 0 ? 450 : 900);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      });

      let statusRes: Response;
      try {
        statusRes = await fetch(`${jobsEndpoint}/${encodeURIComponent(jobId)}`, {
          method: 'GET',
          cache: 'no-store',
          signal,
        });
        consecutiveNetErrors = 0;
      } catch (pollErr) {
        if (pollErr instanceof Error && pollErr.name === 'AbortError') throw pollErr;
        consecutiveNetErrors += 1;
        if (consecutiveNetErrors >= 4) {
          return {
            kind: 'error',
            error: new YouTubeApiError('Conexão perdida ao acompanhar a conversão no servidor.', {
              status: 503,
              errorCode: 'JOB_POLL_NETWORK',
            }),
          };
        }
        continue;
      }

      if (!statusRes.ok) {
        if (statusRes.status === 404) {
          return { kind: 'unsupported' };
        }
        return {
          kind: 'error',
          error: new YouTubeApiError(`Erro HTTP ${statusRes.status} ao consultar progresso da conversão.`, {
            status: statusRes.status,
            errorCode: 'JOB_POLL_HTTP',
          }),
        };
      }

      const job = (await statusRes.json()) as {
        status?: 'queued' | 'processing' | 'completed' | 'error';
        progressPct?: number;
        stage?: string;
        title?: string;
        author?: string;
        fileName?: string;
        mimeType?: string;
        size?: number;
        source?: string;
        needsClientMp3Encode?: boolean;
        error?: string;
        errorCode?: string;
        httpStatus?: number;
        diagnostics?: string[];
      };

      if (job.stage) {
        const pctSuffix =
          typeof job.progressPct === 'number' && job.progressPct > 0 && job.progressPct < 100
            ? ` (${job.progressPct}%)`
            : '';
        onProgress?.(`${job.stage}${pctSuffix}`);
      }

      if (job.status === 'error') {
        return {
          kind: 'error',
          error: new YouTubeApiError(
            job.error || 'Falha ao extrair ou converter vídeo do YouTube no servidor.',
            {
              status: job.httpStatus || 502,
              errorCode: job.errorCode || 'JOB_FAILED',
              diagnostics: Array.isArray(job.diagnostics) ? job.diagnostics : undefined,
            }
          ),
        };
      }

      if (job.status === 'completed') {
        onProgress?.('Transferindo arquivo convertido do servidor...');
        const fileRes = await fetch(`${jobsEndpoint}/${encodeURIComponent(jobId)}/file`, {
          method: 'GET',
          cache: 'no-store',
          signal,
        });
        if (!fileRes.ok) {
          return {
            kind: 'error',
            error: new YouTubeApiError(`Erro HTTP ${fileRes.status} ao baixar arquivo convertido.`, {
              status: fileRes.status,
              errorCode: 'JOB_FILE_HTTP',
            }),
          };
        }

        const totalBytes = Number(fileRes.headers.get('Content-Length') || job.size || 0);
        let blob: Blob;
        if (fileRes.body && totalBytes > 0) {
          const reader = fileRes.body.getReader();
          const chunks: BlobPart[] = [];
          let loaded = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              loaded += value.byteLength;
              const pct = Math.min(99, Math.round((loaded / totalBytes) * 100));
              onProgress?.(`Transferindo arquivo convertido (${pct}%)...`);
            }
          }
          blob = new Blob(chunks, {
            type:
              fileRes.headers.get('Content-Type') ||
              job.mimeType ||
              (format === 'mp3' ? 'audio/mpeg' : 'video/mp4'),
          });
        } else {
          blob = await fileRes.blob();
        }

        const needsClientEncode =
          format === 'mp3' &&
          (Boolean(job.needsClientMp3Encode) ||
            fileRes.headers.get('X-Needs-Client-Mp3-Encode') === '1');

        if (needsClientEncode) {
          blob = await encodeRawAudioBlobToMp3Client({
            rawBlob: blob,
            bitrate,
            startTime,
            endTime,
            signal,
            onProgress,
          });
        }

        const fallbackName = `${customFileName || job.title || 'YouTube_Audio'}.${format}`;
        const fileName =
          job.fileName ||
          parseFilenameFromDisposition(fileRes.headers.get('Content-Disposition'), fallbackName);
        const titleHeader = fileRes.headers.get('X-Video-Title');
        const authorHeader = fileRes.headers.get('X-Video-Author');

        return {
          kind: 'ok',
          result: {
            blob,
            fileName,
            mimeType: needsClientEncode
              ? 'audio/mpeg'
              : fileRes.headers.get('Content-Type') ||
                job.mimeType ||
                (format === 'mp3' ? 'audio/mpeg' : 'video/mp4'),
            title: job.title || (titleHeader ? decodeURIComponent(titleHeader) : fileName),
            author: job.author || (authorHeader ? decodeURIComponent(authorHeader) : 'YouTube'),
            source: job.source || fileRes.headers.get('X-Download-Source') || 'innertube-direct',
          },
        };
      }
    }

    return {
      kind: 'error',
      error: new YouTubeApiError('Tempo máximo de espera pela conversão excedido.', {
        status: 504,
        errorCode: 'JOB_TIMEOUT',
      }),
    };
  } finally {
    signal?.removeEventListener('abort', onAbortCleanup);
  }
}

export async function downloadYouTubeMediaOnServer({
  url,
  format = 'mp3',
  bitrate = '192',
  videoQuality = '720',
  customFileName,
  startTime = 0,
  endTime = 0,
  normalizeAudio = false,
  cookie,
  signal,
  onProgress,
}: YouTubeDownloadParams): Promise<YouTubeDownloadResult> {
  const apiBase = getMediaApiBaseUrl();
  const endpoint = `${apiBase}/api/media/youtube-download`;
  onProgress?.('Conectando ao servidor de mídia...');

  const baseBody = {
    url,
    format,
    bitrate,
    videoQuality,
    customFileName,
    startTime,
    endTime,
    normalizeAudio,
    ...(cookie ? { cookie } : {}),
  };

  // Mode 0 (Flvto-style async worker queue): decouples long downloads & FFmpeg from HTTP timeout (never 504)
  const asyncJobOutcome = await tryDownloadViaAsyncJob({
    apiBase,
    baseBody,
    format,
    bitrate,
    startTime,
    endTime,
    customFileName,
    signal,
    onProgress,
  });

  if (asyncJobOutcome.kind === 'ok') {
    return asyncJobOutcome.result;
  }

  if (asyncJobOutcome.kind === 'error') {
    const jobErr = asyncJobOutcome.error;
    const canFallbackFromJob =
      jobErr.errorCode === 'BOT_CHECK' ||
      jobErr.errorCode === 'JOB_TIMEOUT' ||
      jobErr.errorCode === 'FFMPEG_MISSING' ||
      [408, 429, 500, 501, 502, 503, 504].includes(jobErr.status);
    if (canFallbackFromJob) {
      const browserResult = await downloadYouTubeViaBrowserFallback({
        url,
        format,
        bitrate,
        videoQuality,
        customFileName,
        startTime,
        endTime,
        signal,
        onProgress,
      });
      if (browserResult) return browserResult;
    }
    throw jobErr;
  }

  // Mode 1: Serverless fast-resolve + chunked transfer (/api/media/youtube-download)
  let res: Response | null = null;
  let networkFailure = false;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(baseBody),
      signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    networkFailure = true;
  }

  if (networkFailure || !res || !res.ok) {
    let parsedMessage: string | undefined;
    let parsedCode: string | undefined;
    let parsedDiagnostics: string[] | undefined;

    if (res) {
      const rawText = await res.text().catch(() => '');
      let payload: Record<string, unknown> = {};
      try {
        if (rawText) payload = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        // Non-JSON error response from proxy/host
      }
      parsedMessage = extractApiErrorMessage(payload);
      parsedCode = typeof payload.errorCode === 'string' ? payload.errorCode : undefined;
      parsedDiagnostics = Array.isArray(payload.diagnostics)
        ? payload.diagnostics.filter((d): d is string => typeof d === 'string')
        : undefined;
    }

    const isStaticRoute404 =
      Boolean(res && res.status === 404) &&
      parsedCode !== 'NOT_FOUND' &&
      (!parsedMessage ||
        /page could not be found|not found|cannot post/i.test(parsedMessage));

    const canTryBrowserFallback =
      networkFailure ||
      isStaticRoute404 ||
      parsedCode === 'BOT_CHECK' ||
      parsedCode === 'STREAM_UNAVAILABLE' ||
      parsedCode === 'FFMPEG_MISSING' ||
      (res && [408, 429, 500, 501, 502, 503, 504].includes(res.status));

    if (canTryBrowserFallback) {
      const browserResult = await downloadYouTubeViaBrowserFallback({
        url,
        format,
        bitrate,
        videoQuality,
        customFileName,
        startTime,
        endTime,
        signal,
        onProgress,
      });
      if (browserResult) {
        return browserResult;
      }
    }

    if (networkFailure || !res) {
      throw new YouTubeApiError(
        'Falha de conexão com o servidor de download e rotas alternativas sem cookies indisponíveis no momento.',
        { status: 0, errorCode: 'NETWORK_ERROR' }
      );
    }

    if (isStaticRoute404) {
      throw new YouTubeApiError(
        'O servidor de download (/api/media/youtube-download) não está ativo nesta hospedagem estática (HTTP 404) e os mirrors públicos não responderam. Informe a URL do servidor em "Opções avançadas" ou use o conversor local.',
        {
          status: 404,
          errorCode: 'BACKEND_ROUTE_404',
          diagnostics: parsedDiagnostics,
        }
      );
    }

    const fallbackMessage =
      res.status === 504
        ? 'O gateway expirou (HTTP 504) ao baixar o vídeo e os mirrors públicos não responderam. Tente novamente ou use o modo servidor Node local.'
        : `Erro HTTP ${res.status} ao baixar e converter vídeo do YouTube.`;
    throw new YouTubeApiError(parsedMessage || fallbackMessage, {
      status: res.status,
      errorCode: parsedCode || (res.status === 504 ? 'GATEWAY_TIMEOUT' : res.status === 404 ? 'ROUTE_NOT_FOUND' : undefined),
      diagnostics: parsedDiagnostics,
    });
  }

  const contentType = (res.headers.get('Content-Type') || '').toLowerCase();

  // Mode B: Chunked serverless download (avoids Vercel 4.5 MB single response & gateway timeout limits)
  if (contentType.includes('application/json')) {
    const meta = (await res.json()) as {
      mode?: string;
      totalBytes?: number;
      chunkSize?: number;
      chunkToken?: string;
      mimeType?: string;
      fileName?: string;
      title?: string;
      author?: string;
      needsClientMp3Encode?: boolean;
      source?: string;
    };

    if (meta.mode === 'chunked' && meta.totalBytes && meta.chunkSize) {
      const totalChunks = Math.ceil(meta.totalBytes / meta.chunkSize);
      const parts: Blob[] = [];

      for (let idx = 0; idx < totalChunks; idx++) {
        const chunkStart = idx * meta.chunkSize;
        const chunkEnd = Math.min(meta.totalBytes - 1, chunkStart + meta.chunkSize - 1);
        const pct = Math.round((idx / totalChunks) * 100);
        onProgress?.(`Baixando mídia em partes (${idx + 1}/${totalChunks} — ${pct}%)...`);

        let chunkBlob: Blob | null = null;
        let lastChunkStatus = 0;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const chunkRes = await fetch(endpoint, {
              method: 'POST',
              cache: 'no-store',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...baseBody,
                chunkStart,
                chunkEnd,
                ...(meta.chunkToken ? { chunkToken: meta.chunkToken } : {}),
              }),
              signal,
            });
            lastChunkStatus = chunkRes.status;
            if (chunkRes.ok) {
              chunkBlob = await chunkRes.blob();
              break;
            }
          } catch (chunkErr) {
            if (chunkErr instanceof Error && chunkErr.name === 'AbortError') throw chunkErr;
          }
          if (attempt < 3) {
            onProgress?.(
              `Tentando novamente parte ${idx + 1}/${totalChunks} (tentativa ${attempt + 1}/3)...`
            );
            await new Promise((r) => setTimeout(r, 600 * attempt));
          }
        }
        if (!chunkBlob) {
          const browserResult = await downloadYouTubeViaBrowserFallback({
            url,
            format,
            bitrate,
            videoQuality,
            customFileName,
            startTime,
            endTime,
            signal,
            onProgress,
          });
          if (browserResult) return browserResult;

          throw new YouTubeApiError(
            `Falha ao baixar parte ${idx + 1}/${totalChunks} do stream (HTTP ${lastChunkStatus || 'rede'}).`,
            { status: lastChunkStatus || 502, errorCode: 'CHUNK_FAILED' }
          );
        }
        parts.push(chunkBlob);
      }

      const combinedBlob = new Blob(parts, {
        type: meta.mimeType || (format === 'mp3' ? 'audio/mp4' : 'video/mp4'),
      });
      const finalBlob =
        format === 'mp3' && meta.needsClientMp3Encode
          ? await encodeRawAudioBlobToMp3Client({
              rawBlob: combinedBlob,
              bitrate,
              startTime,
              endTime,
              signal,
              onProgress,
            })
          : combinedBlob;

      const fallbackName = `${customFileName || meta.title || 'YouTube_Audio'}.${format}`;
      return {
        blob: finalBlob,
        fileName: meta.fileName || fallbackName,
        mimeType: format === 'mp3' ? 'audio/mpeg' : meta.mimeType || 'video/mp4',
        title: meta.title || fallbackName,
        author: meta.author || 'YouTube',
        source: meta.source || 'innertube-serverless',
      };
    }
  }

  // Mode A / Direct serverless stream
  let blob = await res.blob();
  const needsClientEncode =
    format === 'mp3' && res.headers.get('X-Needs-Client-Mp3-Encode') === '1';

  if (needsClientEncode) {
    blob = await encodeRawAudioBlobToMp3Client({
      rawBlob: blob,
      bitrate,
      startTime,
      endTime,
      signal,
      onProgress,
    });
  }

  const fallbackName = `${customFileName || 'YouTube_Audio'}.${format}`;
  const outName = parseFilenameFromDisposition(
    res.headers.get('Content-Disposition'),
    fallbackName
  );
  const mimeType = needsClientEncode
    ? 'audio/mpeg'
    : res.headers.get('Content-Type') ||
      (format === 'mp3' ? 'audio/mpeg' : 'video/mp4');
  const titleHeader = res.headers.get('X-Video-Title');
  const authorHeader = res.headers.get('X-Video-Author');
  const sourceHeader = res.headers.get('X-Download-Source') || undefined;

  return {
    blob,
    fileName: outName,
    mimeType,
    title: titleHeader ? decodeURIComponent(titleHeader) : outName,
    author: authorHeader ? decodeURIComponent(authorHeader) : 'YouTube',
    source: sourceHeader,
  };
}



