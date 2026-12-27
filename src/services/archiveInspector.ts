import JSZip from 'jszip';

export type ArchiveFormat = 'zip' | 'tar' | 'tar.gz' | 'gzip' | 'rar4' | 'rar5' | '7z' | 'unknown';

export interface ArchiveEntryInfo {
  path: string;
  name: string;
  dir: boolean;
  size: number;
  compressedSize: number;
  date: Date | null;
  ext: string;
  encrypted?: boolean;
  method?: string;
  canExtractInBrowser: boolean;
  extractBytes?: () => Promise<Uint8Array>;
}

export interface InspectedArchive {
  format: ArchiveFormat;
  formatLabel: string;
  entries: ArchiveEntryInfo[];
  canExtractAllInBrowser: boolean;
  hasEncryptedEntries: boolean;
  supportsNativeFallback: boolean;
  notice?: string;
}

const ARCHIVE_EXTENSIONS = new Set(['zip', 'rar', '7z', 'tar', 'tgz', 'gz']);

export function isSupportedArchiveName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.tar.gz')) return true;
  const dot = lower.lastIndexOf('.');
  if (dot <= 0) return false;
  return ARCHIVE_EXTENSIONS.has(lower.slice(dot + 1));
}

export function sanitizeArchiveEntryPath(rawPath: string): string | null {
  if (!rawPath) return null;
  let normalized = rawPath.replace(/\\/g, '/').trim();
  // Strip Windows drive prefix (e.g. C:/)
  normalized = normalized.replace(/^[a-zA-Z]:/, '');
  // Strip leading slashes or ./
  normalized = normalized.replace(/^\/+/, '');
  if (!normalized) return null;

  const rawSegments = normalized.split('/');
  const safeSegments: string[] = [];

  for (const segment of rawSegments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') return null;
    // Reject NUL or control characters
    if (/[\x00-\x1f]/.test(segment)) return null;
    safeSegments.push(segment);
  }

  if (safeSegments.length === 0) return null;
  return safeSegments.join('/');
}

function getExtensionFromName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function getBaseName(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

function hasPrefix(bytes: Uint8Array, sig: number[]): boolean {
  if (bytes.length < sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[i] !== sig[i]) return false;
  }
  return true;
}

function isTarBuffer(bytes: Uint8Array): boolean {
  if (bytes.length < 512) return false;
  // POSIX USTAR magic "ustar" at offset 257
  if (
    bytes[257] === 0x75 &&
    bytes[258] === 0x73 &&
    bytes[259] === 0x74 &&
    bytes[260] === 0x61 &&
    bytes[261] === 0x72
  ) {
    return true;
  }
  // Fallback: verify header checksum of first 512-byte block
  const storedChecksumStr = decodeAscii(bytes, 148, 8).trim();
  const storedChecksum = parseInt(storedChecksumStr, 8);
  if (!Number.isFinite(storedChecksum)) return false;
  let computed = 0;
  for (let i = 0; i < 512; i += 1) {
    computed += i >= 148 && i < 156 ? 32 : bytes[i];
  }
  return computed === storedChecksum && bytes[0] !== 0;
}

export function detectArchiveFormat(fileName: string, headerBytes?: Uint8Array): ArchiveFormat {
  const lower = fileName.trim().toLowerCase();

  if (headerBytes && headerBytes.length >= 4) {
    // RAR5: Rar!\x1a\x07\x01\x00
    if (hasPrefix(headerBytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])) {
      return 'rar5';
    }
    // RAR4: Rar!\x1a\x07\x00
    if (hasPrefix(headerBytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])) {
      return 'rar4';
    }
    // 7z: 37 7A BC AF 27 1C
    if (hasPrefix(headerBytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
      return '7z';
    }
    // ZIP: PK\x03\x04 or PK\x05\x06 (empty zip)
    if (
      hasPrefix(headerBytes, [0x50, 0x4b, 0x03, 0x04]) ||
      hasPrefix(headerBytes, [0x50, 0x4b, 0x05, 0x06])
    ) {
      return 'zip';
    }
    // GZIP: 1F 8B
    if (hasPrefix(headerBytes, [0x1f, 0x8b])) {
      if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz';
      return 'gzip';
    }
    if (isTarBuffer(headerBytes)) {
      return 'tar';
    }
  }

  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz';
  if (lower.endsWith('.tar')) return 'tar';
  if (lower.endsWith('.gz')) return 'gzip';
  if (lower.endsWith('.zip')) return 'zip';
  if (lower.endsWith('.rar')) return 'rar5';
  if (lower.endsWith('.7z')) return '7z';
  return 'unknown';
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
const utf16LeDecoder = new TextDecoder('utf-16le', { fatal: false });

