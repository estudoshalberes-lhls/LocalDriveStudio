/// <reference lib="webworker" />

interface ThumbWorkerRequest {
  id: number;
  file: Blob;
  maxSide: number;
  quality: number;
}

interface ThumbWorkerResponse {
  id: number;
  blob?: Blob;
  error?: string;
}

self.onmessage = async (event: MessageEvent<ThumbWorkerRequest>) => {
  const { id, file, maxSide, quality } = event.data;
  try {
    if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
      self.postMessage({ id, error: 'OffscreenCanvas unavailable' } satisfies ThumbWorkerResponse);
      return;
    }

    // Decode already downscaled when the engine supports it: a 12 MP photo
    // never materializes at full size just to become a 240px thumbnail.
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file, {
        resizeWidth: maxSide,
        resizeQuality: 'medium',
      });
    } catch {
      bitmap = await createImageBitmap(file);
    }
    try {
      const srcW = bitmap.width;
      const srcH = bitmap.height;
      if (srcW <= 0 || srcH <= 0) {
        self.postMessage({ id, error: 'Invalid bitmap dimensions' } satisfies ThumbWorkerResponse);
        return;
      }

      const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
      const dstW = Math.max(1, Math.round(srcW * scale));
      const dstH = Math.max(1, Math.round(srcH * scale));

      const canvas = new OffscreenCanvas(dstW, dstH);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        self.postMessage({ id, error: '2D context unavailable' } satisfies ThumbWorkerResponse);
        return;
      }

      ctx.drawImage(bitmap, 0, 0, dstW, dstH);

      let outBlob: Blob;
      try {
        outBlob = await canvas.convertToBlob({ type: 'image/webp', quality });
      } catch {
        outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
      }

      self.postMessage({ id, blob: outBlob } satisfies ThumbWorkerResponse);
    } finally {
      bitmap.close();
    }
  } catch (err) {
    self.postMessage({
      id,
      error: err instanceof Error ? err.message : 'Worker thumbnail decode failed',
    } satisfies ThumbWorkerResponse);
  }
};
