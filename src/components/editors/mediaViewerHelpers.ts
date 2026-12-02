export interface CropBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

export interface ImageFilters {
  brightness: number; // 20 - 200 (default 100)
  contrast: number; // 20 - 200 (default 100)
  saturate: number; // 0 - 250 (default 100)
  grayscale: number; // 0 - 100 (default 0)
  sepia: number; // 0 - 100 (default 0)
  blur: number; // 0 - 8 (default 0)
  invert: boolean;
}

export interface ExifMetadata {
  make?: string;
  model?: string;
  software?: string;
  dateTime?: string;
  orientation?: number;
}

export type BackdropMode = 'checker' | 'light' | 'dark' | 'black';

export type PlayerResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const DEFAULT_FILTERS: ImageFilters = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  grayscale: 0,
  sepia: 0,
  blur: 0,
  invert: false,
};

export const FILTER_PRESETS: { name: string; filters: ImageFilters }[] = [
  { name: 'Original', filters: DEFAULT_FILTERS },
  {
    name: 'Vívido',
    filters: { ...DEFAULT_FILTERS, contrast: 112, saturate: 132, brightness: 104 },
  },
  {
    name: 'P&B',
    filters: { ...DEFAULT_FILTERS, grayscale: 100, contrast: 115 },
  },
  {
    name: 'Documento',
    filters: { ...DEFAULT_FILTERS, grayscale: 100, contrast: 160, brightness: 112 },
  },
  {
    name: 'Quente',
    filters: { ...DEFAULT_FILTERS, sepia: 32, saturate: 118, brightness: 103 },
  },
  {
    name: 'Suave',
    filters: { ...DEFAULT_FILTERS, contrast: 92, saturate: 88, brightness: 106 },
  },
];

export const CROP_RATIOS: { label: string; ratio: number | null }[] = [
  { label: 'Livre', ratio: null },
  { label: '1:1', ratio: 1 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '16:9', ratio: 16 / 9 },
  { label: 'A4', ratio: 210 / 297 },
];

export const VIDEO_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;

export const EDITABLE_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);

export function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function buildCssFilterString(f: ImageFilters): string {
  const parts: string[] = [];
  if (f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
  if (f.contrast !== 100) parts.push(`contrast(${f.contrast}%)`);
  if (f.saturate !== 100) parts.push(`saturate(${f.saturate}%)`);
  if (f.grayscale > 0) parts.push(`grayscale(${f.grayscale}%)`);
  if (f.sepia > 0) parts.push(`sepia(${f.sepia}%)`);
  if (f.blur > 0) parts.push(`blur(${f.blur}px)`);
  if (f.invert) parts.push('invert(100%)');
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function areFiltersDefault(f: ImageFilters): boolean {
  return (
    f.brightness === 100 &&
    f.contrast === 100 &&
    f.saturate === 100 &&
    f.grayscale === 0 &&
    f.sepia === 0 &&
    f.blur === 0 &&
    !f.invert
  );
}

// Lightweight zero-dependency JPEG EXIF parser (reads IFD0 Make, Model, Software, DateTime, Orientation)
export function parseJpegExif(buffer: ArrayBuffer): ExifMetadata | null {
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return null;
    }
    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        const segLen = view.getUint16(offset, false);
        if (offset + segLen > view.byteLength) return null;
        if (
          view.getUint32(offset + 2, false) !== 0x45786966 ||
          view.getUint16(offset + 6, false) !== 0x0000
        ) {
          return null;
        }
        const tiffStart = offset + 8;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifdStart = tiffStart + firstIfdOffset;
        if (ifdStart + 2 > view.byteLength) return null;

        const entriesCount = view.getUint16(ifdStart, littleEndian);
        const meta: ExifMetadata = {};

        const readAscii = (valOffset: number, count: number): string => {
          const start =
            count <= 4
              ? valOffset
              : tiffStart + view.getUint32(valOffset, littleEndian);
          if (start < 0 || start + count > view.byteLength) return '';
          let str = '';
          for (let i = 0; i < count; i++) {
            const code = view.getUint8(start + i);
            if (code === 0) break;
            str += String.fromCharCode(code);
          }
          return str.trim();
        };

        for (let i = 0; i < entriesCount; i++) {
          const entryOff = ifdStart + 2 + i * 12;
          if (entryOff + 12 > view.byteLength) break;
          const tag = view.getUint16(entryOff, littleEndian);
          const count = view.getUint32(entryOff + 4, littleEndian);
          if (tag === 0x010f) meta.make = readAscii(entryOff + 8, count);
          else if (tag === 0x0110) meta.model = readAscii(entryOff + 8, count);
          else if (tag === 0x0131) meta.software = readAscii(entryOff + 8, count);
          else if (tag === 0x0132) meta.dateTime = readAscii(entryOff + 8, count);
          else if (tag === 0x0112) {
            meta.orientation = view.getUint16(entryOff + 8, littleEndian);
          }
        }
        return Object.keys(meta).length > 0 ? meta : null;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else {
        const size = view.getUint16(offset, false);
        if (size < 2) break;
        offset += size;
      }
    }
    return null;
  } catch {
    return null;
  }
}