function decodeAscii(bytes: Uint8Array, offset: number, length: number): string {
  let end = offset;
  const max = Math.min(bytes.length, offset + length);
  while (end < max && bytes[end] !== 0) {
    end += 1;
  }
  return utf8Decoder.decode(bytes.subarray(offset, end));
}

function parseTarOctal(bytes: Uint8Array, offset: number, length: number): number {
  const first = bytes[offset];
  // GNU base-256 extension for very large numbers
  if ((first & 0x80) !== 0) {
    let val = first & 0x7f;
    for (let i = 1; i < length; i += 1) {
      val = val * 256 + bytes[offset + i];
    }
    return val;
  }
  const str = decodeAscii(bytes, offset, length).trim();
  if (!str) return 0;
  const parsed = parseInt(str, 8);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parsePaxHeader(bytes: Uint8Array): Record<string, string> {
  const result: Record<string, string> = {};
  const text = utf8Decoder.decode(bytes);
  let pos = 0;
  while (pos < text.length) {
    const spaceIdx = text.indexOf(' ', pos);
    if (spaceIdx < 0) break;
    const len = parseInt(text.slice(pos, spaceIdx), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = text.slice(spaceIdx + 1, pos + len).replace(/\n$/, '');
    const eqIdx = record.indexOf('=');
    if (eqIdx > 0) {
      result[record.slice(0, eqIdx)] = record.slice(eqIdx + 1);
    }
    pos += len;
  }
  return result;
}

function parseTarBytes(bytes: Uint8Array): ArchiveEntryInfo[] {
  const entries: ArchiveEntryInfo[] = [];
  let offset = 0;
  let pendingLongName: string | null = null;
  let pendingPax: Record<string, string> | null = null;

  while (offset + 512 <= bytes.length) {
    // Check for zeroed end-of-archive block
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (bytes[offset + i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = decodeAscii(bytes, offset, 100);
    const prefix = decodeAscii(bytes, offset + 345, 155);
    const size = parseTarOctal(bytes, offset + 124, 12);
    const mtimeSec = parseTarOctal(bytes, offset + 136, 12);
    const typeFlag = String.fromCharCode(bytes[offset + 156]);
    const dataOffset = offset + 512;
    const paddedSize = Math.ceil(size / 512) * 512;
    const nextOffset = dataOffset + paddedSize;

    if (dataOffset + size > bytes.length) break;

    // GNU LongName ('L')
    if (typeFlag === 'L') {
      pendingLongName = decodeAscii(bytes, dataOffset, size).trim();
      offset = nextOffset;
      continue;
    }

    // PAX Extended Header ('x')
    if (typeFlag === 'x') {
      pendingPax = parsePaxHeader(bytes.subarray(dataOffset, dataOffset + size));
      offset = nextOffset;
      continue;
    }

    // Global PAX ('g') or GNU LongLink ('K') -> skip metadata
    if (typeFlag === 'g' || typeFlag === 'K') {
      offset = nextOffset;
      continue;
    }

    const combinedName =
      pendingPax?.path ||
      pendingLongName ||
      (prefix ? `${prefix}/${rawName}` : rawName);
    const finalSize = pendingPax?.size ? Number(pendingPax.size) || size : size;
    pendingLongName = null;
    pendingPax = null;

    const isDir = typeFlag === '5' || combinedName.endsWith('/');
    const safePath = sanitizeArchiveEntryPath(combinedName);

    if (safePath && (typeFlag === '0' || typeFlag === '\0' || typeFlag === '5')) {
      const entryPath = isDir ? `${safePath}/` : safePath;
      const baseName = getBaseName(safePath);
      const sliceOffset = dataOffset;
      const sliceLength = Math.min(finalSize, bytes.length - sliceOffset);
      entries.push({
        path: entryPath,
        name: baseName,
        dir: isDir,
        size: isDir ? 0 : sliceLength,
        compressedSize: isDir ? 0 : sliceLength,
        date: mtimeSec > 0 ? new Date(mtimeSec * 1000) : null,
        ext: isDir ? '' : getExtensionFromName(baseName),
        method: 'TAR',
        canExtractInBrowser: true,
        extractBytes: isDir
          ? undefined
          : async () => bytes.slice(sliceOffset, sliceOffset + sliceLength),
      });
    }

    offset = nextOffset;
  }

  return entries;
}

async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Descompressão GZIP não suportada neste navegador.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const response = new Response(stream);
  const buf = await response.arrayBuffer();
  return new Uint8Array(buf);
}

function readGzipHeaderFilename(bytes: Uint8Array): string | null {
  if (bytes.length < 10 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return null;
  const flags = bytes[3];
  let pos = 10;
  // FEXTRA
  if ((flags & 0x04) !== 0) {
    if (pos + 2 > bytes.length) return null;
    const xlen = bytes[pos] | (bytes[pos + 1] << 8);
    pos += 2 + xlen;
  }
  // FNAME
  if ((flags & 0x08) !== 0) {
    const start = pos;
    while (pos < bytes.length && bytes[pos] !== 0) pos += 1;
    if (pos > start) {
      return utf8Decoder.decode(bytes.subarray(start, pos));
    }
  }
  return null;
}

function decodeDosDateTime(dosTime: number): Date | null {
  if (!dosTime) return null;
  const sec = (dosTime & 0x1f) * 2;
  const min = (dosTime >> 5) & 0x3f;
  const hour = (dosTime >> 11) & 0x1f;
  const day = (dosTime >> 16) & 0x1f;
  const month = ((dosTime >> 21) & 0x0f) - 1;
  const year = ((dosTime >> 25) & 0x7f) + 1980;
  if (day <= 0 || month < 0 || month > 11) return null;
  return new Date(year, month, day, hour, min, sec);
}

function parseRar4Bytes(bytes: Uint8Array): { entries: ArchiveEntryInfo[]; encrypted: boolean } {
  const entries: ArchiveEntryInfo[] = [];
  let encrypted = false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 7; // Skip 7-byte RAR4 marker

  while (offset + 7 <= bytes.length) {
    const headType = bytes[offset + 2];
    const headFlags = view.getUint16(offset + 3, true);
    const headSize = view.getUint16(offset + 5, true);
    if (headSize < 7 || offset + headSize > bytes.length) break;

    let addSize = 0;
    if ((headFlags & 0x8000) !== 0 || headType === 0x74) {
      if (offset + 11 <= bytes.length) {
        addSize = view.getUint32(offset + 7, true);
      }
    }

    // Main archive header encrypted flag
    if (headType === 0x73 && (headFlags & 0x0080) !== 0) {
      encrypted = true;
    }

    // File header (0x74)
    if (headType === 0x74 && headSize >= 32) {
      let packSize = view.getUint32(offset + 7, true);
      let unpSize = view.getUint32(offset + 11, true);
      const dosTime = view.getUint32(offset + 20, true);
      const method = bytes[offset + 25];
      const nameSize = view.getUint16(offset + 26, true);
      let nameOffset = offset + 32;

      // Large file 64-bit extension
      if ((headFlags & 0x0100) !== 0 && headSize >= 40) {
        const highPack = view.getUint32(offset + 32, true);
        const highUnp = view.getUint32(offset + 36, true);
        packSize += highPack * 0x100000000;
        unpSize += highUnp * 0x100000000;
        nameOffset += 8;
        addSize = packSize;
      }

      const nameBytesEnd = Math.min(offset + headSize, nameOffset + nameSize);
      const rawName = utf8Decoder.decode(bytes.subarray(nameOffset, nameBytesEnd)).split('\0')[0];
      const isDir = (headFlags & 0x00e0) === 0x00e0;
      const isEncrypted = (headFlags & 0x0004) !== 0;
      if (isEncrypted) encrypted = true;
      const isStored = method === 0x30;
      const isSplit = (headFlags & 0x0003) !== 0;

      const safePath = sanitizeArchiveEntryPath(rawName);
      const dataStart = offset + headSize;

      if (safePath) {
        const baseName = getBaseName(safePath);
        const canExtract =
          !isEncrypted &&
          !isSplit &&
          (isDir || (isStored && dataStart + packSize <= bytes.length));
        entries.push({
          path: isDir ? `${safePath}/` : safePath,
          name: baseName,
          dir: isDir,
          size: isDir ? 0 : unpSize,
          compressedSize: isDir ? 0 : packSize,
          date: decodeDosDateTime(dosTime),
          ext: isDir ? '' : getExtensionFromName(baseName),
          encrypted: isEncrypted,
          method: isStored ? 'Store' : `RAR4-m${method - 0x30}`,
          canExtractInBrowser: canExtract,
          extractBytes:
            !isDir && canExtract
              ? async () => bytes.slice(dataStart, dataStart + packSize)
              : undefined,
        });
      }
    }

    // End of archive block
    if (headType === 0x7b) break;

    const next = offset + headSize + addSize;
    if (next <= offset) break;
    offset = next;
  }

  return { entries, encrypted };
}

function readVint(bytes: Uint8Array, pos: number): { value: number; next: number } | null {
  let value = 0;
  let shift = 0;
  let cursor = pos;
  for (let i = 0; i < 10; i += 1) {
    if (cursor >= bytes.length) return null;
    const b = bytes[cursor];
    cursor += 1;
    value += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) {
      return { value, next: cursor };
    }
    shift += 7;
  }
  return null;
}

function parseRar5Bytes(bytes: Uint8Array): { entries: ArchiveEntryInfo[]; encrypted: boolean } {
  const entries: ArchiveEntryInfo[] = [];
  let encrypted = false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8; // Skip 8-byte RAR5 signature

  while (offset + 5 < bytes.length) {
    // 4-byte Header CRC32
    const headSizeRead = readVint(bytes, offset + 4);
    if (!headSizeRead) break;
    const headSize = headSizeRead.value;
    const headStart = headSizeRead.next;
    const headEnd = headStart + headSize;
    if (headSize <= 0 || headEnd > bytes.length) break;

    let pos = headStart;
    const headTypeRead = readVint(bytes, pos);
    if (!headTypeRead) break;
    const headType = headTypeRead.value;
    pos = headTypeRead.next;

    const headFlagsRead = readVint(bytes, pos);
    if (!headFlagsRead) break;
    const headFlags = headFlagsRead.value;
    pos = headFlagsRead.next;

    if ((headFlags & 0x0001) !== 0) {
      const extraSizeRead = readVint(bytes, pos);
      if (!extraSizeRead) break;
      pos = extraSizeRead.next;
    }

    let dataSize = 0;
    if ((headFlags & 0x0002) !== 0) {
      const dataSizeRead = readVint(bytes, pos);
      if (!dataSizeRead) break;
      dataSize = dataSizeRead.value;
      pos = dataSizeRead.next;
    }

    // Encryption header (4)
    if (headType === 4) {
      encrypted = true;
    }

    // File header (2)
    if (headType === 2) {
      const fileFlagsRead = readVint(bytes, pos);
      const unpSizeRead = fileFlagsRead ? readVint(bytes, fileFlagsRead.next) : null;
      const attrsRead = unpSizeRead ? readVint(bytes, unpSizeRead.next) : null;

      if (fileFlagsRead && unpSizeRead && attrsRead) {
        const fileFlags = fileFlagsRead.value;
        const unpSize = unpSizeRead.value;
        let cursor = attrsRead.next;

        let mtime: Date | null = null;
        if ((fileFlags & 0x0002) !== 0 && cursor + 4 <= headEnd) {
          const unixSec = view.getUint32(cursor, true);
          mtime = unixSec > 0 ? new Date(unixSec * 1000) : null;
          cursor += 4;
        }
        if ((fileFlags & 0x0004) !== 0 && cursor + 4 <= headEnd) {
          cursor += 4; // Data CRC32
        }

        const compInfoRead = readVint(bytes, cursor);
        const hostOsRead = compInfoRead ? readVint(bytes, compInfoRead.next) : null;
        const nameLenRead = hostOsRead ? readVint(bytes, hostOsRead.next) : null;

        if (compInfoRead && hostOsRead && nameLenRead) {
          const compInfo = compInfoRead.value;
          const compMethod = (compInfo >> 7) & 0x07; // 0 = Store
          const nameStart = nameLenRead.next;
          const nameEnd = Math.min(headEnd, nameStart + nameLenRead.value);
          const rawName = utf8Decoder.decode(bytes.subarray(nameStart, nameEnd));
          const isDir = (fileFlags & 0x0001) !== 0;
          const isSplit = (headFlags & 0x0018) !== 0;
          const isStored = compMethod === 0;
          const safePath = sanitizeArchiveEntryPath(rawName);
          const dataStart = headEnd;

          if (safePath) {
            const baseName = getBaseName(safePath);
            const canExtract =
              !encrypted &&
              !isSplit &&
              (isDir || (isStored && dataStart + dataSize <= bytes.length));
            entries.push({
              path: isDir ? `${safePath}/` : safePath,
              name: baseName,
              dir: isDir,
              size: isDir ? 0 : unpSize,
              compressedSize: isDir ? 0 : dataSize,
              date: mtime,
              ext: isDir ? '' : getExtensionFromName(baseName),
              encrypted,
              method: isStored ? 'Store' : `RAR5-m${compMethod}`,
              canExtractInBrowser: canExtract,
              extractBytes:
                !isDir && canExtract
                  ? async () => bytes.slice(dataStart, dataStart + dataSize)
                  : undefined,
            });
          }
        }
      }
    }

    // End of archive (5)
    if (headType === 5) break;

    const next = headEnd + dataSize;
    if (next <= offset) break;
    offset = next;
  }

  return { entries, encrypted };
}

function read7zUint64(bytes: Uint8Array, pos: number): { value: number; next: number } | null {
  if (pos >= bytes.length) return null;
  const first = bytes[pos];
  let mask = 0x80;
  let value = 0;
  let cursor = pos + 1;
  for (let i = 0; i < 8; i += 1) {
    if ((first & mask) === 0) {
      const high = first & (mask - 1);
      value += high * Math.pow(2, 8 * i);
      return { value, next: cursor };
    }
    if (cursor >= bytes.length) return null;
    value += bytes[cursor] * Math.pow(2, 8 * i);
    cursor += 1;
    mask >>= 1;
  }
  return { value, next: cursor };
}

function parse7zMetadata(bytes: Uint8Array): {
  entries: ArchiveEntryInfo[];
  encodedHeader: boolean;
} {
  const entries: ArchiveEntryInfo[] = [];
  if (bytes.length < 32) return { entries, encodedHeader: false };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nextHeaderOffset =
    view.getUint32(12, true) + view.getUint32(16, true) * 0x100000000;
  const nextHeaderSize =
    view.getUint32(20, true) + view.getUint32(24, true) * 0x100000000;

  const headerStart = 32 + nextHeaderOffset;
  if (headerStart >= bytes.length || headerStart + nextHeaderSize > bytes.length) {
    return { entries, encodedHeader: false };
  }

  const headerType = bytes[headerStart];
  // 0x17 = kEncodedHeader (LZMA-compressed metadata header)
  if (headerType === 0x17) {
    return { entries, encodedHeader: true };
  }

  // 0x01 = kHeader (uncompressed metadata header — scan for kFilesInfo 0x05 + kName 0x11)
  if (headerType === 0x01) {
    const end = Math.min(bytes.length, headerStart + nextHeaderSize);
    for (let i = headerStart + 1; i < end - 3; i += 1) {
      if (bytes[i] === 0x05) {
        const countRead = read7zUint64(bytes, i + 1);
        if (!countRead || countRead.value <= 0 || countRead.value > 50000) continue;
        let cursor = countRead.next;
        while (cursor < end) {
          const propType = bytes[cursor];
          cursor += 1;
          if (propType === 0x00) break; // kEnd
          const propSizeRead = read7zUint64(bytes, cursor);
          if (!propSizeRead) break;
          const propDataStart = propSizeRead.next;
          const propDataEnd = propDataStart + propSizeRead.value;
          if (propDataEnd > end) break;

          // kName = 0x11
          if (propType === 0x11 && propSizeRead.value > 2) {
            const external = bytes[propDataStart];
            if (external === 0) {
              const decoded = utf16LeDecoder.decode(
                bytes.subarray(propDataStart + 1, propDataEnd)
              );
              const names = decoded.split('\0').filter(Boolean);
              for (const rawName of names) {
                const safePath = sanitizeArchiveEntryPath(rawName);
                if (!safePath) continue;
                const baseName = getBaseName(safePath);
                const isDir = rawName.endsWith('/');
                entries.push({
                  path: isDir ? `${safePath}/` : safePath,
                  name: baseName,
                  dir: isDir,
                  size: 0,
                  compressedSize: 0,
                  date: null,
                  ext: isDir ? '' : getExtensionFromName(baseName),
                  method: '7z',
                  canExtractInBrowser: false,
                });
              }
            }
          }
          cursor = propDataEnd;
        }
        if (entries.length > 0) break;
      }
    }
  }

  return { entries, encodedHeader: false };
}

export async function inspectArchiveBuffer(
  buffer: ArrayBuffer,
  fileName: string
): Promise<InspectedArchive> {
  const bytes = new Uint8Array(buffer);
  const format = detectArchiveFormat(fileName, bytes);

  if (format === 'zip') {
    const zip = await JSZip.loadAsync(buffer);
    const entries: ArchiveEntryInfo[] = [];
    zip.forEach((rawPath, zipObj) => {
      const safePath = sanitizeArchiveEntryPath(rawPath);
      if (!safePath) return;
      const isDir = zipObj.dir || rawPath.endsWith('/');
      const baseName = getBaseName(safePath);
      const internalData = (zipObj as unknown as {
        _data?: { uncompressedSize?: number; compressedSize?: number };
      })._data;
      entries.push({
        path: isDir ? `${safePath}/` : safePath,
        name: baseName,
        dir: isDir,
        size: internalData?.uncompressedSize ?? 0,
        compressedSize: internalData?.compressedSize ?? 0,
        date: zipObj.date || null,
        ext: isDir ? '' : getExtensionFromName(baseName),
        method: 'ZIP',
        canExtractInBrowser: true,
        extractBytes: isDir ? undefined : () => zipObj.async('uint8array'),
      });
    });
    return {
      format: 'zip',
      formatLabel: 'ZIP',
      entries,
      canExtractAllInBrowser: true,
      hasEncryptedEntries: false,
      supportsNativeFallback: true,
    };
  }

  if (format === 'tar') {
    const entries = parseTarBytes(bytes);
    return {
      format: 'tar',
      formatLabel: 'TAR',
      entries,
      canExtractAllInBrowser: true,
      hasEncryptedEntries: false,
      supportsNativeFallback: true,
    };
  }

  if (format === 'tar.gz' || format === 'gzip') {
    const decompressed = await gunzipBytes(bytes);
    if (format === 'tar.gz' || isTarBuffer(decompressed)) {
      const entries = parseTarBytes(decompressed);
      return {
        format: 'tar.gz',
        formatLabel: 'TAR.GZ',
        entries,
        canExtractAllInBrowser: true,
        hasEncryptedEntries: false,
        supportsNativeFallback: true,
      };
    }

    const headerName = readGzipHeaderFilename(bytes);
    const fallbackName = fileName.replace(/\.gz$/i, '') || `${fileName}.out`;
    const innerName = sanitizeArchiveEntryPath(headerName || fallbackName) || 'arquivo_extraido';
    const baseName = getBaseName(innerName);
    return {
      format: 'gzip',
      formatLabel: 'GZIP',
      entries: [
        {
          path: innerName,
          name: baseName,
          dir: false,
          size: decompressed.byteLength,
          compressedSize: bytes.byteLength,
          date: null,
          ext: getExtensionFromName(baseName),
          method: 'GZIP',
          canExtractInBrowser: true,
          extractBytes: async () => decompressed,
        },
      ],
      canExtractAllInBrowser: true,
      hasEncryptedEntries: false,
      supportsNativeFallback: true,
    };
  }

  if (format === 'rar4' || format === 'rar5') {
    const parsed = format === 'rar5' ? parseRar5Bytes(bytes) : parseRar4Bytes(bytes);
    const fileEntries = parsed.entries.filter((item) => !item.dir);
    const allExtractable =
      fileEntries.length > 0 && fileEntries.every((item) => item.canExtractInBrowser);
    return {
      format,
      formatLabel: format === 'rar5' ? 'RAR5' : 'RAR4',
      entries: parsed.entries,
      canExtractAllInBrowser: allExtractable,
      hasEncryptedEntries: parsed.encrypted,
      supportsNativeFallback: true,
      notice: parsed.encrypted
        ? 'Este arquivo RAR possui cabeçalhos ou arquivos protegidos por senha.'
        : allExtractable
          ? undefined
          : 'Conteúdo listado diretamente. Arquivos RAR comprimidos podem ser extraídos nativamente no aplicativo desktop (ou usando 7-Zip/WinRAR).',
    };
  }

  if (format === '7z') {
    const parsed = parse7zMetadata(bytes);
    return {
      format: '7z',
      formatLabel: '7-ZIP',
      entries: parsed.entries,
      canExtractAllInBrowser: false,
      hasEncryptedEntries: false,
      supportsNativeFallback: true,
      notice: parsed.encodedHeader
        ? 'Este arquivo 7-Zip usa cabeçalho comprimido em LZMA. Use "Extrair no Desktop" para descompactar nativamente com 7-Zip/tar.'
        : parsed.entries.length === 0
          ? 'Arquivo 7-Zip válido detectado. Use "Extrair no Desktop" para descompactar o conteúdo completo.'
          : 'Lista de arquivos lida do cabeçalho 7-Zip. Use "Extrair no Desktop" para descompactar os itens.',
    };
  }

  throw new Error('Formato de arquivo compactado não reconhecido ou corrompido.');
}

/**
 * RAR inspection by slices: walks only the headers of a (possibly huge)
 * .rar via Blob.slice, skipping compressed data by offset, so listing a
 * multi-GB archive never loads it into memory. Stored (uncompressed)
 * entries can be previewed/extracted by reading just their byte range;
 * compressed entries still need the native extractor (desktop), exactly
 * as before. Multipart names (.part1.rar) are recognised and reported.
 */
export function isMultipartRarName(fileName: string): boolean {
  return /\.part\d+\.rar$/i.test(fileName.trim());
}

const RAR_HEADER_SLICE_CAP = 1024 * 1024;

async function readSlice(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(start, Math.min(end, blob.size)).arrayBuffer());
}

export async function inspectRarBlob(blob: Blob, fileName: string): Promise<InspectedArchive> {
  const head = await readSlice(blob, 0, 8);
  const hasRarSignature =
    hasPrefix(head, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]) ||
    hasPrefix(head, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
  const format = hasRarSignature ? detectArchiveFormat(fileName, head) : 'unknown';
  if (format !== 'rar4' && format !== 'rar5') {
    throw new Error('Este arquivo não é um RAR válido (assinatura não encontrada). Ele pode estar corrompido ou ser de outro formato com extensão .rar.');
  }
  const entries: ArchiveEntryInfo[] = [];
  let encrypted = false;
  let truncated = false;

  if (format === 'rar4') {
    let offset = 7;
    while (offset + 7 <= blob.size) {
      const fixed = await readSlice(blob, offset, offset + 32);
      if (fixed.length < 7) { truncated = true; break; }
      const view = new DataView(fixed.buffer, fixed.byteOffset, fixed.byteLength);
      const headType = fixed[2];
      const headFlags = view.getUint16(3, true);
      const headSize = view.getUint16(5, true);
      if (headSize < 7 || headSize > RAR_HEADER_SLICE_CAP) { truncated = true; break; }
      if (offset + headSize > blob.size) { truncated = true; break; }
      let addSize = 0;
      if ((headFlags & 0x8000) !== 0 || headType === 0x74) {
        if (fixed.length >= 11) addSize = view.getUint32(7, true);
      }
      if (headType === 0x73 && (headFlags & 0x0080) !== 0) encrypted = true;
      if (headType === 0x74 && headSize >= 32) {
        const header = await readSlice(blob, offset, offset + headSize);
        const hv = new DataView(header.buffer, header.byteOffset, header.byteLength);
        let packSize = hv.getUint32(7, true);
        let unpSize = hv.getUint32(11, true);
        const dosTime = hv.getUint32(20, true);
        const method = header[25];
        const nameSize = hv.getUint16(26, true);
        let nameOffset = 32;
        if ((headFlags & 0x0100) !== 0 && headSize >= 40) {
          packSize += hv.getUint32(32, true) * 0x100000000;
          unpSize += hv.getUint32(36, true) * 0x100000000;
          nameOffset += 8;
          addSize = packSize;
        }
        const rawName = utf8Decoder.decode(header.subarray(nameOffset, Math.min(headSize, nameOffset + nameSize))).split('\0')[0];
        const isDir = (headFlags & 0x00e0) === 0x00e0;
        const isEncrypted = (headFlags & 0x0004) !== 0;
        if (isEncrypted) encrypted = true;
        const isStored = method === 0x30;
        const isSplit = (headFlags & 0x0003) !== 0;
        const safePath = sanitizeArchiveEntryPath(rawName);
        const dataStart = offset + headSize;
        if (safePath) {
          const baseName = getBaseName(safePath);
          const canExtract = !isEncrypted && !isSplit && (isDir || (isStored && dataStart + packSize <= blob.size));
          entries.push({
            path: isDir ? `${safePath}/` : safePath,
            name: baseName, dir: isDir,
            size: isDir ? 0 : unpSize,
            compressedSize: isDir ? 0 : packSize,
            date: decodeDosDateTime(dosTime),
            ext: isDir ? '' : getExtensionFromName(baseName),
            encrypted: isEncrypted,
            method: isStored ? 'Store' : `RAR4-m${method - 0x30}`,
            canExtractInBrowser: canExtract,
            extractBytes: !isDir && canExtract
              ? async () => readSlice(blob, dataStart, dataStart + packSize)
              : undefined,
          });
        }
      }
      if (headType === 0x7b) break;
      const next = offset + headSize + addSize;
      if (next <= offset) { truncated = true; break; }
      offset = next;
    }
  } else {
    let offset = 8;
    while (offset + 5 < blob.size) {
      // Header size vint sits right after the 4-byte CRC; read a small
      // window first, then exactly the header (never the data area).
      const probe = await readSlice(blob, offset, offset + 64);
      const headSizeRead = readVint(probe, 4);
      if (!headSizeRead) { truncated = true; break; }
      const headSize = headSizeRead.value;
      if (headSize <= 0 || headSize > RAR_HEADER_SLICE_CAP) { truncated = true; break; }
      const headStart = offset + headSizeRead.next;
      const headEnd = headStart + headSize;
      if (headEnd > blob.size) { truncated = true; break; }
      const header = await readSlice(blob, headStart, headEnd);
      const hv = new DataView(header.buffer, header.byteOffset, header.byteLength);
      let pos = 0;
      const headTypeRead = readVint(header, pos); if (!headTypeRead) break;
      const headType = headTypeRead.value; pos = headTypeRead.next;
      const headFlagsRead = readVint(header, pos); if (!headFlagsRead) break;
      const headFlags = headFlagsRead.value; pos = headFlagsRead.next;
      if ((headFlags & 0x0001) !== 0) {
        const extra = readVint(header, pos); if (!extra) break; pos = extra.next;
      }
      let dataSize = 0;
      if ((headFlags & 0x0002) !== 0) {
        const ds = readVint(header, pos); if (!ds) break; dataSize = ds.value; pos = ds.next;
      }
      if (headType === 4) encrypted = true;
      if (headType === 2) {
        const fileFlagsRead = readVint(header, pos);
        const unpSizeRead = fileFlagsRead ? readVint(header, fileFlagsRead.next) : null;
        const attrsRead = unpSizeRead ? readVint(header, unpSizeRead.next) : null;
        if (fileFlagsRead && unpSizeRead && attrsRead) {
          const fileFlags = fileFlagsRead.value;
          const unpSize = unpSizeRead.value;
          let cursor = attrsRead.next;
          let mtime: Date | null = null;
          if ((fileFlags & 0x0002) !== 0 && cursor + 4 <= header.length) {
            const unixSec = hv.getUint32(cursor, true);
            mtime = unixSec > 0 ? new Date(unixSec * 1000) : null;
            cursor += 4;
          }
          if ((fileFlags & 0x0004) !== 0 && cursor + 4 <= header.length) cursor += 4;
          const compInfoRead = readVint(header, cursor);
          const hostOsRead = compInfoRead ? readVint(header, compInfoRead.next) : null;
          const nameLenRead = hostOsRead ? readVint(header, hostOsRead.next) : null;
          if (compInfoRead && hostOsRead && nameLenRead) {
            const compMethod = (compInfoRead.value >> 7) & 0x07;
            const nameStart = nameLenRead.next;
            const rawName = utf8Decoder.decode(header.subarray(nameStart, Math.min(header.length, nameStart + nameLenRead.value)));
            const isDir = (fileFlags & 0x0001) !== 0;
            const isSplit = (headFlags & 0x0018) !== 0;
            const isStored = compMethod === 0;
            const safePath = sanitizeArchiveEntryPath(rawName);
            const dataStart = headEnd;
            if (safePath) {
              const baseName = getBaseName(safePath);
              const canExtract = !encrypted && !isSplit && (isDir || (isStored && dataStart + dataSize <= blob.size));
              entries.push({
                path: isDir ? `${safePath}/` : safePath,
                name: baseName, dir: isDir,
                size: isDir ? 0 : unpSize,
                compressedSize: isDir ? 0 : dataSize,
                date: mtime,
                ext: isDir ? '' : getExtensionFromName(baseName),
                encrypted,
                method: isStored ? 'Store' : `RAR5-m${compMethod}`,
                canExtractInBrowser: canExtract,
                extractBytes: !isDir && canExtract
                  ? async () => readSlice(blob, dataStart, dataStart + dataSize)
                  : undefined,
              });
            }
          }
        }
      }
      if (headType === 5) break;
      const next = headEnd + dataSize;
      if (next <= offset) { truncated = true; break; }
      offset = next;
    }
  }

  if (entries.length === 0 && !encrypted) {
    throw new Error(truncated
      ? 'Este RAR parece incompleto ou corrompido: os cabeçalhos terminam antes do esperado. Se for multipart (.part1.rar, .part2.rar...), baixe todas as partes e abra a primeira.'
      : 'Nenhum arquivo foi encontrado dentro deste RAR. Ele pode estar corrompido ou protegido por senha nos cabeçalhos.');
  }
  const fileEntries = entries.filter((i) => !i.dir);
  const allExtractable = fileEntries.length > 0 && fileEntries.every((i) => i.canExtractInBrowser);
  const multipart = isMultipartRarName(fileName);
  return {
    format,
    formatLabel: format === 'rar5' ? 'RAR5' : 'RAR4',
    entries,
    canExtractAllInBrowser: allExtractable,
    hasEncryptedEntries: encrypted,
    supportsNativeFallback: true,
    notice: encrypted
      ? 'Este RAR é protegido por senha. A listagem pode estar oculta; extraia pelo aplicativo desktop informando a senha no 7-Zip/WinRAR, ou remova a senha do arquivo.'
      : multipart
        ? 'RAR em várias partes: a listagem veio desta parte. Para extrair, mantenha todas as partes (.part1, .part2...) na mesma pasta e extraia a partir da primeira.'
        : truncated
          ? 'A listagem parou antes do fim do arquivo — ele pode estar incompleto ou corrompido. Os itens acima foram lidos dos cabeçalhos.'
          : allExtractable
            ? undefined
            : 'Conteúdo listado lendo só os cabeçalhos, sem carregar o arquivo inteiro. Itens comprimidos são extraídos nativamente no aplicativo desktop (7-Zip/WinRAR).',
  };
}
