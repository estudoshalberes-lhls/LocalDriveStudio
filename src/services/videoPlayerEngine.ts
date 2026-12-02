import type { FFmpeg } from '@ffmpeg/ffmpeg';

export type MpegtsKind = 'flv' | 'mpegts';

export type VideoDecoderMode =
  | 'auto'
  | 'wasm-transcode'
  | 'wasm-remux'
  | 'mpegts'
  | 'server'
  | 'native';

export type VideoPlaybackEngine =
  | 'native'
  | 'mpegts-flv'
  | 'mpegts-ts'
  | 'server-remux'
  | 'server-transcode'
  | 'wasm-remux'
  | 'wasm-transcode'
  | 'wasm-webm';

export interface VideoDecoderOption {
  mode: VideoDecoderMode;
  label: string;
  shortLabel: string;
  description: string;
  badge?: string;
}

export const VIDEO_DECODER_OPTIONS: VideoDecoderOption[] = [
  {
    mode: 'auto',
    label: 'Automático (Inteligente)',
    shortLabel: 'Automático',
    description:
      'Inspeciona os codecs (ex.: FLV1/VP6 vs H.264) e seleciona o melhor motor automaticamente.',
    badge: 'Recomendado',
  },
  {
    mode: 'wasm-transcode',
    label: 'FFmpeg.wasm universal (Legado)',
    shortLabel: 'FFmpeg.wasm',
    description:
      'Decodificação completa em WebAssembly no navegador para FLV legado (FLV1/VP6), AVI, WMV, MKV, VOB e 3GP.',
    badge: 'WebAssembly',
  },
  {
    mode: 'wasm-remux',
    label: 'FFmpeg.wasm rápido (Remux)',
    shortLabel: 'WASM Remux',
    description:
      'Empacota vídeo H.264 de contêineres FLV/MKV/TS/MOV em MP4 no navegador com fallback automático.',
    badge: 'WebAssembly',
  },
  {
    mode: 'mpegts',
    label: 'mpegts.js (MSE instantâneo)',
    shortLabel: 'mpegts.js MSE',
    description:
      'Reprodução imediata sem upload para .flv, .f4v e .ts com vídeo H.264 e áudio AAC/MP3.',
  },
  {
    mode: 'server',
    label: 'FFmpeg servidor (Backend)',
    shortLabel: 'FFmpeg Servidor',
    description:
      'Usa o FFmpeg do servidor para arquivos grandes (> 450 MB) ou transcodificação acelerada.',
  },
  {
    mode: 'native',
    label: 'Player nativo HTML5',
    shortLabel: 'Nativo HTML5',
    description:
      'Reprodução direta pelo navegador sem conversão (MP4, WebM, OGG).',
  },
];

export interface FlvProbeInfo {
  isValidFlv: boolean;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodecId: number | null;
  videoCodecName: string | null;
  audioFormatId: number | null;
  audioFormatName: string | null;
  mseCompatible: boolean;
  remuxCompatible: boolean;
  summary: string;
}

const FLV_EXTENSIONS = new Set(['flv', 'f4v']);
const MPEGTS_EXTENSIONS = new Set(['ts', 'mts', 'm2ts']);
const REMUX_FRIENDLY_EXTENSIONS = new Set([
  'flv',
  'f4v',
  'mkv',
  'ts',
  'mts',
  'm2ts',
  'mov',
  'm4v',
]);

const FLV_VIDEO_CODECS: Record<number, string> = {
  1: 'JPEG',
  2: 'Sorenson Spark (FLV1)',
  3: 'Screen Video',
  4: 'On2 VP6',
  5: 'On2 VP6 Alpha',
  6: 'Screen Video 2',
  7: 'H.264 / AVC',
  12: 'HEVC / H.265',
};

const FLV_AUDIO_FORMATS: Record<number, string> = {
  0: 'PCM (Linear)',
  1: 'ADPCM SWF',
  2: 'MP3',
  3: 'PCM (Little-Endian)',
  4: 'Nellymoser 16kHz',
  5: 'Nellymoser 8kHz',
  6: 'Nellymoser',
  7: 'G.711 A-law',
  8: 'G.711 mu-law',
  10: 'AAC',
  11: 'Speex',
  14: 'MP3 8kHz',
};

export function getMpegtsKindForExtension(ext: string): MpegtsKind | null {
  const lower = ext.toLowerCase();
  if (FLV_EXTENSIONS.has(lower)) return 'flv';
  if (MPEGTS_EXTENSIONS.has(lower)) return 'mpegts';
  return null;
}

export function getVideoEngineLabel(engine: VideoPlaybackEngine | null): string {
  switch (engine) {
    case 'mpegts-flv':
      return 'Leitor FLV (mpegts.js MSE)';
    case 'mpegts-ts':
      return 'Leitor MPEG-TS (mpegts.js MSE)';
    case 'server-remux':
      return 'FFmpeg Remux (Servidor)';
    case 'server-transcode':
      return 'FFmpeg Transcode (Servidor)';
    case 'wasm-remux':
      return 'FFmpeg.wasm Remux (Local)';
    case 'wasm-transcode':
      return 'FFmpeg.wasm H.264 (Local)';
    case 'wasm-webm':
      return 'FFmpeg.wasm WebM/VP8 (Local)';
    default:
      return 'Nativo HTML5';
  }
}

/**
 * Inspects the first 256 KB of a local .flv/.f4v file in pure JS (<2 ms)
 * to identify the exact video/audio codecs before deciding between mpegts.js MSE
 * vs FFmpeg (Server or WebAssembly). Prevents black-screen / silent hangs on
 * legacy Sorenson FLV1, On2 VP6, Nellymoser, ADPCM, or Speex streams.
 */
