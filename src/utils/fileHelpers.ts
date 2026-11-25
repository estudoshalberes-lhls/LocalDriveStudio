import DOMPurify from 'dompurify';
import type { EditorKind, FileCategory } from '../types/files';

const DOC_EXTENSIONS = new Set(['docx']);
const SHEET_EXTENSIONS = new Set(['xlsx', 'xls', 'ods']);
const PDF_EXTENSIONS = new Set(['pdf']);
const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'log',
  'html',
  'htm',
  'css',
  'scss',
  'js',
  'jsx',
  'ts',
  'tsx',
  'xml',
  'yaml',
  'yml',
  'sql',
  'py',
  'sh',
  'env',
  'ini',
  'toml',
  'svg',
]);
const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'ico',
  'avif',
]);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'ogg']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'flac', 'aac']);

export function getExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === fileName.length - 1) {
    return '';
  }
  return fileName.slice(lastDot + 1).toLowerCase();
}

export function classifyFile(
  fileName: string,
  kind: 'file' | 'directory'
): { category: FileCategory; editorKind: EditorKind } {
  if (kind === 'directory') {
    return { category: 'folder', editorKind: 'unsupported' };
  }

  const ext = getExtension(fileName);

  if (DOC_EXTENSIONS.has(ext)) {
    return { category: 'document', editorKind: 'docx' };
  }
  if (SHEET_EXTENSIONS.has(ext) || ext === 'csv') {
    return { category: 'spreadsheet', editorKind: 'spreadsheet' };
  }
  if (PDF_EXTENSIONS.has(ext)) {
    return { category: 'pdf', editorKind: 'pdf' };
  }
  if (IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext) || AUDIO_EXTENSIONS.has(ext)) {
    return { category: 'media', editorKind: 'media' };
  }
  if (TEXT_EXTENSIONS.has(ext)) {
    return { category: 'text', editorKind: 'text' };
  }

  return { category: 'other', editorKind: 'unsupported' };
}

export function isImageExtension(ext: string): boolean {
  return IMAGE_EXTENSIONS.has(ext.toLowerCase()) || ext.toLowerCase() === 'svg';
}

export function isVideoExtension(ext: string): boolean {
  return VIDEO_EXTENSIONS.has(ext.toLowerCase());
}

export function isAudioExtension(ext: string): boolean {
  return AUDIO_EXTENSIONS.has(ext.toLowerCase());
}

export function getCategoryLabel(category: FileCategory, extension?: string): string {
  switch (category) {
    case 'folder':
      return 'Pasta';
    case 'document':
      return 'Documento Word';
    case 'spreadsheet':
      return extension === 'csv' ? 'Planilha CSV' : 'Planilha Excel';
    case 'pdf':
      return 'Documento PDF';
    case 'text':
      return extension ? `Texto (${extension.toUpperCase()})` : 'Texto';
    case 'media':
      if (extension && isVideoExtension(extension)) return 'Vídeo';
      if (extension && isAudioExtension(extension)) return 'Áudio';
      return 'Imagem';
    default:
      if (extension?.toLowerCase() === 'ldenc') return 'Cofre Criptografado';
      return extension ? `Arquivo ${extension.toUpperCase()}` : 'Arquivo';
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatDate(timestamp: number): string {
  if (!timestamp) return '—';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '—';
  }
}

export function validateEntryName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return 'Informe um nome válido.';
  }
  if (trimmed === '.' || trimmed === '..') {
    return 'Nome reservado não permitido.';
  }
  if (/[<>:"/\\|?*\u0000-\u001F]/.test(trimmed)) {
    return 'O nome contém caracteres inválidos para o sistema de arquivos.';
  }
  if (trimmed.length > 200) {
    return 'O nome é muito longo (máximo de 200 caracteres).';
  }
  return null;
}

export function sanitizeHtmlContent(rawHtml: string): string {
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'style', 'meta', 'link'],
    FORBID_ATTR: [
      'onerror',
      'onload',
      'onclick',
      'onmouseover',
      'onfocus',
      'onblur',
      'style',
    ],
    ALLOWED_URI_REGEXP:
      /^(?:(?:https?|mailto):|data:image\/(?:png|jpeg|jpg|webp|gif);base64,|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
  });
}

export function guessMimeType(fileName: string): string {
  const ext = getExtension(fileName);
  const map: Record<string, string> = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    csv: 'text/csv;charset=utf-8',
    pdf: 'application/pdf',
    txt: 'text/plain;charset=utf-8',
    md: 'text/markdown;charset=utf-8',
    json: 'application/json;charset=utf-8',
    html: 'text/html;charset=utf-8',
    css: 'text/css;charset=utf-8',
    js: 'text/javascript;charset=utf-8',
    ts: 'text/typescript;charset=utf-8',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ldenc: 'application/octet-stream',
  };
  return map[ext] || 'application/octet-stream';
}
