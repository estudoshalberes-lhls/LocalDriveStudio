
export async function decodeMediaAudioBuffer(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Seu navegador não suporta Web Audio API para decodificar áudio.');
  }
  const ctx = new AudioCtx();
  try {
    return await ctx.decodeAudioData(arrayBuffer);
  } catch {
    throw new Error(
      'Não foi possível decodificar a faixa de áudio deste arquivo no navegador. Verifique se ele possui áudio e codec compatível (MP4/AAC, WebM/Opus, MP3, WAV).'
    );
  } finally {
    await ctx.close().catch(() => {});
  }
}

function floatToInt16(float32: Float32Array): Int16Array {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export async function encodeAudioBufferToMp3Blob(
  buffer: AudioBuffer,
  options?: {
    startSec?: number;
    endSec?: number;
    kbps?: number;
    signal?: AbortSignal;
    onProgress?: (pct: number) => void;
  }
): Promise<Blob> {
  const sampleRate = buffer.sampleRate;
  const totalSamples = buffer.length;
  const startSample = Math.max(
    0,
    Math.min(totalSamples - 1, Math.floor((options?.startSec ?? 0) * sampleRate))
  );
  const endSample = Math.max(
    startSample + 1,
    Math.min(
      totalSamples,
      options?.endSec !== undefined
        ? Math.floor(options.endSec * sampleRate)
        : totalSamples
    )
  );
  const sliceLen = endSample - startSample;
  const channels = buffer.numberOfChannels >= 2 ? 2 : 1;
  const kbps = options?.kbps ?? 192;

  const leftFloat = buffer.getChannelData(0).subarray(startSample, endSample);
  const rightFloat =
    channels === 2
      ? buffer.getChannelData(1).subarray(startSample, endSample)
      : null;

  const leftInt16 = floatToInt16(leftFloat);
  const rightInt16 = rightFloat ? floatToInt16(rightFloat) : undefined;

  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const encoder = new Mp3Encoder(channels, sampleRate, kbps);
  const blockSize = 1152;
  const mp3Chunks: Uint8Array[] = [];
  let frameCounter = 0;

  for (let i = 0; i < sliceLen; i += blockSize) {
    if (options?.signal?.aborted) {
      throw new DOMException('Conversão cancelada pelo usuário.', 'AbortError');
    }
    const end = Math.min(i + blockSize, sliceLen);
    const leftChunk = leftInt16.subarray(i, end);
    const rightChunk = rightInt16 ? rightInt16.subarray(i, end) : undefined;
    const encoded = encoder.encodeBuffer(leftChunk, rightChunk);
    if (encoded.length > 0) {
      mp3Chunks.push(new Uint8Array(encoded));
    }
    frameCounter += 1;
    if (frameCounter % 60 === 0) {
      options?.onProgress?.(
        Math.min(98, Math.round((end / sliceLen) * 100))
      );
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Chunks.push(new Uint8Array(flushed));
  }
  options?.onProgress?.(100);
  const blobParts: BlobPart[] = mp3Chunks.map((chunk) => {
    const copy = new Uint8Array(chunk.byteLength);
    copy.set(chunk);
    return copy.buffer;
  });
  return new Blob(blobParts, { type: 'audio/mpeg' });
}

export function encodeAudioBufferToWavBlob(
  buffer: AudioBuffer,
  options?: { startSec?: number; endSec?: number }
): Blob {
  const sampleRate = buffer.sampleRate;
  const totalSamples = buffer.length;
  const startSample = Math.max(
    0,
    Math.min(totalSamples - 1, Math.floor((options?.startSec ?? 0) * sampleRate))
  );
  const endSample = Math.max(
    startSample + 1,
    Math.min(
      totalSamples,
      options?.endSec !== undefined
        ? Math.floor(options.endSec * sampleRate)
        : totalSamples
    )
  );
  const frameCount = endSample - startSample;
  const channels = Math.min(2, buffer.numberOfChannels);
  const bytesPerSample = 2;
  const dataByteLength = frameCount * channels * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(arrayBuffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const ch0 = buffer.getChannelData(0);
  const ch1 = channels === 2 ? buffer.getChannelData(1) : null;
  let offset = 44;
  for (let i = startSample; i < endSample; i++) {
    const s0 = Math.max(-1, Math.min(1, ch0[i]));
    view.setInt16(offset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
    offset += 2;
    if (ch1) {
      const s1 = Math.max(-1, Math.min(1, ch1[i]));
      view.setInt16(offset, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export async function trimVideoToWebmBlob(
  file: File,
  startSec: number,
  endSec: number,
  options?: {
    signal?: AbortSignal;
    onProgress?: (pct: number) => void;
  }
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Gravação de mídia não suportada neste navegador.');
  }

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () =>
        reject(new Error('Não foi possível abrir o vídeo para recorte.'));
    });

    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const safeStart = Math.max(0, Math.min(duration, startSec));
    const safeEnd = Math.max(safeStart + 0.2, Math.min(duration, endSec));

    const captureFn = (
      video as HTMLVideoElement & {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      }
    ).captureStream ??
      (
        video as HTMLVideoElement & {
          mozCaptureStream?: () => MediaStream;
        }
      ).mozCaptureStream;

    if (!captureFn) {
      throw new Error(
        'Seu navegador não suporta captureStream() para recortar vídeo localmente.'
      );
    }

    video.currentTime = safeStart;
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        video.removeEventListener('seeked', onSeeked);
        resolve();
      };
      video.addEventListener('seeked', onSeeked);
    });

    const stream = captureFn.call(video);
    const mimeCandidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const chosenMime =
      mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';

    const recorder = chosenMime
      ? new MediaRecorder(stream, { mimeType: chosenMime, videoBitsPerSecond: 3_000_000 })
      : new MediaRecorder(stream);

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: chosenMime || 'video/webm' }));
      };
      recorder.onerror = () =>
        reject(new Error('Falha ao gravar o trecho recortado do vídeo.'));
    });

    recorder.start(250);
    await video.play();

    await new Promise<void>((resolve, reject) => {
      const checkInterval = window.setInterval(() => {
        if (options?.signal?.aborted) {
          window.clearInterval(checkInterval);
          video.pause();
          if (recorder.state !== 'inactive') recorder.stop();
          reject(new DOMException('Recorte cancelado.', 'AbortError'));
          return;
        }
        const pct = Math.min(
          99,
          Math.max(
            0,
            Math.round(
              ((video.currentTime - safeStart) / Math.max(0.1, safeEnd - safeStart)) *
                100
            )
          )
        );
        options?.onProgress?.(pct);
        if (video.currentTime >= safeEnd || video.ended) {
          window.clearInterval(checkInterval);
          video.pause();
          if (recorder.state !== 'inactive') recorder.stop();
          resolve();
        }
      }, 80);
    });

    const blob = await donePromise;
    options?.onProgress?.(100);
    return blob;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