export async function probeFlvCodecs(file: File): Promise<FlvProbeInfo | null> {
  try {
    const sliceLen = Math.min(file.size, 256 * 1024);
    if (sliceLen < 13) return null;
    const buf = await file.slice(0, sliceLen).arrayBuffer();
    const bytes = new Uint8Array(buf);

    // Check 'FLV' magic header (0x46 0x4C 0x56)
    if (bytes[0] !== 0x46 || bytes[1] !== 0x4c || bytes[2] !== 0x56) {
      // Could be an ISO BMFF (.f4v) container or renamed MP4
      if (
        sliceLen >= 12 &&
        bytes[4] === 0x66 &&
        bytes[5] === 0x74 &&
        bytes[6] === 0x79 &&
        bytes[7] === 0x70
      ) {
        return {
          isValidFlv: false,
          hasVideo: true,
          hasAudio: true,
          videoCodecId: 7,
          videoCodecName: 'F4V / ISO-MP4',
          audioFormatId: 10,
          audioFormatName: 'AAC',
          mseCompatible: false,
          remuxCompatible: true,
          summary: 'F4V (ISO-MP4)',
        };
      }
      return null;
    }

    const flags = bytes[4];
    const hasAudioFlag = (flags & 0x04) !== 0;
    const hasVideoFlag = (flags & 0x01) !== 0;
    const dataOffset =
      ((bytes[5] << 24) | (bytes[6] << 16) | (bytes[7] << 8) | bytes[8]) >>> 0;

    let offset = dataOffset + 4; // Skip Header + PreviousTagSize0 (4 bytes)
    let videoCodecId: number | null = null;
    let audioFormatId: number | null = null;
    let tagsInspected = 0;

    while (offset + 15 < bytes.length && tagsInspected < 40) {
      const tagType = bytes[offset] & 0x1f;
      const dataSize =
        (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
      const payloadStart = offset + 11;

      if (payloadStart >= bytes.length) break;

      if (tagType === 9 && videoCodecId === null && dataSize >= 1) {
        // Video tag: lower 4 bits = CodecID (bits 0..3), upper 4 bits = FrameType
        const firstByte = bytes[payloadStart];
        const isExHeader = (firstByte & 0x80) !== 0;
        if (isExHeader && payloadStart + 4 < bytes.length) {
          // Enhanced RTMP/FLV (FourCC: hvc1, av01, vp09)
          const fourcc = String.fromCharCode(
            bytes[payloadStart + 1],
            bytes[payloadStart + 2],
            bytes[payloadStart + 3],
            bytes[payloadStart + 4]
          );
          videoCodecId = fourcc === 'hvc1' ? 12 : 99;
        } else {
          videoCodecId = firstByte & 0x0f;
        }
      } else if (tagType === 8 && audioFormatId === null && dataSize >= 1) {
        // Audio tag: upper 4 bits = SoundFormat
        audioFormatId = (bytes[payloadStart] >> 4) & 0x0f;
      }

      if (
        (videoCodecId !== null || !hasVideoFlag) &&
        (audioFormatId !== null || !hasAudioFlag)
      ) {
        break;
      }

      const nextOffset = payloadStart + dataSize + 4;
      if (nextOffset <= offset) break;
      offset = nextOffset;
      tagsInspected += 1;
    }

    const videoCodecName =
      videoCodecId !== null
        ? FLV_VIDEO_CODECS[videoCodecId] ?? `Codec #${videoCodecId}`
        : null;
    const audioFormatName =
      audioFormatId !== null
        ? FLV_AUDIO_FORMATS[audioFormatId] ?? `Áudio #${audioFormatId}`
        : null;

    // mpegts.js MSE only reliably plays H.264 (7) + AAC (10) or MP3 (2)
    const videoMseOk = videoCodecId === null || videoCodecId === 7;
    const audioMseOk =
      audioFormatId === null || audioFormatId === 10 || audioFormatId === 2;
    const mseCompatible = videoMseOk && audioMseOk && (videoCodecId === 7 || audioFormatId !== null);
    const remuxCompatible = videoCodecId === 7;

    const parts = [videoCodecName, audioFormatName].filter(Boolean);
    return {
      isValidFlv: true,
      hasVideo: hasVideoFlag || videoCodecId !== null,
      hasAudio: hasAudioFlag || audioFormatId !== null,
      videoCodecId,
      videoCodecName,
      audioFormatId,
      audioFormatName,
      mseCompatible,
      remuxCompatible,
      summary: parts.length > 0 ? parts.join(' + ') : 'FLV (codec não identificado)',
    };
  } catch {
    return null;
  }
}

/**
 * Attaches mpegts.js directly to a local Blob URL for instant zero-upload playback
 * of .flv, .f4v, .ts, .mts, and .m2ts files in the browser via Media Source Extensions.
 * If the container holds legacy codecs unsupported by MSE (e.g. Sorenson FLV1 / VP6 / Nellymoser),
 * invokes `onFatalError` cleanly so the caller can fall back to FFmpeg (Server or WASM).
 */
export async function attachMpegtsPlayer(
  videoEl: HTMLVideoElement,
  blobUrl: string,
  kind: MpegtsKind,
  callbacks: {
    onReady?: () => void;
    onFatalError: (reason: string) => void;
  }
): Promise<() => void> {
  const mod = await import('mpegts.js');
  const mpegts = mod.default ?? (mod as unknown as typeof mod.default);

  if (!mpegts || typeof mpegts.isSupported !== 'function' || !mpegts.isSupported()) {
    callbacks.onFatalError('MSE / mpegts.js não suportado neste navegador.');
    return () => {};
  }

  let disposed = false;
  let settled = false;
  let sanityTimer: ReturnType<typeof setTimeout> | null = null;

  const player = mpegts.createPlayer(
    {
      type: kind,
      isLive: false,
      url: blobUrl,
    },
    {
      enableWorker: false,
      enableStashBuffer: true,
      autoCleanupSourceBuffer: true,
      accurateSeek: true,
    }
  );

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    if (sanityTimer) {
      clearTimeout(sanityTimer);
      sanityTimer = null;
    }
    videoEl.removeEventListener('loadedmetadata', onLoadedMetadata);
    videoEl.removeEventListener('error', onVideoError);
    try {
      player.pause();
      player.unload();
      player.detachMediaElement();
      player.destroy();
    } catch {
      // Ignore teardown race errors
    }
  };

  const fail = (reason: string) => {
    if (disposed || settled) return;
    settled = true;
    cleanup();
    callbacks.onFatalError(reason);
  };

  const onLoadedMetadata = () => {
    if (disposed || settled) return;
    if (sanityTimer) {
      clearTimeout(sanityTimer);
      sanityTimer = null;
    }
    // Check briefly if MSE only decoded audio (videoWidth === 0 happens on legacy FLV1/VP6 streams)
    sanityTimer = setTimeout(() => {
      if (disposed || settled) return;
      if (videoEl.videoWidth === 0 && videoEl.videoHeight === 0) {
        fail('Codec de vídeo legado (ex.: Sorenson FLV1/VP6) requer decodificação FFmpeg.');
      } else {
        settled = true;
        callbacks.onReady?.();
      }
    }, 350);
  };

  const onVideoError = () => {
    fail('O navegador não conseguiu reproduzir o fluxo MSE deste contêiner.');
  };

  player.on(mpegts.Events.ERROR, (errorType: unknown, errorDetail: unknown) => {
    const detail = [errorType, errorDetail].filter(Boolean).join(': ');
    fail(detail || 'Formato ou codec incompatível com decodificação MSE direta.');
  });

  videoEl.addEventListener('loadedmetadata', onLoadedMetadata);
  videoEl.addEventListener('error', onVideoError);

  // Guard against silent hangs on unsupported codecs (e.g. VP6/FLV1 without error event)
  sanityTimer = setTimeout(() => {
    if (disposed || settled) return;
    if (videoEl.readyState < 1 || (videoEl.videoWidth === 0 && videoEl.videoHeight === 0)) {
      fail('Tempo limite na leitura MSE direta — alternando para decodificador FFmpeg.');
    }
  }, 4000);

  try {
    player.attachMediaElement(videoEl);
    player.load();
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Falha ao iniciar mpegts.js.');
  }

  return cleanup;
}

