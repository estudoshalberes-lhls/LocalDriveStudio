/**
 * Extracts an accessible, rich 3-tone color palette from album artwork so the
 * Now Playing view, bottom player bar, and live audio visualizer adapt fluidly
 * to each track while keeping WCAG AA contrast for white foreground text.
 */

export interface CoverPalette {
  /** Deep, darkened primary backdrop color (safe for white text). */
  primary: string;
  /** Complementary secondary gradient stop (darkened). */
  secondary: string;
  /** Vibrant accent color (rgb(r g b)) for visualizer bars and highlights. */
  accent: string;
  /** Raw accent RGB triplet for canvas rgba() gradients. */
  accentRgb: [number, number, number];
}

export const DEFAULT_COVER_PALETTE: CoverPalette = {
  primary: 'rgb(22 36 44)',
  secondary: 'rgb(14 20 26)',
  accent: 'rgb(29 185 84)',
  accentRgb: [29, 185, 84],
};

const paletteCache = new Map<string, CoverPalette>();
const MAX_CACHE = 80;

/** Computes a balanced palette from raw RGBA pixel buffer (pure, unit-testable). */
export function paletteFromRgbaPixels(data: Uint8ClampedArray): CoverPalette {
  let r1 = 0, g1 = 0, b1 = 0, w1 = 0;
  let r2 = 0, g2 = 0, b2 = 0, w2 = 0;
  let bestSat = -1;
  let accR = 29, accG = 185, accB = 84;

  const totalPixels = Math.floor(data.length / 4);
  const mid = Math.floor(totalPixels / 2);

  for (let px = 0; px < totalPixels; px += 1) {
    const i = px * 4;
    const a = data[i + 3];
    if (a < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    // Weight saturated, mid-tone pixels higher than black/white borders.
    const weight = 1 + chroma / 28;
    if (px < mid) {
      r1 += r * weight;
      g1 += g * weight;
      b1 += b * weight;
      w1 += weight;
    } else {
      r2 += r * weight;
      g2 += g * weight;
      b2 += b * weight;
      w2 += weight;
    }

    // Track the most vibrant mid-bright pixel for the visualizer accent.
    if (lum >= 45 && lum <= 235 && chroma > 24) {
      const satScore = chroma * (1 - Math.abs(lum - 145) / 170);
      if (satScore > bestSat) {
        bestSat = satScore;
        accR = r;
        accG = g;
        accB = b;
      }
    }
  }

  if (w1 === 0 && w2 === 0) return DEFAULT_COVER_PALETTE;

  const avg1 = w1 > 0 ? [r1 / w1, g1 / w1, b1 / w1] : [r2 / w2, g2 / w2, b2 / w2];
  const avg2 = w2 > 0 ? [r2 / w2, g2 / w2, b2 / w2] : avg1;

  // Clamp primary brightness so white text over it always exceeds WCAG AA 4.5:1.
  const darken = (rgb: number[], maxChannel: number): [number, number, number] => {
    const peak = Math.max(1, ...rgb);
    const factor = Math.min(maxChannel / peak, 1.25);
    return [
      Math.max(10, Math.round(Math.min(maxChannel, rgb[0] * factor))),
      Math.max(12, Math.round(Math.min(maxChannel, rgb[1] * factor))),
      Math.max(14, Math.round(Math.min(maxChannel, rgb[2] * factor))),
    ];
  };

  const [pr, pg, pb] = darken(avg1, 92);
  const [sr, sg, sb] = darken(avg2, 54);

  // Boost accent slightly so it reads clearly on dark translucent surfaces.
  const accPeak = Math.max(1, accR, accG, accB);
  const accBoost = accPeak < 175 ? 195 / accPeak : 1;
  const accentRgb: [number, number, number] = [
    Math.min(255, Math.round(accR * accBoost)),
    Math.min(255, Math.round(accG * accBoost)),
    Math.min(255, Math.round(accB * accBoost)),
  ];

  return {
    primary: `rgb(${pr} ${pg} ${pb})`,
    secondary: `rgb(${sr} ${sg} ${sb})`,
    accent: `rgb(${accentRgb[0]} ${accentRgb[1]} ${accentRgb[2]})`,
    accentRgb,
  };
}

/** Deterministic fallback palette from a title/artist string when no cover exists. */
export function fallbackPaletteFromText(seed: string): CoverPalette {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) % 360;
  }
  const hslToRgb = (hue: number, s: number, l: number): [number, number, number] => {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (hue < 60) [r, g, b] = [c, x, 0];
    else if (hue < 120) [r, g, b] = [x, c, 0];
    else if (hue < 180) [r, g, b] = [0, c, x];
    else if (hue < 240) [r, g, b] = [0, x, c];
    else if (hue < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [
      Math.round((r + m) * 255),
      Math.round((g + m) * 255),
      Math.round((b + m) * 255),
    ];
  };
  const p = hslToRgb(h, 0.48, 0.2);
  const s = hslToRgb((h + 28) % 360, 0.42, 0.12);
  const a = hslToRgb(h, 0.72, 0.56);
  return {
    primary: `rgb(${p[0]} ${p[1]} ${p[2]})`,
    secondary: `rgb(${s[0]} ${s[1]} ${s[2]})`,
    accent: `rgb(${a[0]} ${a[1]} ${a[2]})`,
    accentRgb: a,
  };
}

/** Extracts and caches a 3-tone CoverPalette from an image URL or data URL. */
export async function extractCoverPalette(src: string): Promise<CoverPalette> {
  const cached = paletteCache.get(src);
  if (cached) return cached;
  try {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 28;
    canvas.height = 28;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return DEFAULT_COVER_PALETTE;
    ctx.drawImage(img, 0, 0, 28, 28);
    const { data } = ctx.getImageData(0, 0, 28, 28);
    const palette = paletteFromRgbaPixels(data);
    if (paletteCache.size >= MAX_CACHE) {
      const oldest = paletteCache.keys().next().value;
      if (oldest) paletteCache.delete(oldest);
    }
    paletteCache.set(src, palette);
    return palette;
  } catch {
    return DEFAULT_COVER_PALETTE;
  }
}
