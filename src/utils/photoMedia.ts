import type { LocalEntry } from '../types/files';
import { resolveRenderableImageBlob } from './heicHelper';

export interface PhotoThumbData {
  url: string;
  width: number;
  height: number;
  aspectRatio: number;
  failed?: boolean;
}

const MAX_CONCURRENT_THUMB_JOBS = 4;
let activeThumbJobs = 0;
const thumbQueue: Array<() => void> = [];

function runWithThumbSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeThumbJobs += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeThumbJobs = Math.max(0, activeThumbJobs - 1);
          const next = thumbQueue.shift();
          if (next) next();
        });
    };
    if (activeThumbJobs < MAX_CONCURRENT_THUMB_JOBS) {
      start();
    } else {
      thumbQueue.push(start);
    }
  });
}

export function revokePhotoThumbUrl(url?: string | null): void {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
}

function upgradeGoogleThumbnailSize(url: string, targetEdge: number): string {
  // Google Drive thumbnailLink typically ends in "=s220"
  if (/=s\d+$/i.test(url)) {
    return url.replace(/=s\d+$/i, `=s${Math.max(220, Math.min(800, targetEdge))}`);
  }
  return url;
}

/**
 * Generates a lightweight downscaled JPEG thumbnail URL along with natural
 * dimensions and aspect ratio, throttled to a small worker pool so large
 * photo folders scroll smoothly without memory spikes.
 * For Google Drive entries with `externalThumbnailUrl`, loads the lightweight
 * remote thumbnail first and falls back to full blob decoding if needed.
 */
export async function buildPhotoThumbnail(
  entry: LocalEntry,
  maxEdge = 480
): Promise<PhotoThumbData> {
  return runWithThumbSlot(async () => {
    if (entry.externalThumbnailUrl) {
      const remoteUrl = upgradeGoogleThumbnailSize(
        entry.externalThumbnailUrl,
        maxEdge
      );
      try {
        const remoteImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.referrerPolicy = 'no-referrer';
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Falha ao carregar miniatura remota'));
          el.src = remoteUrl;
        });
        const natW = remoteImg.naturalWidth || remoteImg.width || 1;
        const natH = remoteImg.naturalHeight || remoteImg.height || 1;
        return {
          url: remoteUrl,
          width: natW,
          height: natH,
          aspectRatio: natW / Math.max(1, natH),
        };
      } catch {
        // Fall through to externalFileLoader decoding
      }
    }

    const { blob } = await resolveRenderableImageBlob(entry);
    const ext = entry.extension.toLowerCase();
    const srcUrl = URL.createObjectURL(blob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Falha ao decodificar miniatura'));
        el.src = srcUrl;
      });

      const natW = img.naturalWidth || img.width || 1;
      const natH = img.naturalHeight || img.height || 1;
      const aspectRatio = natW / Math.max(1, natH);

      if (ext === 'svg' || ext === 'gif' || Math.max(natW, natH) <= maxEdge) {
        return { url: srcUrl, width: natW, height: natH, aspectRatio };
      }

      const ratio = maxEdge / Math.max(natW, natH);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(natW * ratio));
      canvas.height = Math.max(1, Math.round(natH * ratio));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { url: srcUrl, width: natW, height: natH, aspectRatio };
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const thumbBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84)
      );
      if (!thumbBlob) {
        return { url: srcUrl, width: natW, height: natH, aspectRatio };
      }
      URL.revokeObjectURL(srcUrl);
      return {
        url: URL.createObjectURL(thumbBlob),
        width: natW,
        height: natH,
        aspectRatio,
      };
    } catch {
      return { url: srcUrl, width: 1, height: 1, aspectRatio: 1 };
    }
  });
}

export function formatAspectRatioLabel(w: number, h: number): string {
  if (!w || !h) return '';
  const ratio = w / h;
  const known: Array<[number, string]> = [
    [1, '1:1'],
    [4 / 3, '4:3'],
    [3 / 4, '3:4'],
    [3 / 2, '3:2'],
    [2 / 3, '2:3'],
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [16 / 10, '16:10'],
    [5 / 4, '5:4'],
    [4 / 5, '4:5'],
    [21 / 9, '21:9'],
  ];
  for (const [target, label] of known) {
    if (Math.abs(ratio - target) < 0.04) return label;
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(w, h);
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  return ratio >= 1 ? `${ratio.toFixed(2)}:1` : `1:${(1 / ratio).toFixed(2)}`;
}

/**
 * Computes and draws a smooth RGB + Luminance histogram from an HTMLImageElement
 * onto a target canvas element.
 */
export function drawImageHistogram(
  img: HTMLImageElement,
  canvas: HTMLCanvasElement
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const sampleCanvas = document.createElement('canvas');
  const maxSample = 200;
  const natW = img.naturalWidth || img.width || 1;
  const natH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxSample / Math.max(natW, natH));
  const sw = Math.max(1, Math.round(natW * scale));
  const sh = Math.max(1, Math.round(natH * scale));
  sampleCanvas.width = sw;
  sampleCanvas.height = sh;

  const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return;
  sCtx.drawImage(img, 0, 0, sw, sh);

  let data: Uint8ClampedArray;
  try {
    data = sCtx.getImageData(0, 0, sw, sh).data;
  } catch {
    return;
  }

  const bins = 64;
  const rBins = new Uint32Array(bins);
  const gBins = new Uint32Array(bins);
  const bBins = new Uint32Array(bins);
  const lBins = new Uint32Array(bins);

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    rBins[r >> 2] += 1;
    gBins[g >> 2] += 1;
    bBins[b >> 2] += 1;
    lBins[lum >> 2] += 1;
  }

  let peak = 1;
  for (let i = 1; i < bins - 1; i += 1) {
    peak = Math.max(peak, rBins[i], gBins[i], bBins[i], lBins[i]);
  }
  peak = Math.max(peak, rBins[0] * 0.6, rBins[bins - 1] * 0.6);

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Subtle vertical grid guidelines
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (let x = 1; x <= 3; x += 1) {
    const gx = Math.round((w * x) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }

  const drawChannel = (
    arr: Uint32Array,
    fill: string,
    stroke: string
  ) => {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < bins; i += 1) {
      const x = (i / (bins - 1)) * w;
      const norm = Math.min(1, arr[i] / peak);
      const y = h - norm * (h - 4);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  };

  ctx.globalCompositeOperation = 'screen';
  drawChannel(rBins, 'rgba(239, 68, 68, 0.28)', 'rgba(248, 113, 113, 0.65)');
  drawChannel(gBins, 'rgba(34, 197, 94, 0.28)', 'rgba(74, 222, 128, 0.65)');
  drawChannel(bBins, 'rgba(59, 130, 246, 0.30)', 'rgba(96, 165, 250, 0.65)');
  ctx.globalCompositeOperation = 'source-over';
  drawChannel(lBins, 'rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0.55)');
}

/**
 * Copies an HTMLImageElement (rendered onto a PNG canvas) to the system clipboard.
 */
export async function copyImageElementToClipboard(
  img: HTMLImageElement
): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.drawImage(img, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) return false;
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}
