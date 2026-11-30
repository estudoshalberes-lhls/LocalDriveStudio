export interface ExifMetadata {
  hasExif: boolean;
  hasGps: boolean;
  make?: string;
  model?: string;
  software?: string;
  dateTime?: string;
  orientation?: number;
  exposureTime?: string;
  fNumber?: string;
  iso?: number;
  focalLength?: string;
  gpsLat?: number;
  gpsLng?: number;
  width?: number;
  height?: number;
  markerCount: number;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const max = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < max; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
  }
  return out.trim();
}

function readRational(
  view: DataView,
  offset: number,
  littleEndian: boolean
): number | null {
  if (offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (den === 0) return null;
  return num / den;
}

function parseIfdEntries(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  littleEndian: boolean
): Map<number, { type: number; count: number; valueOffset: number }> {
  const map = new Map<
    number,
    { type: number; count: number; valueOffset: number }
  >();
  const base = tiffStart + ifdOffset;
  if (base + 2 > view.byteLength) return map;
  const count = view.getUint16(base, littleEndian);
  for (let i = 0; i < count; i++) {
    const entryOffset = base + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const valCount = view.getUint32(entryOffset + 4, littleEndian);
    const typeSize =
      type === 1 || type === 2 || type === 7
        ? 1
        : type === 3
          ? 2
          : type === 4 || type === 9
            ? 4
            : type === 5 || type === 10
              ? 8
              : 1;
    const totalBytes = valCount * typeSize;
    const valueOffset =
      totalBytes <= 4
        ? entryOffset + 8
        : tiffStart + view.getUint32(entryOffset + 8, littleEndian);
    map.set(tag, { type, count: valCount, valueOffset });
  }
  return map;
}

function dmsToDecimal(
  view: DataView,
  offset: number,
  littleEndian: boolean,
  ref: string
): number | null {
  const d = readRational(view, offset, littleEndian);
  const m = readRational(view, offset + 8, littleEndian);
  const s = readRational(view, offset + 16, littleEndian);
  if (d === null || m === null || s === null) return null;
  let dec = d + m / 60 + s / 3600;
  if (ref === 'S' || ref === 'W') dec = -dec;
  return Number(dec.toFixed(6));
}

/** Parses JPEG APP1 EXIF & GPS headers purely in-browser without external dependencies */
export function parseJpegExif(buffer: ArrayBuffer): ExifMetadata {
  const result: ExifMetadata = {
    hasExif: false,
    hasGps: false,
    markerCount: 0,
  };

  if (buffer.byteLength < 12) return result;
  const view = new DataView(buffer);
  if (view.getUint16(0, false) !== 0xffd8) return result; // Not JPEG

  let offset = 2;
  while (offset + 4 < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const segLength = view.getUint16(offset + 2, false);
    if (segLength < 2 || offset + 2 + segLength > view.byteLength) break;

    if (
      marker === 0xe1 ||
      marker === 0xed ||
      marker === 0xfe
    ) {
      result.markerCount += 1;
    }

    // APP1 EXIF header
    if (marker === 0xe1 && segLength >= 16) {
      const exifHeader = readAscii(view, offset + 4, 6);
      if (exifHeader === 'Exif') {
        result.hasExif = true;
        const tiffStart = offset + 10;
        const endianTag = view.getUint16(tiffStart, false);
        const littleEndian = endianTag === 0x4949;
        const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
        const ifd0 = parseIfdEntries(
          view,
          tiffStart,
          firstIfdOffset,
          littleEndian
        );

        const makeTag = ifd0.get(0x010f);
        if (makeTag) {
          result.make = readAscii(view, makeTag.valueOffset, makeTag.count);
        }
        const modelTag = ifd0.get(0x0110);
        if (modelTag) {
          result.model = readAscii(view, modelTag.valueOffset, modelTag.count);
        }
        const softTag = ifd0.get(0x0131);
        if (softTag) {
          result.software = readAscii(view, softTag.valueOffset, softTag.count);
        }
        const dateTag = ifd0.get(0x0132);
        if (dateTag) {
          result.dateTime = readAscii(view, dateTag.valueOffset, dateTag.count);
        }
        const orientTag = ifd0.get(0x0112);
        if (orientTag && orientTag.valueOffset + 2 <= view.byteLength) {
          result.orientation = view.getUint16(
            orientTag.valueOffset,
            littleEndian
          );
        }

        // Exif Sub-IFD
        const exifPtr = ifd0.get(0x8769);
        if (exifPtr && exifPtr.valueOffset + 4 <= view.byteLength) {
          const exifIfdOffset = view.getUint32(
            exifPtr.valueOffset,
            littleEndian
          );
          const exifIfd = parseIfdEntries(
            view,
            tiffStart,
            exifIfdOffset,
            littleEndian
          );
          const dtOrig = exifIfd.get(0x9003);
          if (dtOrig) {
            result.dateTime = readAscii(view, dtOrig.valueOffset, dtOrig.count);
          }
          const expTag = exifIfd.get(0x829a);
          if (expTag) {
            const val = readRational(view, expTag.valueOffset, littleEndian);
            if (val !== null) {
              result.exposureTime =
                val < 1 && val > 0
                  ? `1/${Math.round(1 / val)}s`
                  : `${val.toFixed(2)}s`;
            }
          }
          const fTag = exifIfd.get(0x829d);
          if (fTag) {
            const val = readRational(view, fTag.valueOffset, littleEndian);
            if (val !== null) result.fNumber = `f/${val.toFixed(1)}`;
          }
          const isoTag = exifIfd.get(0x8827);
          if (isoTag && isoTag.valueOffset + 2 <= view.byteLength) {
            result.iso = view.getUint16(isoTag.valueOffset, littleEndian);
          }
          const focalTag = exifIfd.get(0x920a);
          if (focalTag) {
            const val = readRational(view, focalTag.valueOffset, littleEndian);
            if (val !== null) result.focalLength = `${Math.round(val)}mm`;
          }
          const pxX = exifIfd.get(0xa002);
          if (pxX && pxX.valueOffset + 4 <= view.byteLength) {
            result.width =
              pxX.type === 3
                ? view.getUint16(pxX.valueOffset, littleEndian)
                : view.getUint32(pxX.valueOffset, littleEndian);
          }
          const pxY = exifIfd.get(0xa003);
          if (pxY && pxY.valueOffset + 4 <= view.byteLength) {
            result.height =
              pxY.type === 3
                ? view.getUint16(pxY.valueOffset, littleEndian)
                : view.getUint32(pxY.valueOffset, littleEndian);
          }
        }

        // GPS Sub-IFD
        const gpsPtr = ifd0.get(0x8825);
        if (gpsPtr && gpsPtr.valueOffset + 4 <= view.byteLength) {
          const gpsIfdOffset = view.getUint32(gpsPtr.valueOffset, littleEndian);
          const gpsIfd = parseIfdEntries(
            view,
            tiffStart,
            gpsIfdOffset,
            littleEndian
          );
          const latRefTag = gpsIfd.get(0x0001);
          const latTag = gpsIfd.get(0x0002);
          const lngRefTag = gpsIfd.get(0x0003);
          const lngTag = gpsIfd.get(0x0004);
          if (latRefTag && latTag && lngRefTag && lngTag) {
            const latRef = readAscii(
              view,
              latRefTag.valueOffset,
              latRefTag.count
            );
            const lngRef = readAscii(
              view,
              lngRefTag.valueOffset,
              lngRefTag.count
            );
            const lat = dmsToDecimal(
              view,
              latTag.valueOffset,
              littleEndian,
              latRef
            );
            const lng = dmsToDecimal(
              view,
              lngTag.valueOffset,
              littleEndian,
              lngRef
            );
            if (lat !== null && lng !== null) {
              result.hasGps = true;
              result.gpsLat = lat;
              result.gpsLng = lng;
            }
          }
        }
      }
    }

    offset += 2 + segLength;
  }

  return result;
}

/**
 * Losslessly strips EXIF (APP1), IPTC/Photoshop (APP13), and Comment (COM)
 * segments from a JPEG byte stream without re-compressing image pixels.
 */
export function stripJpegMetadataLossless(bytes: Uint8Array): {
  cleaned: Uint8Array;
  removedSegments: number;
} {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return { cleaned: bytes, removedSegments: 0 };
  }

  const chunks: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  let offset = 2;
  let removedSegments = 0;

  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      chunks.push(bytes.subarray(offset));
      break;
    }
    const marker = bytes[offset + 1];
    // Start of Scan (0xDA) or End of Image (0xD9): keep rest of stream intact
    if (marker === 0xda || marker === 0xd9) {
      chunks.push(bytes.subarray(offset));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(bytes.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }
    if (offset + 4 > bytes.length) {
      chunks.push(bytes.subarray(offset));
      break;
    }
    const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
    const segEnd = Math.min(bytes.length, offset + 2 + segLen);

    // Strip APP1 (EXIF/XMP), APP13 (IPTC/IRB), APP12, COM (0xFE)
    const shouldStrip =
      marker === 0xe1 ||
      marker === 0xec ||
      marker === 0xed ||
      marker === 0xfe;

    if (shouldStrip) {
      removedSegments += 1;
    } else {
      chunks.push(bytes.subarray(offset, segEnd));
    }
    offset = segEnd;
  }

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return { cleaned: out, removedSegments };
}

/** Strips metadata from PNG/WebP/other images by redrawing pixels on a fresh canvas */
export async function stripImageMetadataViaCanvas(
  file: File,
  mimeType: string
): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível decodificar a imagem.'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponível.');
    ctx.drawImage(img, 0, 0);
    const outMime =
      mimeType === 'image/png' || mimeType === 'image/webp'
        ? mimeType
        : 'image/jpeg';
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Falha ao regravar imagem limpa.'))),
        outMime,
        0.95
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
