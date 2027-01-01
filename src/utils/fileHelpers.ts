import DOMPurify from 'dompurify';
import type { EditorKind, FileCategory } from '../types/files';

const DOC_EXTENSIONS = new Set(['docx']);
const RICH_READ_EXTENSIONS = new Set(['rtf', 'odt']);
const SHEET_EXTENSIONS = new Set(['xlsx', 'xls', 'ods']);
const PDF_EXTENSIONS = new Set(['pdf']);
const EPUB_EXTENSIONS = new Set(['epub']);
const SQLITE_EXTENSIONS = new Set(['sqlite', 'sqlite3', 'db']);
const FONT_EXTENSIONS = new Set(['ttf', 'otf', 'woff', 'woff2']);
const ARCHIVE_EXTENSIONS = new Set(['zip', 'rar', '7z', 'tar', 'tgz', 'gz']);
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
  'heic',
  'heif',
]);
const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'webm',
  'mov',
  'mkv',
  'ogg',
  'ogv',
  'avi',
  'flv',
  'f4v',
  'wmv',
  'asf',
  'ts',
  'mts',
  'm2ts',
  'vob',
  'mpg',
  'mpeg',
  '3gp',
  '3g2',
  'divx',
  'rmvb',
  'rm',
  'wtv',
  'mxf',
  'm1v',
  'm2v',
  'ogm',
  'y4m',
]);
const TRANSCODE_VIDEO_EXTENSIONS = new Set([
  'avi',
  'flv',
  'f4v',
  'wmv',
  'asf',
  'ts',
  'mts',
  'm2ts',
  'vob',
  'mpg',
  'mpeg',
  '3gp',
  '3g2',
  'divx',
  'rmvb',
  'rm',
  'wtv',
  'mxf',
  'm1v',
  'm2v',
  'ogm',
  'y4m',
  'ogg',
]);
const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'wav',
  'm4a',
  'flac',
  'aac',
  'opus',
  'oga',
  'weba',
  'spx',
]);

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
  if (RICH_READ_EXTENSIONS.has(ext)) {
    return { category: 'document', editorKind: 'rich-read' };
  }
  if (EPUB_EXTENSIONS.has(ext)) {
    return { category: 'document', editorKind: 'epub' };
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
  if (FONT_EXTENSIONS.has(ext)) {
    return { category: 'other', editorKind: 'font' };
  }
  if (SQLITE_EXTENSIONS.has(ext)) {
    return { category: 'other', editorKind: 'sqlite' };
  }
  if (ARCHIVE_EXTENSIONS.has(ext)) {
    return { category: 'other', editorKind: 'zip' };
  }

  return { category: 'other', editorKind: 'unsupported' };
}

export function isImageExtension(ext: string): boolean {
  return IMAGE_EXTENSIONS.has(ext.toLowerCase()) || ext.toLowerCase() === 'svg';
}

export function isHeicExtension(ext: string): boolean {
  const lower = ext.toLowerCase();
  return lower === 'heic' || lower === 'heif';
}

export function isVideoExtension(ext: string): boolean {
  return VIDEO_EXTENSIONS.has(ext.toLowerCase());
}

export function isTranscodeRecommendedVideoExtension(ext: string): boolean {
  return TRANSCODE_VIDEO_EXTENSIONS.has(ext.toLowerCase());
}

export function isAudioExtension(ext: string): boolean {
  return AUDIO_EXTENSIONS.has(ext.toLowerCase());
}

export function isOpusExtension(ext: string): boolean {
  return ext.toLowerCase() === 'opus';
}

export function isFontExtension(ext: string): boolean {
  return FONT_EXTENSIONS.has(ext.toLowerCase());
}

export function isEpubExtension(ext: string): boolean {
  return EPUB_EXTENSIONS.has(ext.toLowerCase());
}

export function isSqliteExtension(ext: string): boolean {
  return SQLITE_EXTENSIONS.has(ext.toLowerCase());
}

export function isArchiveExtension(ext: string): boolean {
  return ARCHIVE_EXTENSIONS.has(ext.toLowerCase());
}