// --- Singleton Lazy-Loaded Browser FFmpeg (WebAssembly, single-threaded — no COOP/COEP required) ---
let sharedFfmpegPromise: Promise<FFmpeg> | null = null;
let ffmpegQueue: Promise<unknown> = Promise.resolve();

const FFMPEG_CORE_CACHE_NAME = 'localdrive-ffmpeg-wasm-core-v1';
const FFMPEG_CORE_BASES = [
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm',
  'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm',
  'https://esm.sh/@ffmpeg/core@0.12.6/dist/esm',
];

async function fetchCoreAssetBlobUrl(
  url: string,
  mimeType: string,
  onChunkProgress?: (loadedBytes: number, totalBytes: number) => void
): Promise<string> {
  // 1. Check CacheStorage first so subsequent video opens work instantaneously & offline
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(FFMPEG_CORE_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached && cached.ok) {
        const ab = await cached.arrayBuffer();
        return URL.createObjectURL(new Blob([ab], { type: mimeType }));
      }
    } catch {
      // Ignore CacheStorage restrictions
    }
  }

  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ao baixar ${url}`);
  }

  const total = Number(res.headers.get('content-length') || 0);
  let arrayBuffer: ArrayBuffer;

  if (res.body && onChunkProgress && total > 0) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        onChunkProgress(loaded, total);
      }
    }
    const merged = new Uint8Array(loaded);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    arrayBuffer = merged.buffer;
  } else {
    arrayBuffer = await res.arrayBuffer();
  }

  // Persist in CacheStorage for instant offline reuse
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(FFMPEG_CORE_CACHE_NAME);
      await cache.put(
        url,
        new Response(arrayBuffer.slice(0), {
          status: 200,
          headers: { 'Content-Type': mimeType },
        })
      );
    } catch {
      // Ignore quota errors
    }
  }

  return URL.createObjectURL(new Blob([arrayBuffer], { type: mimeType }));
}

async function getBrowserFfmpeg(
  onProgress?: (pct: number, stage: string) => void
): Promise<FFmpeg> {
  if (sharedFfmpegPromise) {
    return sharedFfmpegPromise;
  }

  sharedFfmpegPromise = (async () => {
    onProgress?.(4, 'Carregando motor FFmpeg WebAssembly no navegador...');
    const { FFmpeg: FFmpegCtor } = await import('@ffmpeg/ffmpeg');

    const ffmpeg = new FFmpegCtor();
    let loaded = false;
    let lastErr: unknown = null;

    for (const base of FFMPEG_CORE_BASES) {
      let coreURL: string | null = null;
      let wasmURL: string | null = null;
      try {
        coreURL = await fetchCoreAssetBlobUrl(
          `${base}/ffmpeg-core.js`,
          'text/javascript'
        );
        wasmURL = await fetchCoreAssetBlobUrl(
          `${base}/ffmpeg-core.wasm`,
          'application/wasm',
          (loadedBytes, totalBytes) => {
            const pct = Math.min(10, 4 + Math.round((loadedBytes / totalBytes) * 6));
            const mbLoaded = (loadedBytes / (1024 * 1024)).toFixed(1);
            const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
            onProgress?.(
              pct,
              `Baixando núcleo FFmpeg.wasm (${mbLoaded} / ${mbTotal} MB — cacheado localmente)...`
            );
          }
        );
        onProgress?.(10, 'Inicializando WebAssembly FFmpeg...');
        await ffmpeg.load({ coreURL, wasmURL });
        loaded = true;
        break;
      } catch (err) {
        lastErr = err;
        if (coreURL) URL.revokeObjectURL(coreURL);
        if (wasmURL) URL.revokeObjectURL(wasmURL);
      }
    }

    if (!loaded) {
      sharedFfmpegPromise = null;
      throw new Error(
        lastErr instanceof Error
          ? `Não foi possível carregar FFmpeg WebAssembly: ${lastErr.message}`
          : 'Não foi possível carregar o núcleo FFmpeg WebAssembly no navegador.'
      );
    }

    return ffmpeg;
  })();

  return sharedFfmpegPromise;
}

export interface WasmTranscodeResult {
  blob: Blob;
  blobUrl: string;
  mimeType: string;
  mode: 'wasm-remux' | 'wasm-transcode' | 'wasm-webm';
  suggestedFileName: string;
  audioDropped?: boolean;
}

/**
 * Decodes/remuxes/transcodes ANY non-native or legacy video format (.flv FLV1/VP6/H.264,
 * .avi, .mkv, .wmv, .mov, .vob, .mpg, .mpeg, .3gp, .ts, .m2ts, .rmvb, .divx, etc.)
 * 100% locally in the browser using FFmpeg WebAssembly with resilient multi-pass fallbacks.
 */
export function transcodeVideoInBrowserWasm(
  file: File,
  fileName: string,
  options?: {
    signal?: AbortSignal;
    strategy?: 'auto' | 'remux-first' | 'force-transcode';
    allowRemux?: boolean;
    onProgress?: (pct: number, stage: string) => void;
    /** Which audio track to keep (0:a:N); defaults to the first one. */
    audioStreamIndex?: number;
  }
): Promise<WasmTranscodeResult> {
  const job = ffmpegQueue.then(async (): Promise<WasmTranscodeResult> => {
    const signal = options?.signal;
    const onProgress = options?.onProgress;
    const strategy = options?.strategy ?? 'auto';

    if (signal?.aborted) {
      throw new DOMException('Operação cancelada', 'AbortError');
    }

    // Soft guard for very large files in browser WASM memory (32-bit WASM linear memory limit)
    if (file.size > 450 * 1024 * 1024) {
      throw new Error(
        'Este vídeo excede 450 MB para decodificação em memória do navegador (WASM). Selecione o motor "FFmpeg Servidor" no seletor.'
      );
    }

    const ffmpeg = await getBrowserFfmpeg(onProgress);
    if (signal?.aborted) {
      throw new DOMException('Operação cancelada', 'AbortError');
    }

    const { fetchFile } = await import('@ffmpeg/util');
    const ext = fileName.includes('.')
      ? fileName.split('.').pop()!.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin'
      : 'bin';
    const baseName = fileName.replace(/\.[^.]+$/, '') || 'video';
    const suggestedMp4Name = `${baseName}.mp4`;
    const suggestedWebmName = `${baseName}.webm`;

    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const inputName = `in_${id}.${ext}`;
    const outputMp4 = `out_${id}.mp4`;
    const outputWebm = `out_${id}.webm`;

    const recentLogs: string[] = [];
    let activeStagePrefix = `Convertendo .${ext.toUpperCase()} em WebAssembly`;

    const logListener = ({ message }: { message: string }) => {
      if (!message) return;
      recentLogs.push(message);
      if (recentLogs.length > 25) recentLogs.shift();
    };

    const progressListener = ({ progress }: { progress: number }) => {
      if (signal?.aborted) return;
      if (!Number.isFinite(progress) || progress < 0) return;
      const clamped = Math.max(0, Math.min(99, Math.round(progress * 100)));
      onProgress?.(
        Math.max(14, clamped),
        `${activeStagePrefix} (${clamped}%)...`
      );
    };

    ffmpeg.on('log', logListener);
    ffmpeg.on('progress', progressListener);

    const tryRunPass = async (
      args: string[],
      outFile: string,
      stageLabel: string,
      basePct: number
    ): Promise<Uint8Array | null> => {
      if (signal?.aborted) {
        throw new DOMException('Operação cancelada', 'AbortError');
      }
      await ffmpeg.deleteFile(outFile).catch(() => {});
      activeStagePrefix = stageLabel;
      onProgress?.(basePct, `${stageLabel}...`);
      try {
        const exitCode = await ffmpeg.exec(args);
        if (exitCode !== 0) return null;
        const data = await ffmpeg.readFile(outFile);
        if (data instanceof Uint8Array && data.byteLength > 1024) {
          return data;
        }
        return null;
      } catch {
        return null;
      }
    };

    try {
      onProgress?.(12, `Lendo "${fileName}" para a memória do FFmpeg.wasm...`);
      const fileBytes = await fetchFile(file);
      if (signal?.aborted) {
        throw new DOMException('Operação cancelada', 'AbortError');
      }
      await ffmpeg.writeFile(inputName, fileBytes);

      let outBytes: Uint8Array | null = null;
      let mode: 'wasm-remux' | 'wasm-transcode' | 'wasm-webm' = 'wasm-transcode';
      let mimeType = 'video/mp4';
      let suggestedFileName = suggestedMp4Name;
      let audioDropped = false;

      const shouldTryRemux =
        strategy === 'remux-first' ||
        (strategy === 'auto' &&
          (options?.allowRemux ?? REMUX_FRIENDLY_EXTENSIONS.has(ext)));

      // Pass 1: Fast video stream-copy remux (only for H.264-compatible containers)
      if (shouldTryRemux) {
        outBytes = await tryRunPass(
          [
            '-y',
            '-fflags',
            '+genpts',
            '-i',
            inputName,
            '-map',
            '0:v:0?',
            '-map',
            `0:a:${options?.audioStreamIndex ?? 0}?`,
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-b:a',
            '160k',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-movflags',
            '+faststart',
            outputMp4,
          ],
          outputMp4,
          `Remux rápido de .${ext.toUpperCase()} para MP4`,
          18
        );
        if (outBytes) {
          mode = 'wasm-remux';
        }
      }

      // Pass 2: Full universal H.264 Baseline/Main + AAC transcode (handles FLV1, VP6, DivX, WMV, VOB, MPEG-2, 3GP, etc.)
      if (!outBytes) {
        outBytes = await tryRunPass(
          [
            '-y',
            '-fflags',
            '+genpts+igndts',
            '-err_detect',
            'ignore_err',
            '-i',
            inputName,
            '-map',
            '0:v:0?',
            '-map',
            `0:a:${options?.audioStreamIndex ?? 0}?`,
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v',
            'libx264',
            '-profile:v',
            'baseline',
            '-level',
            '3.1',
            '-preset',
            'ultrafast',
            '-crf',
            '24',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '160k',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-movflags',
            '+faststart',
            outputMp4,
          ],
          outputMp4,
          `Decodificando .${ext.toUpperCase()} legado para H.264/AAC (WASM)`,
          22
        );
        if (outBytes) {
          mode = 'wasm-transcode';
        }
      }

      // Pass 3: Resilient CFR + audio async repair for damaged/variable-fps FLV timestamps
      if (!outBytes) {
        outBytes = await tryRunPass(
          [
            '-y',
            '-fflags',
            '+genpts+igndts+discardcorrupt',
            '-err_detect',
            'ignore_err',
            '-i',
            inputName,
            '-map',
            '0:v:0?',
            '-map',
            `0:a:${options?.audioStreamIndex ?? 0}?`,
            '-vsync',
            'cfr',
            '-r',
            '25',
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-crf',
            '26',
            '-pix_fmt',
            'yuv420p',
            '-af',
            'aresample=async=1:first_pts=0',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-movflags',
            '+faststart',
            outputMp4,
          ],
          outputMp4,
          `Reconstruindo timestamps legados de .${ext.toUpperCase()} (WASM)`,
          30
        );
        if (outBytes) {
          mode = 'wasm-transcode';
        }
      }

      // Pass 4: Video-only H.264 recovery if audio codec (e.g. corrupt Nellymoser/ADPCM) blocked muxing
      if (!outBytes) {
        outBytes = await tryRunPass(
          [
            '-y',
            '-fflags',
            '+genpts+igndts+discardcorrupt',
            '-err_detect',
            'ignore_err',
            '-i',
            inputName,
            '-map',
            '0:v:0',
            '-an',
            '-vsync',
            'cfr',
            '-r',
            '25',
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-crf',
            '25',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            outputMp4,
          ],
          outputMp4,
          `Recuperando trilha de vídeo de .${ext.toUpperCase()} (WASM)`,
          40
        );
        if (outBytes) {
          mode = 'wasm-transcode';
          audioDropped = true;
        }
      }

      // Pass 5: Secondary WebAssembly codec pipeline (WebM VP8 + Vorbis) if libx264 failed completely
      if (!outBytes) {
        outBytes = await tryRunPass(
          [
            '-y',
            '-fflags',
            '+genpts+igndts+discardcorrupt',
            '-i',
            inputName,
            '-map',
            '0:v:0?',
            '-map',
            `0:a:${options?.audioStreamIndex ?? 0}?`,
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v',
            'libvpx',
            '-deadline',
            'realtime',
            '-cpu-used',
            '8',
            '-b:v',
            '1200k',
            '-c:a',
            'libvorbis',
            outputWebm,
          ],
          outputWebm,
          `Fallback WebAssembly WebM/VP8 para .${ext.toUpperCase()}`,
          45
        );
        if (outBytes) {
          mode = 'wasm-webm';
          mimeType = 'video/webm';
          suggestedFileName = suggestedWebmName;
        }
      }

      if (signal?.aborted) {
        throw new DOMException('Operação cancelada', 'AbortError');
      }

      if (!outBytes || outBytes.byteLength < 256) {
        const errHint = recentLogs
          .filter((l) => /error|invalid|unsupported|could not|failed/i.test(l))
          .slice(-2)
          .join(' | ');
        throw new Error(
          errHint
            ? `FFmpeg.wasm não conseguiu decodificar .${ext.toUpperCase()}: ${errHint}`
            : `Não foi possível decodificar este arquivo .${ext.toUpperCase()} (arquivo corrompido ou codec não suportado).`
        );
      }

      onProgress?.(98, 'Finalizando reprodução local...');
      const copy = new Uint8Array(outBytes.byteLength);
      copy.set(outBytes);
      const blob = new Blob([copy.buffer], { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      return {
        blob,
        blobUrl,
        mimeType,
        mode,
        suggestedFileName,
        audioDropped,
      };
    } finally {
      ffmpeg.off('log', logListener);
      ffmpeg.off('progress', progressListener);
      await ffmpeg.deleteFile(inputName).catch(() => {});
      await ffmpeg.deleteFile(outputMp4).catch(() => {});
      await ffmpeg.deleteFile(outputWebm).catch(() => {});
    }
  });

  // Ensure queue always recovers even if one job fails or aborts
  ffmpegQueue = job.catch(() => {});
  return job;
}

export async function extractAudioWithBrowserWasm(
  file: File,
  options: {
    bitrate?: '128' | '192' | '320';
    startTime?: number;
    endTime?: number;
    signal?: AbortSignal;
    onProgress?: (p: { progress: number; message: string }) => void;
  } = {}
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const { bitrate = '192', startTime = 0, endTime = 0, signal, onProgress } = options;
  if (signal?.aborted) {
    throw new DOMException('Operação cancelada', 'AbortError');
  }

  const job = ffmpegQueue.then(async () => {
    const ffmpeg = await getBrowserFfmpeg((pct, msg) =>
      onProgress?.({ progress: pct, message: msg })
    );
    const { fetchFile } = await import('@ffmpeg/util');
    const safeExt = (file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
    const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const inputName = `aud_in_${uid}.${safeExt}`;
    const outputName = `aud_out_${uid}.mp3`;
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'audio';

    const progressListener = ({ progress }: { progress: number }) => {
      if (signal?.aborted) return;
      const pct = Math.max(10, Math.min(96, Math.round(15 + progress * 80)));
      onProgress?.({ progress: pct, message: `Extraindo áudio MP3 (${pct}%)...` });
    };

    ffmpeg.on('progress', progressListener);
    try {
      onProgress?.({ progress: 12, message: 'Lendo mídia para extração de áudio...' });
      await ffmpeg.writeFile(inputName, await fetchFile(file));

      const trimArgs: string[] = [];
      if (startTime > 0) trimArgs.push('-ss', startTime.toFixed(3));
      if (endTime > startTime + 0.2) trimArgs.push('-t', (endTime - startTime).toFixed(3));

      const code = await ffmpeg.exec([
        '-y',
        ...trimArgs,
        '-i',
        inputName,
        '-vn',
        '-c:a',
        'libmp3lame',
        '-b:a',
        `${bitrate}k`,
        '-ar',
        '44100',
        outputName,
      ]);

      if (signal?.aborted) {
        throw new DOMException('Operação cancelada', 'AbortError');
      }
      if (code !== 0) {
        throw new Error('FFmpeg.wasm não conseguiu extrair a faixa de áudio deste arquivo.');
      }

      const raw = (await ffmpeg.readFile(outputName)) as Uint8Array;
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      return {
        blob: new Blob([copy.buffer], { type: 'audio/mpeg' }),
        fileName: `${baseName}_audio.mp3`,
        mimeType: 'audio/mpeg',
      };
    } finally {
      ffmpeg.off('progress', progressListener);
      await ffmpeg.deleteFile(inputName).catch(() => {});
      await ffmpeg.deleteFile(outputName).catch(() => {});
    }
  });

  ffmpegQueue = job.catch(() => {});
  return job;
}

export async function decodeAudioToWavWithBrowserWasm(
  file: File,
  options: {
    signal?: AbortSignal;
    onProgress?: (p: { progress: number; message: string }) => void;
  } = {}
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const { signal, onProgress } = options;
  if (signal?.aborted) {
    throw new DOMException('Operação cancelada', 'AbortError');
  }

  const job = ffmpegQueue.then(async () => {
    const ffmpeg = await getBrowserFfmpeg((pct, msg) =>
      onProgress?.({ progress: pct, message: msg })
    );
    const { fetchFile } = await import('@ffmpeg/util');
    const safeExt =
      (file.name.split('.').pop() || 'opus')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '') || 'opus';
    const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const inputName = `wav_in_${uid}.${safeExt}`;
    const outputName = `wav_out_${uid}.wav`;
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'audio';

    const progressListener = ({ progress }: { progress: number }) => {
      if (signal?.aborted) return;
      const pct = Math.max(10, Math.min(96, Math.round(15 + progress * 80)));
      onProgress?.({ progress: pct, message: `Decodificando áudio (${pct}%)...` });
    };

    ffmpeg.on('progress', progressListener);
    try {
      onProgress?.({ progress: 12, message: 'Lendo arquivo de áudio Opus...' });
      await ffmpeg.writeFile(inputName, await fetchFile(file));

      const code = await ffmpeg.exec([
        '-y',
        '-i',
        inputName,
        '-vn',
        '-c:a',
        'pcm_s16le',
        '-ar',
        '48000',
        outputName,
      ]);

      if (signal?.aborted) {
        throw new DOMException('Operação cancelada', 'AbortError');
      }
      if (code !== 0) {
        throw new Error('FFmpeg.wasm não conseguiu decodificar este arquivo de áudio.');
      }

      const raw = (await ffmpeg.readFile(outputName)) as Uint8Array;
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      return {
        blob: new Blob([copy.buffer], { type: 'audio/wav' }),
        fileName: `${baseName}.wav`,
        mimeType: 'audio/wav',
      };
    } finally {
      ffmpeg.off('progress', progressListener);
      await ffmpeg.deleteFile(inputName).catch(() => {});
      await ffmpeg.deleteFile(outputName).catch(() => {});
    }
  });

  ffmpegQueue = job.catch(() => {});
  return job;
}

export async function trimVideoWithBrowserWasm(
  file: File,
  options: {
    startTime: number;
    endTime: number;
    signal?: AbortSignal;
    onProgress?: (p: { progress: number; message: string }) => void;
  }
): Promise<{ blob: Blob; fileName: string; mimeType: string }> {
  const { startTime, endTime, signal, onProgress } = options;
  if (signal?.aborted) {
    throw new DOMException('Operação cancelada', 'AbortError');
  }

  const job = ffmpegQueue.then(async () => {
    const ffmpeg = await getBrowserFfmpeg((pct, msg) =>
      onProgress?.({ progress: pct, message: msg })
    );
    const { fetchFile } = await import('@ffmpeg/util');
    const safeExt = (file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
    const uid = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const inputName = `trim_in_${uid}.${safeExt}`;
    const outputName = `trim_out_${uid}.mp4`;
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'video';

    const progressListener = ({ progress }: { progress: number }) => {
      if (signal?.aborted) return;
      const pct = Math.max(10, Math.min(96, Math.round(15 + progress * 80)));
      onProgress?.({ progress: pct, message: `Cortando vídeo no navegador (${pct}%)...` });
    };

    ffmpeg.on('progress', progressListener);
    try {
      onProgress?.({ progress: 12, message: 'Carregando vídeo para recorte local...' });
      await ffmpeg.writeFile(inputName, await fetchFile(file));

      const trimArgs: string[] = [];
      if (startTime > 0) trimArgs.push('-ss', startTime.toFixed(3));
      if (endTime > startTime + 0.2) trimArgs.push('-t', (endTime - startTime).toFixed(3));

      // Fast copy first, then libx264 fallback
      let exitCode = await ffmpeg.exec([
        '-y',
        ...trimArgs,
        '-i',
        inputName,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        outputName,
      ]);

      if (exitCode !== 0 && !signal?.aborted) {
        onProgress?.({ progress: 25, message: 'Recodificando trecho para MP4 universal...' });
        exitCode = await ffmpeg.exec([
          '-y',
          ...trimArgs,
          '-i',
          inputName,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '24',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          '-movflags',
          '+faststart',
          outputName,
        ]);
      }

      if (signal?.aborted) {
        throw new DOMException('Operação cancelada', 'AbortError');
      }
      if (exitCode !== 0) {
        throw new Error('FFmpeg.wasm não conseguiu recortar este vídeo.');
      }

      const raw = (await ffmpeg.readFile(outputName)) as Uint8Array;
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      return {
        blob: new Blob([copy.buffer], { type: 'video/mp4' }),
        fileName: `${baseName}_cortado.mp4`,
        mimeType: 'video/mp4',
      };
    } finally {
      ffmpeg.off('progress', progressListener);
      await ffmpeg.deleteFile(inputName).catch(() => {});
      await ffmpeg.deleteFile(outputName).catch(() => {});
    }
  });

  ffmpegQueue = job.catch(() => {});
  return job;
}


// ---------------------------------------------------------------------------
// Embedded tracks: audio languages, subtitles and chapters inside MKV/MP4
// ---------------------------------------------------------------------------

export interface MediaStreamInfo {
  /** Index among streams of the same kind (0:a:N / 0:s:N). */
  index: number;
  kind: 'video' | 'audio' | 'subtitle';
  codec: string;
  language: string | null;
  title: string | null;
  isDefault: boolean;
  /** Short technical description ("aac, 48000 Hz, stereo"). */
  detail: string;
}

export interface MediaChapter {
  start: number;
  end: number;
  title: string;
}

export interface MediaProbeResult {
  durationSec: number | null;
  streams: MediaStreamInfo[];
  chapters: MediaChapter[];
  videoCodec: string | null;
}

/** Subtitle codecs that are pictures, not text (cannot become .vtt). */
export const IMAGE_SUBTITLE_CODECS = new Set(['hdmv_pgs_subtitle', 'pgssub', 'dvd_subtitle', 'dvdsub', 'dvb_subtitle', 'xsub']);

/** Parses the stream listing ffmpeg prints for `-i file`. Pure; unit tested. */
export function parseFfmpegProbeLog(lines: string[]): MediaProbeResult {
  const result: MediaProbeResult = { durationSec: null, streams: [], chapters: [], videoCodec: null };
  const counters = { video: 0, audio: 0, subtitle: 0 };
  let current: { kind: 'stream'; s: MediaStreamInfo } | { kind: 'chapter'; c: MediaChapter } | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\r/g, '');
    const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
    if (dur && result.durationSec === null) {
      result.durationSec = Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]);
      continue;
    }
    const ch = /Chapter #\d+:\d+:\s*start\s*([\d.]+),\s*end\s*([\d.]+)/.exec(line);
    if (ch) {
      const c: MediaChapter = { start: Number(ch[1]), end: Number(ch[2]), title: '' };
      result.chapters.push(c);
      current = { kind: 'chapter', c };
      continue;
    }
    const st = /Stream #\d+:\d+(?:\[[^\]]*\])?(?:\(([a-zA-Z-]+)\))?(?:\[[^\]]*\])?:\s*(Video|Audio|Subtitle):\s*([^\s,(]+)([^\n]*)$/.exec(line);
    if (st) {
      const kind = st[2].toLowerCase() as 'video' | 'audio' | 'subtitle';
      const lang = st[1] && st[1] !== 'und' ? st[1] : null;
      const rest = st[4];
      const s: MediaStreamInfo = {
        index: counters[kind]++,
        kind,
        codec: st[3].toLowerCase(),
        language: lang,
        title: null,
        isDefault: /\(default\)/.test(rest),
        detail: `${st[3]}${rest.replace(/\(default\)|\(forced\)|\(attached pic\)/g, '').replace(/\s+/g, ' ').replace(/\s*,\s*$/, '')}`.trim(),
      };
      if (kind === 'video' && /attached pic/.test(rest)) {
        counters.video--;
        current = null;
        continue;
      }
      if (kind === 'video' && !result.videoCodec) result.videoCodec = s.codec;
      result.streams.push(s);
      current = { kind: 'stream', s };
      continue;
    }
    const title = /^\s+title\s*:\s*(.+)$/.exec(line);
    if (title && current) {
      if (current.kind === 'chapter') current.c.title = title[1].trim();
      else current.s.title = title[1].trim();
      continue;
    }
    if (/^\s*(Input|Output) #|^\s*Stream mapping/.test(line)) current = null;
  }
  result.chapters = result.chapters.map((c, i) => ({ ...c, title: c.title || `Capítulo ${i + 1}` }));
  return result;
}

/** Plain-language explanation for codecs browsers commonly cannot play. */
export function describeUnsupportedCodec(codec: string | null | undefined): string | null {
  switch ((codec ?? '').toLowerCase()) {
    case 'hevc':
    case 'h265':
      return 'Este vídeo usa HEVC (H.265). O Chrome e o Edge só tocam HEVC quando o computador tem decodificação por hardware; no Firefox não funciona. Converter para MP4 (H.264) resolve.';
    case 'av1':
      return 'Este vídeo usa AV1. Navegadores e computadores mais antigos não decodificam AV1; atualize o navegador ou converta para MP4 (H.264).';
    case 'mpeg4':
    case 'msmpeg4v3':
    case 'msmpeg4v2':
      return 'Este vídeo usa MPEG-4 Parte 2 (DivX/Xvid), que nenhum navegador toca diretamente. É preciso converter (o LocalDrive faz isso sozinho, mas leva um tempo).';
    case 'wmv1':
    case 'wmv2':
    case 'wmv3':
    case 'vc1':
      return 'Este vídeo usa Windows Media (WMV/VC-1), que navegadores não tocam. É preciso converter.';
    case 'mpeg2video':
      return 'Este vídeo usa MPEG-2 (DVD), que navegadores não tocam. É preciso converter.';
    default:
      return null;
  }
}

async function withMountedInput<T>(
  ffmpeg: FFmpeg,
  file: File,
  run: (inputPath: string) => Promise<T>
): Promise<T> {
  const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const dir = `/in_${id}`;
  // WORKERFS reads the file in place, so large films are not copied into memory.
  try {
    const { FFFSType } = await import('@ffmpeg/ffmpeg');
    await ffmpeg.createDir(dir);
    const safeFile = new File([file], `input.${(file.name.split('.').pop() || 'bin').replace(/[^a-z0-9]/gi, '')}`, { type: file.type });
    await ffmpeg.mount(FFFSType.WORKERFS, { files: [safeFile] }, dir);
    try {
      return await run(`${dir}/${safeFile.name}`);
    } finally {
      await ffmpeg.unmount(dir).catch(() => {});
      await ffmpeg.deleteDir(dir).catch(() => {});
    }
  } catch (mountErr) {
    if (file.size > 450 * 1024 * 1024) throw mountErr;
    const { fetchFile } = await import('@ffmpeg/util');
    const name = `in_${id}.${(file.name.split('.').pop() || 'bin').replace(/[^a-z0-9]/gi, '')}`;
    await ffmpeg.writeFile(name, await fetchFile(file));
    try {
      return await run(name);
    } finally {
      await ffmpeg.deleteFile(name).catch(() => {});
    }
  }
}

/** Lists the audio, subtitle and chapter tracks inside a video file. */
export function probeMediaStreams(
  file: File,
  onProgress?: (pct: number, stage: string) => void
): Promise<MediaProbeResult> {
  const job = ffmpegQueue.then(async () => {
    const ffmpeg = await getBrowserFfmpeg(onProgress);
    const logs: string[] = [];
    const listener = ({ message }: { message: string }) => {
      if (message) logs.push(message);
    };
    ffmpeg.on('log', listener);
    try {
      await withMountedInput(ffmpeg, file, async (input) => {
        // Exits with an error ("no output file") but prints the stream list first.
        await ffmpeg.exec(['-hide_banner', '-i', input]).catch(() => 1);
      });
    } finally {
      ffmpeg.off('log', listener);
    }
    return parseFfmpegProbeLog(logs.flatMap((l) => l.split('\n')));
  });
  ffmpegQueue = job.catch(() => {});
  return job;
}

/** Converts one embedded subtitle track to WebVTT text. */
export function extractSubtitleStream(
  file: File,
  subtitleIndex: number,
  codec: string,
  onProgress?: (pct: number, stage: string) => void
): Promise<string> {
  if (IMAGE_SUBTITLE_CODECS.has(codec.toLowerCase())) {
    return Promise.reject(
      new Error('Esta legenda é feita de imagens (PGS/VobSub, comum em Blu-ray e DVD) e não pode ser convertida em texto no navegador.')
    );
  }
  const job = ffmpegQueue.then(async () => {
    const ffmpeg = await getBrowserFfmpeg(onProgress);
    const out = `sub_${Date.now().toString(36)}.vtt`;
    await withMountedInput(ffmpeg, file, async (input) => {
      const code = await ffmpeg.exec(['-hide_banner', '-y', '-i', input, '-map', `0:s:${subtitleIndex}`, '-f', 'webvtt', out]);
      if (code !== 0) throw new Error('O FFmpeg não conseguiu extrair esta legenda.');
    });
    const data = await ffmpeg.readFile(out, 'utf8');
    await ffmpeg.deleteFile(out).catch(() => {});
    return typeof data === 'string' ? data : new TextDecoder().decode(data);
  });
  ffmpegQueue = job.catch(() => {});
  return job;
}
