export interface ImageEnhanceSettings {
  /** Auto histogram levels stretch (0..100). */
  autoLevels: number;
  /** Unsharp Mask sharpening intensity (0..100). */
  sharpness: number;
  /** Midtone local contrast / clarity (-50..100). */
  clarity: number;
  /** Edge-preserving noise reduction (0..100). */
  denoise: number;
  /** Brightness adjustment (-50..50). */
  brightness: number;
  /** Contrast adjustment (-50..50). */
  contrast: number;
  /** Vibrance / saturation adjustment (-100..100). */
  saturation: number;
  /** Color temperature warmth (-50 cool .. +50 warm). */
  warmth: number;
  /** Output resolution scale factor for HD export. */
  upscale: 1 | 1.5 | 2;
}

export const DEFAULT_IMAGE_ENHANCE: ImageEnhanceSettings = {
  autoLevels: 0,
  sharpness: 0,
  clarity: 0,
  denoise: 0,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  upscale: 1,
};

export interface ImageEnhancePreset {
  id: string;
  label: string;
  shortDesc: string;
  settings: ImageEnhanceSettings;
}

export const IMAGE_ENHANCE_PRESETS: ImageEnhancePreset[] = [
  {
    id: 'original',
    label: 'Original',
    shortDesc: 'Sem alterações',
    settings: { ...DEFAULT_IMAGE_ENHANCE },
  },
  {
    id: 'auto-hd',
    label: 'Auto HD',
    shortDesc: 'Níveis automáticos + nitidez + cores naturais',
    settings: {
      autoLevels: 65,
      sharpness: 42,
      clarity: 22,
      denoise: 12,
      brightness: 4,
      contrast: 10,
      saturation: 12,
      warmth: 2,
      upscale: 1,
    },
  },
  {
    id: 'ultra-sharp',
    label: 'Ultra Nítida 2×',
    shortDesc: 'Alta definição + nitidez reforçada + escala 2×',
    settings: {
      autoLevels: 50,
      sharpness: 68,
      clarity: 32,
      denoise: 18,
      brightness: 2,
      contrast: 12,
      saturation: 8,
      warmth: 0,
      upscale: 2,
    },
  },
  {
    id: 'low-light',
    label: 'Luz Baixa',
    shortDesc: 'Recupera sombras e reduz granulação',
    settings: {
      autoLevels: 55,
      sharpness: 24,
      clarity: 16,
      denoise: 45,
      brightness: 18,
      contrast: 8,
      saturation: 10,
      warmth: 5,
      upscale: 1,
    },
  },
  {
    id: 'vivid',
    label: 'Cores Vivas',
    shortDesc: 'Mais contraste e vibração equilibrada',
    settings: {
      autoLevels: 45,
      sharpness: 32,
      clarity: 28,
      denoise: 0,
      brightness: 4,
      contrast: 16,
      saturation: 32,
      warmth: 4,
      upscale: 1,
    },
  },
  {
    id: 'document',
    label: 'Documento / Texto',
    shortDesc: 'Clareza máxima para fotos de quadros e folhas',
    settings: {
      autoLevels: 85,
      sharpness: 64,
      clarity: 45,
      denoise: 15,
      brightness: 10,
      contrast: 30,
      saturation: -75,
      warmth: 0,
      upscale: 1,
    },
  },
];

export function isEnhanceDefault(s: ImageEnhanceSettings): boolean {
  return (
    s.autoLevels === 0 &&
    s.sharpness === 0 &&
    s.clarity === 0 &&
    s.denoise === 0 &&
    s.brightness === 0 &&
    s.contrast === 0 &&
    s.saturation === 0 &&
    s.warmth === 0 &&
    s.upscale === 1
  );
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return v | 0;
}

/**
 * Separable 3x3 Gaussian blur (1-2-1 kernel) over RGBA buffer.
 */
