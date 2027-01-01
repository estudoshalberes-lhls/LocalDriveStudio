import { isDesktopApp } from './desktopBridge';
import type { ConversionOption, ServerCapabilities } from '../types/files';
import { optimizeFileLocally } from './localConverter';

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

  // Native browser & Node.js converters (available 100% locally)
  if (ext === 'md' || ext === 'markdown') {
    list.push({ ext: 'pdf', label: 'PDF (.pdf)' });
    list.push({ ext: 'html', label: 'HTML (.html)' });
    list.push({ ext: 'txt', label: 'Texto (.txt)' });
  } else if (ext === 'txt') {
    list.push({ ext: 'pdf', label: 'PDF (.pdf)' });
    list.push({ ext: 'md', label: 'Markdown (.md)' });
    list.push({ ext: 'html', label: 'HTML (.html)' });
  } else if (ext === 'html' || ext === 'htm') {
    list.push({ ext: 'pdf', label: 'PDF (.pdf)' });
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
    list.push({ ext: 'pdf', label: 'PDF (.pdf)' });
    list.push({ ext: 'html', label: 'HTML (.html)' });
    list.push({ ext: 'md', label: 'Markdown (.md)' });
    list.push({ ext: 'txt', label: 'Texto (.txt)' });
  }

  // Native image conversions (browser Canvas + heic2any + pdf-lib + optional Sharp)
  const imageExts = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'svg', 'tiff', 'heic', 'heif'];
  if (imageExts.includes(ext)) {
    const targets: { ext: string; label: string }[] = [
      { ext: 'pdf', label: 'PDF (.pdf)' },
      { ext: 'webp', label: 'WebP (.webp)' },
      { ext: 'jpg', label: 'JPEG (.jpg)' },
      { ext: 'png', label: 'PNG (.png)' },
      ...(caps?.sharp ? [{ ext: 'avif', label: 'AVIF (.avif)' }] : []),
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
  const allFfmpegAudioExts = [
    'mp3',
    'wav',
    'm4a',
    'flac',
    'aac',
    'opus',
    'oga',
    'weba',
  ];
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
  /** Still converting: plays already, any point can be chosen once it ends. */
  live?: boolean;
}

export async function requestUniversalVideoStream(
  file: Blob,
  fileName: string,
  signal?: AbortSignal,
  /** Video codecs the player shows, so that only the sound gets converted. */
  playable: string[] = [],
  /** Installed app: the file's place on disk, so that it is not copied first. */
  sourcePath = '',
  /** Which sound track to keep, for files with more than one. */
  audioStreamIndex = 0,
  /** Installed app: play while converting. */
  playWhileConverting = true,
  /** Convert picture and sound, even what could be copied. */
  convertAll = false
): Promise<UniversalVideoStreamResult> {
  const apiBase = getMediaApiBaseUrl();

  // Never wait forever on "Solicitando decodificação...": the installed app
  // points at the file on disk and plays while converting, so an answer is
  // due in well under a minute. Uploading a whole film gets longer.
  const timeoutMs = sourcePath && !apiBase ? 60_000 : 10 * 60_000;
  const timed = async (path: string) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);
    const onAbort = () => ctrl.abort(signal?.reason);
    if (signal?.aborted) ctrl.abort(signal.reason);
    else signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const formData = new FormData();
      if (playable.length > 0) formData.append('playable', playable.join(','));
      if (isDesktopApp() && playWhileConverting) formData.append('live', '1');
      if (audioStreamIndex) formData.append('audioStreamIndex', String(audioStreamIndex));
      if (convertAll) formData.append('convertAll', '1');
      if (path) formData.append('sourcePath', path);
      else formData.append('file', file, fileName);
      return await fetch(`${apiBase}/api/media/video-preview`, {
        method: 'POST',
        body: formData,
        signal: ctrl.signal,
      });
    } catch (err) {
      if (ctrl.signal.aborted && !signal?.aborted) {
        throw new Error('A decodificação no servidor demorou demais e foi cancelada.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };
  let res = await timed(apiBase ? '' : sourcePath);
  // The file on disk was refused: uploading the whole film instead would
  // sit on "Solicitando decodificação..." for as long as the copy takes.
  if (res.status === 403 && sourcePath && !apiBase) {
    throw new Error('Este vídeo está fora das pastas conectadas, então não foi decodificado no servidor.');
  }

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

export async function fetchUniversalVideoStatus(
  sessionId: string
): Promise<{ done: boolean; failed: boolean } | null> {
  const res = await fetch(
    `${getMediaApiBaseUrl()}/api/media/video-preview/${encodeURIComponent(sessionId)}/status`
  ).catch(() => null);
  return res?.ok ? ((await res.json()) as { done: boolean; failed: boolean }) : null;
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

let serverOptimizeUnavailable = false;

export async function optimizeFileOnServer(
  params: OptimizeFileParams
): Promise<OptimizeFileResult> {
  const {
    file,
    fileName,
    quality = 80,
    maxWidth,
    maxHeight,
    targetFormat,
    signal,
  } = params;

  if (signal?.aborted) {
    throw new DOMException('Operação cancelada.', 'AbortError');
  }

  // If the server endpoint previously returned 404/405 (e.g. static hosting or offline PWA),
  // convert/optimize directly in the browser without triggering repeated 404 round-trips.
  if (serverOptimizeUnavailable) {
    const localResult = await optimizeFileLocally(params);
    if (localResult) return localResult;
  }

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

  let res: Response | null = null;
  let serverErrorMessage = '';

  try {
    res = await fetch('/api/optimize', {
      method: 'POST',
      body: formData,
      signal,
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    serverErrorMessage =
      err instanceof Error ? err.message : 'Servidor indisponível para otimização.';
  }

  if (res && res.ok) {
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

  if (res) {
    if (res.status === 404 || res.status === 405) {
      serverOptimizeUnavailable = true;
    }
    const errPayload = (await res.json().catch(() => ({}))) as {
      error?: string;
    };
    serverErrorMessage =
      errPayload.error || `Erro HTTP ${res.status} ao otimizar arquivo.`;
  }

  // Fallback seamlessly to browser-native Canvas / heic2any / pdf-lib conversion
  try {
    const localResult = await optimizeFileLocally(params);
    if (localResult) {
      return localResult;
    }
  } catch (localErr) {
    if (
      signal?.aborted ||
      (localErr instanceof DOMException && localErr.name === 'AbortError')
    ) {
      throw localErr;
    }
    if (localErr instanceof Error && localErr.message) {
      throw localErr;
    }
  }

  throw new Error(serverErrorMessage || 'Erro ao otimizar arquivo.');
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

/**
 * Attempts to recover a recently extracted WinRAR / 7-Zip drag-and-drop temp file
 * from the local server when Chromium passes a 0-byte shell stub during drag-and-drop.
 * Silently returns null on remote/serverless hosts (e.g. Vercel) or if not found.
 */
export async function recoverExternalTempFile(
  fileName: string
): Promise<File | null> {
  if (!fileName || /[\\/]/.test(fileName)) return null;

  const base = getMediaApiBaseUrl();
  const url = base
    ? `${base}/api/local/recover-temp-drop`
    : '/api/local/recover-temp-drop';

  const controller = new AbortController();
  const headerTimeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName }),
      signal: controller.signal,
    });
    // Headers received — do not abort while streaming large video/archive files
    clearTimeout(headerTimeout);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size === 0) return null;
    const mtimeHeader = Number(res.headers.get('X-Recovered-Mtime') || 0);
    return new File([blob], fileName, {
      type:
        blob.type && blob.type !== 'application/octet-stream' ? blob.type : '',
      lastModified:
        Number.isFinite(mtimeHeader) && mtimeHeader > 0
          ? mtimeHeader
          : Date.now(),
    });
  } catch {
    clearTimeout(headerTimeout);
    return null;
  }
}
