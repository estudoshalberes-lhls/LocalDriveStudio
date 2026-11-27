import type { ConversionOption, ServerCapabilities } from '../types/files';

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
  const formData = new FormData();
  formData.append('file', file, fileName);

  const res = await fetch('/api/media/video-preview', {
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

  return (await res.json()) as UniversalVideoStreamResult;
}

export function releaseUniversalVideoStream(sessionId: string): void {
  if (!sessionId) return;
  void fetch(`/api/media/video-preview/${encodeURIComponent(sessionId)}`, {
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
  mode: 'gif' | 'mute';
  startTime: number;
  endTime: number;
  signal?: AbortSignal;
}

export async function runVideoToolOnServer({
  file,
  fileName,
  mode,
  startTime,
  endTime,
  signal,
}: VideoToolParams): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const formData = new FormData();
  formData.append('file', file, fileName);
  formData.append('mode', mode);
  formData.append('startTime', String(startTime));
  formData.append('endTime', String(endTime));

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
    mode === 'gif' ? `${base}_trecho.gif` : `${base}_mudo.mp4`;
  const outName = parseFilenameFromDisposition(
    res.headers.get('Content-Disposition'),
    fallbackName
  );
  const mimeType =
    res.headers.get('Content-Type') ||
    (mode === 'gif' ? 'image/gif' : 'video/mp4');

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

export async function fetchYouTubeVideoInfo(
  url: string,
  signal?: AbortSignal,
  cookie?: string,
  metadataStrategy: YouTubeMetadataStrategy = 'auto'
): Promise<YouTubeVideoInfo> {
  let res: Response;
  try {
    res = await fetch('/api/media/youtube-info', {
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
      // Non-JSON response (e.g., intermediary proxy or stale cache 404)
    }
    const parsedMessage = extractApiErrorMessage(payload);
    const parsedCode =
      typeof payload.errorCode === 'string' ? payload.errorCode : undefined;
    const parsedDiagnostics = Array.isArray(payload.diagnostics)
      ? payload.diagnostics.filter((d): d is string => typeof d === 'string')
      : undefined;
    const fallbackMessage =
      res.status === 404
        ? 'Rota do servidor indisponível (HTTP 404). Recarregue a página e tente novamente.'
        : `Erro HTTP ${res.status} ao consultar vídeo do YouTube.`;
    throw new YouTubeApiError(parsedMessage || fallbackMessage, {
      status: res.status,
      errorCode: parsedCode || (res.status === 404 ? 'ROUTE_NOT_FOUND' : undefined),
      diagnostics: parsedDiagnostics,
    });
  }

  return (await res.json()) as YouTubeVideoInfo;
}

export interface YouTubeDownloadParams {
  url: string;
  format?: 'mp3' | 'mp4';
  bitrate?: '128' | '192' | '320';
  customFileName?: string;
  startTime?: number;
  endTime?: number;
  normalizeAudio?: boolean;
  cookie?: string;
  signal?: AbortSignal;
}

export interface YouTubeDownloadResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  title: string;
  author: string;
  source?: string;
}

export async function downloadYouTubeMediaOnServer({
  url,
  format = 'mp3',
  bitrate = '192',
  customFileName,
  startTime = 0,
  endTime = 0,
  normalizeAudio = false,
  cookie,
  signal,
}: YouTubeDownloadParams): Promise<YouTubeDownloadResult> {
  let res: Response;
  try {
    res = await fetch('/api/media/youtube-download', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url,
        format,
        bitrate,
        customFileName,
        startTime,
        endTime,
        normalizeAudio,
        ...(cookie ? { cookie } : {}),
      }),
      signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    throw new YouTubeApiError(
      'Falha de conexão com o servidor local durante o download do YouTube.',
      { status: 0, errorCode: 'NETWORK_ERROR' }
    );
  }

  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    let payload: Record<string, unknown> = {};
    try {
      if (rawText) payload = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      // Non-JSON error response from proxy/host
    }
    const parsedMessage = extractApiErrorMessage(payload);
    const parsedCode =
      typeof payload.errorCode === 'string' ? payload.errorCode : undefined;
    const parsedDiagnostics = Array.isArray(payload.diagnostics)
      ? payload.diagnostics.filter((d): d is string => typeof d === 'string')
      : undefined;
    const fallbackMessage =
      res.status === 404
        ? 'O endpoint de download não respondeu (HTTP 404). Atualize a página (Ctrl+F5) para sincronizar com o servidor.'
        : `Erro HTTP ${res.status} ao baixar e converter vídeo do YouTube.`;
    throw new YouTubeApiError(parsedMessage || fallbackMessage, {
      status: res.status,
      errorCode: parsedCode || (res.status === 404 ? 'ROUTE_NOT_FOUND' : undefined),
      diagnostics: parsedDiagnostics,
    });
  }

  const blob = await res.blob();
  const fallbackName = `${customFileName || 'YouTube_Audio'}.${format}`;
  const outName = parseFilenameFromDisposition(
    res.headers.get('Content-Disposition'),
    fallbackName
  );
  const mimeType =
    res.headers.get('Content-Type') ||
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