function gaussianBlur3x3(
  src: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const tmp = new Uint8ClampedArray(src.length);
  const dst = new Uint8ClampedArray(src.length);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;
      const i = rowOff + x * 4;
      const im = rowOff + xm * 4;
      const ip = rowOff + xp * 4;
      tmp[i] = (src[im] + (src[i] << 1) + src[ip]) >> 2;
      tmp[i + 1] = (src[im + 1] + (src[i + 1] << 1) + src[ip + 1]) >> 2;
      tmp[i + 2] = (src[im + 2] + (src[i + 2] << 1) + src[ip + 2]) >> 2;
      tmp[i + 3] = src[i + 3];
    }
  }

  // Vertical pass
  const stride = width * 4;
  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    const row = y * stride;
    const rowM = ym * stride;
    const rowP = yp * stride;
    for (let x = 0; x < stride; x += 4) {
      dst[row + x] = (tmp[rowM + x] + (tmp[row + x] << 1) + tmp[rowP + x]) >> 2;
      dst[row + x + 1] =
        (tmp[rowM + x + 1] + (tmp[row + x + 1] << 1) + tmp[rowP + x + 1]) >> 2;
      dst[row + x + 2] =
        (tmp[rowM + x + 2] + (tmp[row + x + 2] << 1) + tmp[rowP + x + 2]) >> 2;
      dst[row + x + 3] = tmp[row + x + 3];
    }
  }

  return dst;
}

/**
 * Applies pixel-level image enhancement directly to an RGBA Uint8ClampedArray.
 * Works identically in browser Canvas and headless Node tests.
 */
export function enhanceRgbaBuffer(
  input: Uint8ClampedArray,
  width: number,
  height: number,
  settings: ImageEnhanceSettings
): Uint8ClampedArray {
  const len = width * height * 4;
  const data = new Uint8ClampedArray(input);
  if (len === 0 || isEnhanceDefault(settings)) return data;

  // 1) Optional edge-preserving denoise (blends blurred pixel where local delta is small)
  if (settings.denoise > 0 && width >= 3 && height >= 3) {
    const blurred = gaussianBlur3x3(data, width, height);
    const strength = Math.min(1, settings.denoise / 100) * 0.85;
    const edgeThreshold = 14 + (settings.denoise / 100) * 32;
    for (let i = 0; i < len; i += 4) {
      const dr = Math.abs(data[i] - blurred[i]);
      const dg = Math.abs(data[i + 1] - blurred[i + 1]);
      const db = Math.abs(data[i + 2] - blurred[i + 2]);
      const diff = (dr + dg + db) / 3;
      if (diff < edgeThreshold) {
        const w = strength * (1 - diff / edgeThreshold);
        data[i] = clampByte(data[i] + (blurred[i] - data[i]) * w);
        data[i + 1] = clampByte(data[i + 1] + (blurred[i + 1] - data[i + 1]) * w);
        data[i + 2] = clampByte(data[i + 2] + (blurred[i + 2] - data[i + 2]) * w);
      }
    }
  }

  // 2) Auto levels (1%..99% luminance histogram stretch blended by autoLevels strength)
  let lowLevel = 0;
  let highLevel = 255;
  const autoBlend = Math.max(0, Math.min(1, settings.autoLevels / 100));
  if (autoBlend > 0) {
    const hist = new Uint32Array(256);
    const pixelCount = width * height;
    for (let i = 0; i < len; i += 4) {
      const lum = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
      hist[lum]++;
    }
    const lowCut = Math.max(1, Math.floor(pixelCount * 0.01));
    const highCut = Math.max(1, Math.ceil(pixelCount * 0.99));
    let acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= lowCut) {
        lowLevel = b;
        break;
      }
    }
    acc = 0;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= highCut) {
        highLevel = b;
        break;
      }
    }
    if (highLevel - lowLevel < 12) {
      lowLevel = 0;
      highLevel = 255;
    }
  }

  // 3) Tone, exposure, contrast, saturation, warmth
  const hasAuto = autoBlend > 0 && (lowLevel > 0 || highLevel < 255);
  const autoScale = hasAuto ? 255 / (highLevel - lowLevel) : 1;
  const brightOffset = settings.brightness * 2.1;
  const contrastFactor = Math.pow((settings.contrast + 100) / 100, 1.45);
  const satFactor = 1 + settings.saturation / 100;
  const warmR = settings.warmth * 0.55;
  const warmB = -settings.warmth * 0.55;

  if (
    hasAuto ||
    settings.brightness !== 0 ||
    settings.contrast !== 0 ||
    settings.saturation !== 0 ||
    settings.warmth !== 0
  ) {
    for (let i = 0; i < len; i += 4) {
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      if (hasAuto) {
        const sr = (r - lowLevel) * autoScale;
        const sg = (g - lowLevel) * autoScale;
        const sb = (b - lowLevel) * autoScale;
        r = r + (sr - r) * autoBlend;
        g = g + (sg - g) * autoBlend;
        b = b + (sb - b) * autoBlend;
      }

      if (brightOffset !== 0) {
        r += brightOffset;
        g += brightOffset;
        b += brightOffset;
      }

      if (settings.contrast !== 0) {
        r = (r - 128) * contrastFactor + 128;
        g = (g - 128) * contrastFactor + 128;
        b = (b - 128) * contrastFactor + 128;
      }

      if (settings.warmth !== 0) {
        r += warmR;
        b += warmB;
      }

      if (settings.saturation !== 0) {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = gray + (r - gray) * satFactor;
        g = gray + (g - gray) * satFactor;
        b = gray + (b - gray) * satFactor;
      }

      data[i] = clampByte(r);
      data[i + 1] = clampByte(g);
      data[i + 2] = clampByte(b);
    }
  }

  // 4) Clarity (midtone local contrast using multi-pass soft blur)
  if (settings.clarity !== 0 && width >= 3 && height >= 3) {
    let soft = gaussianBlur3x3(data, width, height);
    soft = gaussianBlur3x3(soft, width, height);
    const amount = (settings.clarity / 100) * 0.75;
    for (let i = 0; i < len; i += 4) {
      const lum = (data[i] + data[i + 1] + data[i + 2]) / (3 * 255);
      // Weight strongest in midtones so highlights/shadows don't clip harshly
      const midWeight = 4 * lum * (1 - lum);
      const w = amount * midWeight;
      data[i] = clampByte(data[i] + (data[i] - soft[i]) * w);
      data[i + 1] = clampByte(data[i + 1] + (data[i + 1] - soft[i + 1]) * w);
      data[i + 2] = clampByte(data[i + 2] + (data[i + 2] - soft[i + 2]) * w);
    }
  }

  // 5) Unsharp Mask sharpening (crisp detail recovery)
  if (settings.sharpness > 0 && width >= 3 && height >= 3) {
    const blurred = gaussianBlur3x3(data, width, height);
    const amount = (settings.sharpness / 100) * 1.45;
    const threshold = 3;
    for (let i = 0; i < len; i += 4) {
      const dr = data[i] - blurred[i];
      const dg = data[i + 1] - blurred[i + 1];
      const db = data[i + 2] - blurred[i + 2];
      if (Math.abs(dr) > threshold) data[i] = clampByte(data[i] + dr * amount);
      if (Math.abs(dg) > threshold) data[i + 1] = clampByte(data[i + 1] + dg * amount);
      if (Math.abs(db) > threshold) data[i + 2] = clampByte(data[i + 2] + db * amount);
    }
  }

  return data;
}

