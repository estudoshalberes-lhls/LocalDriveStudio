/**
 * Automatic icon per extension, in the clean style of the approved sample:
 * one accent colour per kind, a simple glyph, and the extension written
 * small on the icon when it fits. Unknown extensions get the generic icon.
 */
export type FileIconKind =
  | 'pdf'
  | 'video'
  | 'image'
  | 'audio'
  | 'archive'
  | 'spreadsheet'
  | 'presentation'
  | 'document'
  | 'text'
  | 'code'
  | 'installer'
  | 'program'
  | 'book'
  | 'font'
  | 'database'
  | 'generic';

export interface FileIconSpec {
  kind: FileIconKind;
  /** Accent colour of the kind (the sample's one colour per type). */
  accent: string;
  /** Small label written on the icon, e.g. PDF, MKV, XLSX. */
  label: string;
}

const KIND_ACCENT: Record<FileIconKind, string> = {
  pdf: '#d0392b',
  video: '#d4570f',
  image: '#0e9594',
  audio: '#8a4fc7',
  archive: '#5b7a99',
  spreadsheet: '#1f8a4f',
  presentation: '#c75109',
  document: '#2a5bd7',
  text: '#5a55c9',
  code: '#0e7c86',
  installer: '#64748b',
  program: '#475569',
  book: '#8a4fc7',
  font: '#7a5c2e',
  database: '#0e7c86',
  generic: '#94a3b8',
};

const EXT_KIND: Record<string, FileIconKind> = {};
const add = (kind: FileIconKind, exts: string) => {
  for (const ext of exts.split(' ')) EXT_KIND[ext] = kind;
};
add('pdf', 'pdf');
add('video', 'mp4 mkv avi webm mov m4v wmv flv ts mts m2ts mpg mpeg 3gp 3g2 ogv vob rm rmvb asf f4v divx m1v m2v ogm y4m wtv');
add('image', 'jpg jpeg jfif png webp heic heif gif bmp svg avif tif tiff ico raw cr2 nef arw dng psd ai');
add('audio', 'mp3 wav m4a flac aac opus oga ogg weba spx wma aiff mid midi');
add('archive', 'zip rar 7z tar gz bz2 xz zst iso img dmg cab arj lz4');
add('spreadsheet', 'xlsx xls xlsm xlsb ods csv tsv numbers');
add('presentation', 'pptx ppt ppsx odp key');
add('document', 'docx doc odt rtf pages wpd');
add('text', 'txt md markdown log ini cfg conf env');
add('code', 'js jsx ts tsx mjs cjs py java c h cpp hpp cs go rs php rb swift kt kts html htm css scss json jsonc xml yml yaml toml sh bash bat ps1 sql vue svelte');
add('installer', 'msi pkg deb rpm appimage');
add('program', 'exe com scr dll sys app apk ipa jar');
add('book', 'epub mobi azw azw3 fb2 cbz cbr');
add('font', 'ttf otf woff woff2 eot fon');
add('database', 'db sqlite sqlite3 mdb accdb');

export function normalizeExtension(extension: string): string {
  return extension.toLowerCase().replace(/^\./, '').trim();
}

export function fileIconSpec(extension: string): FileIconSpec {
  const ext = normalizeExtension(extension);
  const kind = EXT_KIND[ext] ?? 'generic';
  return {
    kind,
    accent: KIND_ACCENT[kind],
    label: ext ? ext.toUpperCase().slice(0, 5) : '',
  };
}

/** Special folders that get their own icon in the same style. */
export type SpecialFolderKind =
  | 'downloads'
  | 'videos'
  | 'images'
  | 'documents'
  | 'music'
  | 'quick-access'
  | 'shelf'
  | 'desktop';

const SPECIAL_FOLDER: Record<string, SpecialFolderKind> = {
  downloads: 'downloads',
  download: 'downloads',
  videos: 'videos',
  video: 'videos',
  imagens: 'images',
  pictures: 'images',
  fotos: 'images',
  images: 'images',
  documentos: 'documents',
  documents: 'documents',
  musicas: 'music',
  music: 'music',
  'acesso rapido': 'quick-access',
  prateleira: 'shelf',
  desktop: 'desktop',
  'area de trabalho': 'desktop',
};

export function specialFolderKind(name: string): SpecialFolderKind | null {
  const norm = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  return SPECIAL_FOLDER[norm] ?? null;
}
