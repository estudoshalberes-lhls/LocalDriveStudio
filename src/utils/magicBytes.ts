import type { EditorKind, FileCategory } from '../types/files';

export interface DetectedMagicSignature {
  extension: string;
  mimeType: string;
  category: FileCategory;
  editorKind: EditorKind;
  label: string;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) return '';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function bytesContainAscii(bytes: Uint8Array, needle: string): boolean {
  if (bytes.length < needle.length) return false;
  outer: for (let i = 0; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
    }
    return true;
  }
  return false;
}

function looksLikeReadableText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true;
  // BOMs
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return true;
  }
  if (
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) ||
      (bytes[0] === 0xfe && bytes[1] === 0xff))
  ) {
    return true;
  }

  const limit = Math.min(bytes.length, 512);
  let controlBytes = 0;
  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    if (b === 0) return false; // NUL byte -> likely binary
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) {
      controlBytes += 1;
    }
  }
  return controlBytes / limit < 0.04;
}

/**
 * Detects actual file format from initial magic bytes (512B header slice),
 * enabling extensionless or misnamed files to open in the right viewer.
 */
export function detectFileSignature(
  bytes: Uint8Array
): DetectedMagicSignature | null {
  if (bytes.length < 2) return null;

  // PDF: %PDF-
  if (asciiAt(bytes, 0, 5) === '%PDF-') {
    return {
      extension: 'pdf',
      mimeType: 'application/pdf',
      category: 'pdf',
      editorKind: 'pdf',
      label: 'Documento PDF',
    };
  }

  // SQLite 3 database: "SQLite format 3\0"
  if (bytes.length >= 16 && asciiAt(bytes, 0, 15) === 'SQLite format 3') {
    return {
      extension: 'sqlite',
      mimeType: 'application/vnd.sqlite3',
      category: 'other',
      editorKind: 'sqlite',
      label: 'Banco SQLite',
    };
  }

  // RTF: {\rtf
  if (asciiAt(bytes, 0, 5) === '{\\rtf') {
    return {
      extension: 'rtf',
      mimeType: 'application/rtf',
      category: 'document',
      editorKind: 'rich-read',
      label: 'Documento RTF',
    };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return {
      extension: 'png',
      mimeType: 'image/png',
      category: 'media',
      editorKind: 'media',
      label: 'Imagem PNG',
    };
  }

  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return {
      extension: 'jpg',
      mimeType: 'image/jpeg',
      category: 'media',
      editorKind: 'media',
      label: 'Imagem JPEG',
    };
  }

  // GIF87a / GIF89a
  if (asciiAt(bytes, 0, 4) === 'GIF8') {
    return {
      extension: 'gif',
      mimeType: 'image/gif',
      category: 'media',
      editorKind: 'media',
      label: 'Imagem GIF',
    };
  }

  // RIFF containers (WEBP / WAV / AVI)
  if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF') {
    const sub = asciiAt(bytes, 8, 4);
    if (sub === 'WEBP') {
      return {
        extension: 'webp',
        mimeType: 'image/webp',
        category: 'media',
        editorKind: 'media',
        label: 'Imagem WebP',
      };
    }
    if (sub === 'WAVE') {
      return {
        extension: 'wav',
        mimeType: 'audio/wav',
        category: 'media',
        editorKind: 'media',
        label: 'Áudio WAV',
      };
    }
    if (sub === 'AVI ') {
      return {
        extension: 'avi',
        mimeType: 'video/x-msvideo',
        category: 'media',
        editorKind: 'media',
        label: 'Vídeo AVI',
      };
    }
  }

  // ISO BMFF / ftyp containers (HEIC, AVIF, MP4, MOV)
  if (bytes.length >= 12 && asciiAt(bytes, 4, 4) === 'ftyp') {
    const brand = asciiAt(bytes, 8, 4).toLowerCase();
    if (
      brand === 'heic' ||
      brand === 'heix' ||
      brand === 'hevc' ||
      brand === 'hevx' ||
      brand === 'mif1' ||
      brand === 'msf1'
    ) {
      return {
        extension: 'heic',
        mimeType: 'image/heic',
        category: 'media',
        editorKind: 'media',
        label: 'Imagem HEIC',
      };
    }
    if (brand === 'avif' || brand === 'avis') {
      return {
        extension: 'avif',
        mimeType: 'image/avif',
        category: 'media',
        editorKind: 'media',
        label: 'Imagem AVIF',
      };
    }
    if (brand === 'm4a ' || brand === 'm4b ') {
      return {
        extension: 'm4a',
        mimeType: 'audio/mp4',
        category: 'media',
        editorKind: 'media',
        label: 'Áudio M4A',
      };
    }
    if (brand === 'qt  ') {
      return {
        extension: 'mov',
        mimeType: 'video/quicktime',
        category: 'media',
        editorKind: 'media',
        label: 'Vídeo MOV',
      };
    }
    return {
      extension: 'mp4',
      mimeType: 'video/mp4',
      category: 'media',
      editorKind: 'media',
      label: 'Vídeo MP4',
    };
  }

  // MP3 (ID3 tag or MPEG sync frame)
  if (
    asciiAt(bytes, 0, 3) === 'ID3' ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return {
      extension: 'mp3',
      mimeType: 'audio/mpeg',
      category: 'media',
      editorKind: 'media',
      label: 'Áudio MP3',
    };
  }

  // OGG / Opus
  if (asciiAt(bytes, 0, 4) === 'OggS') {
    const isOpus = bytesContainAscii(bytes, 'OpusHead');
    return {
      extension: isOpus ? 'opus' : 'ogg',
      mimeType: isOpus ? 'audio/ogg; codecs=opus' : 'audio/ogg',
      category: 'media',
      editorKind: 'media',
      label: isOpus ? 'Áudio Opus' : 'Áudio OGG',
    };
  }

  // FLAC
  if (asciiAt(bytes, 0, 4) === 'fLaC') {
    return {
      extension: 'flac',
      mimeType: 'audio/flac',
      category: 'media',
      editorKind: 'media',
      label: 'Áudio FLAC',
    };
  }

  // Matroska / WebM (EBML header 1A 45 DF A3)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    const isWebm = bytesContainAscii(bytes, 'webm');
    return {
      extension: isWebm ? 'webm' : 'mkv',
      mimeType: isWebm ? 'video/webm' : 'video/x-matroska',
      category: 'media',
      editorKind: 'media',
      label: isWebm ? 'Vídeo WebM' : 'Vídeo MKV',
    };
  }

  // ZIP-based formats (PK\x03\x04): inspect first entries for ODT / EPUB / DOCX / XLSX / ZIP
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    if (bytesContainAscii(bytes, 'application/vnd.oasis.opendocument.text')) {
      return {
        extension: 'odt',
        mimeType: 'application/vnd.oasis.opendocument.text',
        category: 'document',
        editorKind: 'rich-read',
        label: 'Documento ODT',
      };
    }
    if (bytesContainAscii(bytes, 'application/epub+zip')) {
      return {
        extension: 'epub',
        mimeType: 'application/epub+zip',
        category: 'document',
        editorKind: 'epub',
        label: 'Livro EPUB',
      };
    }
    if (bytesContainAscii(bytes, 'word/')) {
      return {
        extension: 'docx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        category: 'document',
        editorKind: 'docx',
        label: 'Documento Word',
      };
    }
    if (bytesContainAscii(bytes, 'xl/')) {
      return {
        extension: 'xlsx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        category: 'spreadsheet',
        editorKind: 'spreadsheet',
        label: 'Planilha Excel',
      };
    }
    return {
      extension: 'zip',
      mimeType: 'application/zip',
      category: 'other',
      editorKind: 'zip',
      label: 'Arquivo ZIP',
    };
  }

  // SVG / HTML / JSON heuristic for extensionless text files
  if (looksLikeReadableText(bytes)) {
    const headText = new TextDecoder('utf-8', { fatal: false })
      .decode(bytes.subarray(0, Math.min(bytes.length, 512)))
      .trimStart();
    if (headText.startsWith('{') || headText.startsWith('[')) {
      return {
        extension: 'json',
        mimeType: 'application/json;charset=utf-8',
        category: 'text',
        editorKind: 'text',
        label: 'JSON (detectado)',
      };
    }
    if (/^<svg[\s>]/i.test(headText)) {
      return {
        extension: 'svg',
        mimeType: 'image/svg+xml',
        category: 'media',
        editorKind: 'media',
        label: 'Imagem SVG',
      };
    }
    return {
      extension: 'txt',
      mimeType: 'text/plain;charset=utf-8',
      category: 'text',
      editorKind: 'text',
      label: 'Texto (detectado)',
    };
  }

  return null;
}