export function getCategoryLabel(category: FileCategory, extension?: string): string {
  const extLower = extension?.toLowerCase() ?? '';
  switch (category) {
    case 'folder':
      return 'Pasta';
    case 'document':
      if (extLower === 'epub') return 'Livro EPUB';
      if (extLower === 'rtf') return 'Documento RTF';
      if (extLower === 'odt') return 'Documento ODT';
      return 'Documento Word';
    case 'spreadsheet':
      return extension === 'csv' ? 'Planilha CSV' : 'Planilha Excel';
    case 'pdf':
      return 'Documento PDF';
    case 'text':
      return extension ? `Texto (${extension.toUpperCase()})` : 'Texto';
    case 'media':
      if (extension && isVideoExtension(extension)) return 'Vídeo';
      if (extension && isOpusExtension(extension)) return 'Áudio Opus';
      if (extension && isAudioExtension(extension)) return 'Áudio';
      return isHeicExtension(extLower) ? 'Imagem HEIC' : 'Imagem';
    default:
      if (extLower === 'ldenc') return 'Cofre Criptografado';
      if (extLower === 'zip') return 'Arquivo ZIP';
      if (extLower === 'rar') return 'Arquivo RAR';
      if (extLower === '7z') return 'Arquivo 7-Zip';
      if (extLower === 'tar' || extLower === 'tgz' || extLower === 'gz') {
        return 'Arquivo TAR/GZIP';
      }
      if (SQLITE_EXTENSIONS.has(extLower)) return 'Banco SQLite';
      if (isFontExtension(extLower)) return `Fonte (${extLower.toUpperCase()})`;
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

const SAFE_COLOR_RE = /^(?:#[0-9a-f]{3,6}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0|1|0?\.\d+)\s*\)|transparent)$/i;
const SAFE_ALIGN_RE = /^(?:left|center|right|justify)$/i;
const SAFE_VALIGN_RE = /^(?:top|middle|bottom|baseline)$/i;
const SAFE_LENGTH_RE = /^-?\d+(?:\.\d+)?(?:px|pt|em|rem|cm|mm|%)$/i;
const SAFE_PCT_RE = /^(\d+(?:\.\d+)?)%$/;
const SAFE_LINE_HEIGHT_RE = /^(?:\d+(?:\.\d+)?(?:px|pt|em|rem|%)?|normal)$/i;
const SAFE_FONT_FAMILY_RE = /^[a-z0-9\s,"'\-]+$/i;

export function sanitizeDocxHtml(rawHtml: string): string {
  const clean = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'style', 'meta', 'link'],
    FORBID_ATTR: [
      'onerror',
      'onload',
      'onclick',
      'onmouseover',
      'onfocus',
      'onblur',
      'nowrap',
    ],
    ADD_ATTR: [
      'data-align',
      'data-width',
      'data-height',
      'data-indent',
      'data-page-break',
      'data-callout',
      'data-checklist',
      'target',
      'rel',
    ],
    ALLOWED_URI_REGEXP:
      /^(?:(?:https?|mailto):|data:image\/(?:png|jpeg|jpg|webp|gif);base64,|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i,
  });

  if (typeof DOMParser === 'undefined') return clean;
  const doc = new DOMParser().parseFromString(clean, 'text/html');

  // Normalize tables so fixed pixel widths from Word/clipboard never push past A4 page margins
  doc.body.querySelectorAll('table').forEach((table) => {
    table.removeAttribute('width');
    const tEl = table as HTMLElement;
    tEl.style.width = '100%';
    tEl.style.maxWidth = '100%';

    // Normalize <colgroup><col> widths if present so sum <= 100%
    const cols = Array.from(table.querySelectorAll(':scope > colgroup > col')) as HTMLElement[];
    if (cols.length > 0) {
      const pcts = cols.map((col) => {
        const wAttr = (col.getAttribute('width') || col.style.width || '').trim();
        col.removeAttribute('width');
        const m = wAttr.match(SAFE_PCT_RE);
        return m ? parseFloat(m[1]) : 0;
      });
      const total = pcts.reduce((acc, v) => acc + v, 0);
      if (total > 0 && pcts.every((v) => v > 0)) {
        cols.forEach((col, idx) => {
          const norm = Math.max(4, Math.round((pcts[idx] / total) * 1000) / 10);
          col.style.width = `${norm}%`;
        });
      } else {
        cols.forEach((col) => {
          col.removeAttribute('style');
        });
      }
    }
  });

  doc.body.querySelectorAll('tr, td, th').forEach((cell) => {
    cell.removeAttribute('nowrap');
    const rawWAttr = (cell.getAttribute('width') || '').trim();
    cell.removeAttribute('width');
    const cEl = cell as HTMLElement;
    if (rawWAttr && SAFE_PCT_RE.test(rawWAttr) && !cEl.style.width) {
      const pct = parseFloat(rawWAttr);
      if (pct > 0 && pct <= 100) {
        cEl.style.width = `${pct}%`;
      }
    }
  });

  const styledEls = doc.body.querySelectorAll('[style]');
  styledEls.forEach((el) => {
    const htmlEl = el as HTMLElement;
    const tag = htmlEl.tagName.toLowerCase();
    const kept: string[] = [];
    const color = htmlEl.style.color?.trim();
    if (color && SAFE_COLOR_RE.test(color)) kept.push(`color:${color}`);
    const bg = htmlEl.style.backgroundColor?.trim();
    if (bg && SAFE_COLOR_RE.test(bg)) kept.push(`background-color:${bg}`);
    const align = htmlEl.style.textAlign?.trim();
    if (align && SAFE_ALIGN_RE.test(align)) kept.push(`text-align:${align}`);
    const vAlign = htmlEl.style.verticalAlign?.trim();
    if (vAlign && SAFE_VALIGN_RE.test(vAlign)) kept.push(`vertical-align:${vAlign}`);
    const textIndent = htmlEl.style.textIndent?.trim();
    if (textIndent && SAFE_LENGTH_RE.test(textIndent)) {
      kept.push(`text-indent:${textIndent}`);
    }
    const marginLeft = htmlEl.style.marginLeft?.trim();
    if (marginLeft && SAFE_LENGTH_RE.test(marginLeft)) {
      kept.push(`margin-left:${marginLeft}`);
    }
    const paddingLeft = htmlEl.style.paddingLeft?.trim();
    if (paddingLeft && SAFE_LENGTH_RE.test(paddingLeft)) {
      kept.push(`padding-left:${paddingLeft}`);
    }
    const lineHeight = htmlEl.style.lineHeight?.trim();
    if (lineHeight && SAFE_LINE_HEIGHT_RE.test(lineHeight)) {
      kept.push(`line-height:${lineHeight}`);
    }
    const fontSize = htmlEl.style.fontSize?.trim();
    if (fontSize && SAFE_LENGTH_RE.test(fontSize)) {
      kept.push(`font-size:${fontSize}`);
    }
    const fontFamily = htmlEl.style.fontFamily?.trim();
    if (fontFamily && SAFE_FONT_FAMILY_RE.test(fontFamily)) {
      kept.push(`font-family:${fontFamily}`);
    }
    const textDeco = htmlEl.style.textDecoration?.trim();
    if (textDeco && /^(?:none|line-through|underline)$/i.test(textDeco)) {
      kept.push(`text-decoration:${textDeco}`);
    }
    const opacity = htmlEl.style.opacity?.trim();
    if (opacity && /^(?:0(?:\.\d+)?|1)$/.test(opacity)) {
      kept.push(`opacity:${opacity}`);
    }
    if (tag === 'table') {
      kept.push('width:100%', 'max-width:100%');
    } else if (tag === 'col' || tag === 'td' || tag === 'th') {
      const widthVal = htmlEl.style.width?.trim();
      const pctMatch = widthVal?.match(SAFE_PCT_RE);
      if (pctMatch) {
        const pct = parseFloat(pctMatch[1]);
        if (pct > 0 && pct <= 100) {
          kept.push(`width:${pct}%`);
        }
      }
    }
    if (tag === 'img') {
      kept.push('max-width:100%', 'height:auto');
    }
    if (kept.length > 0) {
      htmlEl.setAttribute('style', kept.join(';'));
    } else {
      htmlEl.removeAttribute('style');
    }
  });
  return doc.body.innerHTML;
}

export function guessMimeType(fileName: string): string {
  const ext = getExtension(fileName);
  const map: Record<string, string> = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    rtf: 'application/rtf',
    odt: 'application/vnd.oasis.opendocument.text',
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
    avif: 'image/avif',
    heic: 'image/heic',
    heif: 'image/heif',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    mkv: 'video/x-matroska',
    ogv: 'video/ogg',
    ogg: 'video/ogg',
    avi: 'video/x-msvideo',
    flv: 'video/x-flv',
    wmv: 'video/x-ms-wmv',
    mts: 'video/mp2t',
    m2ts: 'video/mp2t',
    mpg: 'video/mpeg',
    mpeg: 'video/mpeg',
    '3gp': 'video/3gpp',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    opus: 'audio/ogg; codecs=opus',
    oga: 'audio/ogg',
    weba: 'audio/webm',
    spx: 'audio/ogg',
    m4a: 'audio/mp4',
    flac: 'audio/flac',
    aac: 'audio/aac',
    epub: 'application/epub+zip',
    ttf: 'font/ttf',
    otf: 'font/otf',
    woff: 'font/woff',
    woff2: 'font/woff2',
    sqlite: 'application/vnd.sqlite3',
    sqlite3: 'application/vnd.sqlite3',
    db: 'application/vnd.sqlite3',
    zip: 'application/zip',
    rar: 'application/vnd.rar',
    '7z': 'application/x-7z-compressed',
    tar: 'application/x-tar',
    tgz: 'application/gzip',
    gz: 'application/gzip',
    ldenc: 'application/octet-stream',
  };
  return map[ext] || 'application/octet-stream';
}

/**
 * Comprehensive Mammoth style map covering standard English & Portuguese
 * Word/Google Docs paragraph and character styles so documents convert cleanly
 * without "Unrecognised paragraph style: 'Title'" warnings.
 */
export const DOCX_MAMMOTH_STYLE_MAP: string[] = [
  "p[style-name='Title'] => h1:fresh",
  'p.Title => h1:fresh',
  "p[style-name='Título'] => h1:fresh",
  "p[style-name='Titulo'] => h1:fresh",
  "p[style-name='Subtitle'] => h2:fresh",
  'p.Subtitle => h2:fresh',
  "p[style-name='Subtítulo'] => h2:fresh",
  "p[style-name='Subtitulo'] => h2:fresh",
  "p[style-name='Heading 1'] => h1:fresh",
  "p[style-name='Heading 2'] => h2:fresh",
  "p[style-name='Heading 3'] => h3:fresh",
  "p[style-name='Heading 4'] => h4:fresh",
  "p[style-name='Heading 5'] => h5:fresh",
  "p[style-name='Heading 6'] => h6:fresh",
  "p[style-name='Título 1'] => h1:fresh",
  "p[style-name='Título 2'] => h2:fresh",
  "p[style-name='Título 3'] => h3:fresh",
  "p[style-name='Título 4'] => h4:fresh",
  "p[style-name='Titulo 1'] => h1:fresh",
  "p[style-name='Titulo 2'] => h2:fresh",
  "p[style-name='Titulo 3'] => h3:fresh",
  "p[style-name='Titulo 4'] => h4:fresh",
  "p[style-name='Quote'] => blockquote:fresh",
  "p[style-name='Intense Quote'] => blockquote:fresh",
  "p[style-name='Block Text'] => blockquote:fresh",
  "p[style-name='Citação'] => blockquote:fresh",
  "p[style-name='Citacao'] => blockquote:fresh",
  "p[style-name='List Paragraph'] => p:fresh",
  "p[style-name='Parágrafo da Lista'] => p:fresh",
  "p[style-name='Body Text'] => p:fresh",
  "p[style-name='Body Text 2'] => p:fresh",
  "p[style-name='Body Text 3'] => p:fresh",
  "p[style-name='First Line Indent'] => p:fresh",
  "p[style-name='No Spacing'] => p:fresh",
  "p[style-name='Sem Espaçamento'] => p:fresh",
  "p[style-name='Caption'] => p:fresh",
  "p[style-name='Legenda'] => p:fresh",
  "p[style-name='Header'] => p:fresh",
  "p[style-name='Footer'] => p:fresh",
  "p[style-name='Cabeçalho'] => p:fresh",
  "p[style-name='Rodapé'] => p:fresh",
  "p[style-name='TOC Heading'] => h2:fresh",
  "p[style-name='TOC 1'] => p:fresh",
  "p[style-name='TOC 2'] => p:fresh",
  "p[style-name='TOC 3'] => p:fresh",
  "r[style-name='Strong'] => strong",
  "r[style-name='Emphasis'] => em",
  "r[style-name='Subtle Emphasis'] => em",
  "r[style-name='Intense Emphasis'] => strong",
  "r[style-name='Book Title'] => em",
];

/**
 * Filters out benign unrecognised style warnings (which Mammoth already falls
 * back to normal paragraphs/runs for) so they don't clutter the editor UI.
 */
export function filterDocxMammothWarnings(
  messages: ReadonlyArray<{ type: string; message: string }>
): string[] {
  return messages
    .filter(
      (m) =>
        m.type === 'warning' &&
        !/^Unrecognised (?:paragraph|character) style:/i.test(m.message)
    )
    .slice(0, 3)
    .map((m) => m.message);
}