export interface NormalizedCropRect {
  /** Normalized 0..1 coordinates relative to the oriented image */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageGeometryOptions {
  rotationDeg?: number;
  /** Fine straighten angle in degrees (-45..45) */
  straightenDeg?: number;
  flipH?: boolean;
  crop?: NormalizedCropRect | null;
}

export function isFullCropRect(crop?: NormalizedCropRect | null): boolean {
  if (!crop) return true;
  return (
    crop.x <= 0.002 &&
    crop.y <= 0.002 &&
    crop.width >= 0.996 &&
    crop.height >= 0.996
  );
}

/**
 * Computes minimum uniform zoom scale required so rotating a WxH rectangle by
 * `angleRad` leaves zero uncovered corner triangles inside the WxH frame.
 */
export function computeStraightenInscribedScale(
  w: number,
  h: number,
  angleDeg: number
): number {
  const absDeg = Math.abs(angleDeg);
  if (absDeg < 0.05 || w <= 0 || h <= 0) return 1;
  const rad = (absDeg * Math.PI) / 180;
  const sinA = Math.sin(rad);
  const cosA = Math.cos(rad);
  const scaleX = cosA + (h / w) * sinA;
  const scaleY = cosA + (w / h) * sinA;
  return Math.max(scaleX, scaleY);
}

/**
 * Renders an enhanced preview or full-resolution Blob from an HTMLImageElement,
 * applying 90° rotation, horizontal flip, fine horizon straightening, normalized
 * crop, upscale, and pixel-level enhancement.
 */
export async function renderEnhancedImageToCanvas(
  img: HTMLImageElement,
  settings: ImageEnhanceSettings,
  options?: { maxDimension?: number } & ImageGeometryOptions
): Promise<HTMLCanvasElement> {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const scale = options?.maxDimension ? 1 : settings.upscale;
  const rot = (((options?.rotationDeg ?? 0) % 360) + 360) % 360;
  const swapAxes = rot === 90 || rot === 270;
  const straightenDeg = options?.straightenDeg ?? 0;
  const flipH = Boolean(options?.flipH);

  // Oriented dimensions (before crop)
  const orientedW = swapAxes ? natH : natW;
  const orientedH = swapAxes ? natW : natH;

  // Normalized crop clamped safely
  const rawCrop = options?.crop;
  const hasCrop = rawCrop && !isFullCropRect(rawCrop);
  const cropX = hasCrop ? Math.max(0, Math.min(0.95, rawCrop.x)) : 0;
  const cropY = hasCrop ? Math.max(0, Math.min(0.95, rawCrop.y)) : 0;
  const cropW = hasCrop
    ? Math.max(0.05, Math.min(1 - cropX, rawCrop.width))
    : 1;
  const cropH = hasCrop
    ? Math.max(0.05, Math.min(1 - cropY, rawCrop.height))
    : 1;

  // Compute desired final output dimensions (after crop and upscale)
  let outW = Math.max(1, Math.round(orientedW * cropW * scale));
  let outH = Math.max(1, Math.round(orientedH * cropH * scale));

  // Cap full-res upscale to keep memory safe on huge DSLR images (~5200px max edge)
  const hardCap = options?.maxDimension ?? 5200;
  const maxEdge = Math.max(outW, outH);
  let effectiveScale = scale;
  if (maxEdge > hardCap) {
    const ratio = hardCap / maxEdge;
    outW = Math.max(1, Math.round(outW * ratio));
    outH = Math.max(1, Math.round(outH * ratio));
    effectiveScale = scale * ratio;
  }

  // Oriented canvas dimensions corresponding to effectiveScale
  const fullOrientedW = Math.max(1, Math.round(orientedW * effectiveScale));
  const fullOrientedH = Math.max(1, Math.round(orientedH * effectiveScale));
  const drawNatW = swapAxes ? fullOrientedH : fullOrientedW;
  const drawNatH = swapAxes ? fullOrientedW : fullOrientedH;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Não foi possível inicializar o canvas de imagem.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const straightenZoom = computeStraightenInscribedScale(
    fullOrientedW,
    fullOrientedH,
    straightenDeg
  );

  // Translate so the cropped sub-region maps cleanly into (0..outW, 0..outH)
  const centerXInOutput = fullOrientedW * (0.5 - cropX);
  const centerYInOutput = fullOrientedH * (0.5 - cropY);

  ctx.save();
  ctx.translate(centerXInOutput, centerYInOutput);
  if (straightenDeg !== 0) {
    ctx.rotate((straightenDeg * Math.PI) / 180);
    ctx.scale(straightenZoom, straightenZoom);
  }
  if (flipH) {
    ctx.scale(-1, 1);
  }
  if (rot !== 0) {
    ctx.rotate((rot * Math.PI) / 180);
  }
  ctx.drawImage(img, -drawNatW / 2, -drawNatH / 2, drawNatW, drawNatH);
  ctx.restore();

  if (!isEnhanceDefault(settings)) {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    // When upscaling > 1x, ensure at least gentle post-upscale sharpening to restore crispness
    const effectiveSettings: ImageEnhanceSettings =
      scale > 1 && settings.sharpness < 20
        ? { ...settings, sharpness: 24 }
        : settings;
    const enhanced = enhanceRgbaBuffer(
      imgData.data,
      canvas.width,
      canvas.height,
      effectiveSettings
    );
    imgData.data.set(enhanced);
    ctx.putImageData(imgData, 0, 0);
  }

  return canvas;
}

export async function exportEnhancedImageBlob(
  img: HTMLImageElement,
  settings: ImageEnhanceSettings,
  options?: {
    mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
    quality?: number;
  } & ImageGeometryOptions
): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = await renderEnhancedImageToCanvas(img, settings, {
    rotationDeg: options?.rotationDeg,
    straightenDeg: options?.straightenDeg,
    flipH: options?.flipH,
    crop: options?.crop,
  });
  const mimeType = options?.mimeType ?? 'image/jpeg';
  const quality = options?.quality ?? 0.94;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Falha ao codificar a imagem melhorada.'));
      },
      mimeType,
      quality
    );
  });

  return { blob, width: canvas.width, height: canvas.height };
}
