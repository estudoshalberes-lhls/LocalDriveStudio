import type {
  CustomOrganizeRule,
  DateFolderTemplate,
  ExtensionFolderFormat,
  FileAnnotationMeta,
  FileTag,
  GroupByMode,
  LocalEntry,
  OrganizeConflictMode,
  OrganizeOperationMode,
  OrganizeRuleMode,
  OrganizeScope,
} from '../types/files';
import { buildVideoItem, formatSeasonLabel } from '../utils/videoLibrary';
import {
  guessTagsFromPath,
  UNKNOWN_ALBUM,
  UNKNOWN_ARTIST,
} from '../utils/musicLibrary';
import { compareNames } from '../utils/compareNames';

export interface OrganizeFolderPlanGroup {
  /** Logical key before any inline user folder rename */
  groupKey: string;
  /** Target subfolder path relative to the active folder ('.' means directly in activeFolderPath) */
  folderName: string;
  files: LocalEntry[];
  /** At least one file in this group landed here via a name rule (palavra no nome). */
  viaNameRule?: boolean;
}

export interface OrganizeExecutionOptions {
  mode: OrganizeRuleMode;
  /** Optional ordered chain of criteria combined into nested folders (e.g. ['type', 'date']). */
  modes?: OrganizeRuleMode[];
  operation: OrganizeOperationMode;
  conflictMode: OrganizeConflictMode;
  baseSubfolder?: string;
  removeEmptyFolders?: boolean;
  /** With removeEmptyFolders: also remove folders that were already empty below the current one. */
  sweepEmptySubfolders?: boolean;
  keepCompanionsTogether?: boolean;
  /** Folder the plan is relative to; the one on screen when omitted. */
  basePath?: string;
}

export interface OrganizeMusicTagHint {
  artist?: string;
  album?: string;
  genre?: string;
  year?: string;
}

export interface BuildOrganizePlanOptions {
  entries: LocalEntry[];
  mode: OrganizeRuleMode;
  /** Optional ordered chain of criteria combined into nested folders (e.g. ['type', 'date']). */
  modes?: OrganizeRuleMode[];
  minAgeDays?: number;
  customRules?: CustomOrganizeRule[];
  /**
   * Name rules (tipo/extensão + palavra no nome → pasta), in priority
   * order (first match wins). Checked before the criterion/preset
   * classification, so they combine with any mode (e.g. tipo+data):
   * PDF + "livreto" → PDFs/Livretos. Files matching none follow the
   * criterion normally. A rule without a word (namePattern) never fires.
   */
  nameRules?: CustomOrganizeRule[];
  extensionFormat?: ExtensionFolderFormat;
  dateTemplate?: DateFolderTemplate;
  baseSubfolder?: string;
  customFolderNames?: Record<string, string>;
  ignoreAlreadyInTargetFolder?: boolean;
  activeFolderPath?: string;
  searchFilter?: string;
  /** Keep companion files (.srt/.ass/.vtt with videos, .lrc with audio, .xmp with RAW) together */
  keepCompanionsTogether?: boolean;
  /** Optional map of entry.path -> EXIF photo timestamp in ms */
  exifDatesMap?: Record<string, number>;
  /** Optional map of entry.path -> audio ID3 tags */
  musicTagsMap?: Record<string, OrganizeMusicTagHint>;
  /** Skip files inside program folders (a top folder containing an .exe) so apps are never dismantled. */
  protectProgramFolders?: boolean;
}

export interface OrganizePreset {
  id: string;
  label: string;
  description: string;
  mode: OrganizeRuleMode;
  modes?: OrganizeRuleMode[];
  scope?: OrganizeScope;
  minAgeDays?: number;
  baseSubfolder?: string;
  dateTemplate?: DateFolderTemplate;
  keepCompanionsTogether?: boolean;
  removeEmptyFolders?: boolean;
  conflictMode?: OrganizeConflictMode;
  protectProgramFolders?: boolean;
  customRules?: CustomOrganizeRule[];
}

export const PATH_TOKENS_HELP: Array<{ token: string; label: string }> = [
  { token: '{ano}', label: 'Ano (2026)' },
  { token: '{mes}', label: 'Mês (01-12)' },
  { token: '{mes_nome}', label: 'Mês nome' },
  { token: '{dia}', label: 'Dia (01-31)' },
  { token: '{data}', label: 'Data ano-mês-dia (2026-12-30)' },
  { token: '{tipo}', label: 'Tipo (PDFs, Imagens...)' },
  { token: '{ext}', label: 'Extensão (PDF)' },
  { token: '{palavra}', label: 'Palavra da regra (Livreto)' },
  { token: '{primeira_letra}', label: 'Inicial (A-Z)' },
  { token: '{origem}', label: 'Pasta atual' },
];

const PT_MONTH_NAMES = [
  '01 - Janeiro',
  '02 - Fevereiro',
  '03 - Março',
  '04 - Abril',
  '05 - Maio',
  '06 - Junho',
  '07 - Julho',
  '08 - Agosto',
  '09 - Setembro',
  '10 - Outubro',
  '11 - Novembro',
  '12 - Dezembro',
];

export const DEFAULT_CUSTOM_RULES: CustomOrganizeRule[] = [
  {
    id: 'rule-finance',
    name: 'Boletos e Faturas',
    extensions: ['pdf'],
    namePattern: 'boleto|fatura|nota fiscal|nf|comprovante|recibo|extrato',
    targetFolder: 'Financeiro/{ano}/{mes}',
  },
  {
    id: 'rule-screenshots',
    name: 'Capturas de Tela',
    extensions: ['png', 'jpg', 'jpeg', 'webp'],
    namePattern: 'screenshot|captura|print|snip|tela',
    targetFolder: 'Capturas/{ano}',
  },
  {
    id: 'rule-pdf',
    name: 'PDFs gerais',
    extensions: ['pdf'],
    targetFolder: 'PDFs',
  },
  {
    id: 'rule-img',
    name: 'Imagens',
    extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'heic', 'avif'],
    targetFolder: 'Imagens',
  },
  {
    id: 'rule-video',
    name: 'Vídeos',
    extensions: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'flv', 'wmv'],
    targetFolder: 'Vídeos',
  },
  {
    id: 'rule-audio',
    name: 'Áudios e Músicas',
    extensions: ['mp3', 'wav', 'flac', 'm4a', 'opus', 'ogg', 'aac'],
    targetFolder: 'Áudios e Músicas',
  },
  {
    id: 'rule-office',
    name: 'Escritório',
    extensions: ['docx', 'doc', 'xlsx', 'xls', 'csv', 'pptx', 'ppt'],
    targetFolder: 'Escritório',
  },
];

export const STUDY_CUSTOM_RULES: CustomOrganizeRule[] = [
  {
    id: 'study-exams',
    name: 'Provas e Exercícios',
    extensions: ['pdf', 'docx', 'doc', 'txt'],
    namePattern: 'prova|exame|simulado|lista|exercicio|gabarito|questoes',
    targetFolder: 'Provas e Listas',
  },
  {
    id: 'study-slides',
    name: 'Slides e Aulas',
    extensions: ['pptx', 'ppt', 'odp', 'key', 'pdf'],
    namePattern: 'aula|slide|modulo|capitulo|apostila',
    targetFolder: 'Aulas e Slides',
  },
  {
    id: 'study-notes',
    name: 'Resumos e Anotações',
    extensions: ['md', 'txt', 'docx', 'doc', 'rtf'],
    targetFolder: 'Resumos e Textos',
  },
  {
    id: 'study-pdfs',
    name: 'Livros e Artigos PDF',
    extensions: ['pdf', 'epub'],
    targetFolder: 'Livros e PDFs',
  },
  {
    id: 'study-sheets',
    name: 'Planilhas e Dados',
    extensions: ['xlsx', 'xls', 'csv', 'ods'],
    targetFolder: 'Planilhas e Dados',
  },
  {
    id: 'study-media',
    name: 'Videoaulas e Gravações',
    extensions: ['mp4', 'mkv', 'webm', 'mov', 'mp3', 'm4a', 'wav'],
    targetFolder: 'Videoaulas e Áudios',
  },
];

export const ORGANIZE_PRESETS: OrganizePreset[] = [
  {
    id: 'preset-type-iso-day',
    label: 'Por tipo e data (ano-mês-dia)',
    description:
      'O sistema da pasta Downloads: Tipo\\2026-12-30, data numa pasta só (criação/download no fuso local). Nunca sobrescreve: colisão ganha (2). Pastas de programa não são desmontadas.',
    mode: 'type',
    modes: ['type', 'date'],
    scope: 'recursive',
    minAgeDays: 0,
    dateTemplate: 'iso-day',
    keepCompanionsTogether: true,
    conflictMode: 'keep-both-numbered',
    protectProgramFolders: true,
  },
  {
    id: 'preset-type-date',
    label: 'Tipo + Data',
    description:
      'Cria pastas por tipo de arquivo (PDFs, Imagens, Compactados...) e organiza por Ano/Mês dentro de cada tipo.',
    mode: 'type',
    modes: ['type', 'date'],
    scope: 'current',
    minAgeDays: 0,
    dateTemplate: 'year-month',
    keepCompanionsTogether: true,
    conflictMode: 'skip-identical',
  },
  {
    id: 'preset-date-type',
    label: 'Data + Tipo',
    description:
      'Agrupa primeiro por Ano/Mês e separa os arquivos por tipo dentro de cada mês.',
    mode: 'date',
    modes: ['date', 'type'],
    scope: 'current',
    minAgeDays: 0,
    dateTemplate: 'year-month-name',
    keepCompanionsTogether: true,
    conflictMode: 'skip-identical',
  },
  {
    id: 'preset-downloads',
    label: 'Limpar Downloads',
    description: 'Separa tudo por tipo, ignora duplicados idênticos e limpa pastas vazias.',
    mode: 'type',
    scope: 'current',
    minAgeDays: 0,
    keepCompanionsTogether: true,
    removeEmptyFolders: true,
    conflictMode: 'skip-identical',
  },
  {
    id: 'preset-study',
    label: 'Estudos / Faculdade',
    description: 'Agrupa provas, slides, resumos, livros PDF e videoaulas por palavra-chave.',
    mode: 'custom',
    scope: 'current',
    minAgeDays: 0,
    customRules: STUDY_CUSTOM_RULES,
    keepCompanionsTogether: true,
  },
  {
    id: 'preset-videos',
    label: 'Vídeos (Séries/Animes)',
    description: 'Detecta Animes, Séries por Temporada e Filmes levando legendas junto.',
    mode: 'media-video',
    scope: 'recursive',
    minAgeDays: 0,
    keepCompanionsTogether: true,
    removeEmptyFolders: true,
  },
  {
    id: 'preset-music',
    label: 'Músicas (Artista/Álbum)',
    description: 'Organiza músicas em Artista/Álbum levando letras .lrc junto.',
    mode: 'media-music',
    scope: 'recursive',
    minAgeDays: 0,
    keepCompanionsTogether: true,
    removeEmptyFolders: true,
  },
  {
    id: 'preset-photos-exif',
    label: 'Fotos (Data EXIF)',
    description: 'Usa a data real da câmera (EXIF) para organizar fotos por Ano/Mês.',
    mode: 'photo-exif',
    scope: 'recursive',
    dateTemplate: 'year-month-name',
    baseSubfolder: 'Fotos',
    keepCompanionsTogether: true,
  },
  {
    id: 'preset-archive-old',
    label: 'Arquivar antigos (>30d)',
    description: 'Move arquivos com mais de 30 dias para Arquivo/Ano/Mês.',
    mode: 'date',
    scope: 'current',
    minAgeDays: 30,
    baseSubfolder: 'Arquivo',
    dateTemplate: 'year-month',
  },
  {
    id: 'preset-flatten',
    label: 'Achatar subpastas',
    description: 'Traz arquivos de subpastas para a pasta atual e remove pastas vazias.',
    mode: 'flatten',
    scope: 'recursive',
    minAgeDays: 0,
    removeEmptyFolders: true,
  },
];

const IMAGE_EXTS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'svg',
  'bmp',
  'ico',
  'heic',
  'heif',
  'avif',
  'tif',
  'tiff',
  'raw',
  'cr2',
  'nef',
  'arw',
  'dng',
  'psd',
]);

const RAW_PHOTO_EXTS = new Set(['raw', 'cr2', 'nef', 'arw', 'dng', 'orf', 'rw2']);

const VIDEO_EXTS = new Set([
  'mp4',
  'mkv',
  'webm',
  'mov',
  'avi',
  'm4v',
  'flv',
  'wmv',
  'ts',
  'mts',
  '3gp',
  'ogv',
]);

const SUBTITLE_EXTS = new Set(['srt', 'vtt', 'ass', 'ssa', 'sub', 'idx']);

const AUDIO_EXTS = new Set([
  'mp3',
  'wav',
  'flac',
  'm4a',
  'ogg',
  'opus',
  'aac',
  'wma',
  'alac',
  'aiff',
  'mid',
  'midi',
]);

const ARCHIVE_EXTS = new Set([
  'zip',
  'rar',
  '7z',
  'tar',
  'gz',
  'bz2',
  'xz',
  'tgz',
  'iso',
]);

const WORD_EXTS = new Set(['docx', 'doc', 'rtf', 'odt', 'pages']);
const SHEET_EXTS = new Set(['xlsx', 'xls', 'csv', 'ods', 'tsv', 'numbers']);
const SLIDE_EXTS = new Set(['pptx', 'ppt', 'odp', 'key']);
const NOTE_TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'log', 'ini', 'cfg']);
const CODE_DATA_EXTS = new Set([
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'py',
  'html',
  'htm',
  'css',
  'scss',
  'json',
  'yaml',
  'yml',
  'xml',
  'sql',
  'sh',
  'bash',
  'ps1',
  'bat',
  'c',
  'cpp',
  'h',
  'hpp',
  'java',
  'go',
  'rs',
  'php',
  'rb',
  'toml',
  'env',
]);
const EBOOK_FONT_EXTS = new Set([
  'epub',
  'mobi',
  'azw3',
  'ttf',
  'otf',
  'woff',
  'woff2',
]);
const INSTALLER_EXTS = new Set([
  'exe',
  'msi',
  'dmg',
  'pkg',
  'deb',
  'rpm',
  'apk',
  'appimage',
  'msix',
]);

/**
 * Type choices for a name rule ("livreto (PDF)"): each maps to the
 * extensions stored on the rule. `any`/`other` carry no fixed list —
 * `other` takes a typed extension in the editor.
 */
export const NAME_RULE_TYPE_OPTIONS: Array<{
  id: string;
  label: string;
  extensions: string[];
}> = [
  { id: 'any', label: 'Qualquer tipo', extensions: [] },
  { id: 'pdf', label: 'PDF', extensions: ['pdf'] },
  { id: 'image', label: 'Imagens', extensions: [...IMAGE_EXTS] },
  { id: 'video', label: 'Vídeos', extensions: [...VIDEO_EXTS] },
  { id: 'audio', label: 'Áudios e músicas', extensions: [...AUDIO_EXTS] },
  { id: 'word', label: 'Documentos Word', extensions: [...WORD_EXTS] },
  { id: 'sheet', label: 'Planilhas', extensions: [...SHEET_EXTS] },
  { id: 'slide', label: 'Apresentações', extensions: [...SLIDE_EXTS] },
  { id: 'archive', label: 'Compactados', extensions: [...ARCHIVE_EXTS] },
  { id: 'text', label: 'Texto e notas', extensions: [...NOTE_TEXT_EXTS] },
  { id: 'ebook', label: 'E-books e fontes', extensions: [...EBOOK_FONT_EXTS] },
  { id: 'other', label: 'Outra extensão…', extensions: [] },
];

export const MODE_LABELS: Record<OrganizeRuleMode, string> = {
  type: 'Tipo de Arquivo',
  category: 'Categoria Geral',
  extension: 'Por Extensão',
  date: 'Data',
  size: 'Por Tamanho',
  'media-video': 'Vídeos (Séries / Animes / Filmes)',
  'media-music': 'Músicas (Artista / Álbum)',
  'photo-exif': 'Fotos (Data EXIF)',
  flatten: 'Achatar Subpastas',
  custom: 'Regras Inteligentes',
};

export const MAX_COMBINED_ORGANIZE_MODES = 4;

export function isCombinableOrganizeMode(mode: OrganizeRuleMode): boolean {
  return mode !== 'flatten';
}

/**
 * Normalizes an ordered list of organize criteria.
 * `'flatten'` is always standalone; other modes can be chained (up to 4 levels)
 * to create nested folders such as `PDFs/2026/2026-12` or `2026/2026-12/Imagens/JPG`.
 */
export function getEffectiveOrganizeModes(
  mode: OrganizeRuleMode,
  modes?: OrganizeRuleMode[]
): OrganizeRuleMode[] {
  if (!modes || modes.length === 0) {
    return [mode];
  }
  const unique: OrganizeRuleMode[] = [];
  for (const m of modes) {
    if (!unique.includes(m)) unique.push(m);
  }
  if (unique.length === 0) return [mode];
  if (unique.length === 1) return unique;
  const combinable = unique.filter(isCombinableOrganizeMode);
  if (combinable.length === 0) return ['flatten'];
  return combinable.slice(0, MAX_COMBINED_ORGANIZE_MODES);
}

export function formatOrganizeModesLabel(
  mode: OrganizeRuleMode,
  modes?: OrganizeRuleMode[]
): string {
  const effective = getEffectiveOrganizeModes(mode, modes);
  return effective.map((m) => MODE_LABELS[m] ?? m).join(' → ');
}

/** Builds a human-readable example folder path for the currently combined criteria. */
export function buildOrganizeExamplePath(
  modes: OrganizeRuleMode[],
  opts?: {
    extensionFormat?: ExtensionFolderFormat;
    dateTemplate?: DateFolderTemplate;
    baseSubfolder?: string;
  }
): string {
  const effective = getEffectiveOrganizeModes(modes[0] ?? 'type', modes);
  if (effective.length === 1 && effective[0] === 'flatten') {
    return sanitizeFolderSubpath(opts?.baseSubfolder ?? '') || '(pasta atual)';
  }
  const sampleDate = new Date(2026, 11, 15).getTime();
  const sampleEntry: LocalEntry = {
    path: 'relatorio.pdf',
    parentPath: '',
    name: 'relatorio.pdf',
    kind: 'file',
    extension: 'pdf',
    category: 'pdf',
    editorKind: 'unsupported',
    size: 4 * 1024 * 1024,
    lastModified: sampleDate,
    mimeType: 'application/pdf',
  };
  const dateTemplate = opts?.dateTemplate ?? 'year-month';
  const extensionFormat = opts?.extensionFormat ?? 'upper';
  const parts: string[] = [];
  const cleanBase = sanitizeFolderSubpath(opts?.baseSubfolder ?? '');
  if (cleanBase) parts.push(cleanBase);
  for (const m of effective) {
    if (m === 'type') parts.push('PDFs');
    else if (m === 'category') parts.push('PDFs');
    else if (m === 'extension')
      parts.push(getExtensionFolderName(sampleEntry, extensionFormat));
    else if (m === 'date')
      parts.push(getDateFolderName(sampleEntry, dateTemplate));
    else if (m === 'size') parts.push(getSizeFolderName(sampleEntry));
    else if (m === 'photo-exif')
      parts.push(getDateFolderName(sampleEntry, dateTemplate));
    else if (m === 'media-video') parts.push('Séries/Exemplo/Temporada 1');
    else if (m === 'media-music') parts.push('Artista/Álbum');
    else if (m === 'custom') parts.push('Regra');
  }
  return parts.join(' / ');
}

export const SCOPE_LABELS: Record<OrganizeScope, string> = {
  current: 'Pasta atual (arquivos soltos)',
  selected: 'Arquivos selecionados',
  recursive: 'Pasta atual + subpastas',
};

export function sanitizeFolderSubpath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.replace(/[<>:"|?*]/g, '').trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .join('/');
}

function foldForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Parses EXIF date strings like "2024:08:15 14:32:10" into epoch ms. */
export function parseExifDateMs(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const m = /^(\d{4})[:/-](\d{2})[:/-](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(
    raw.trim()
  );
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = m[4] ? Number(m[4]) : 12;
  const min = m[5] ? Number(m[5]) : 0;
  const sec = m[6] ? Number(m[6]) : 0;
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(year, month - 1, day, hour, min, sec);
  const ts = d.getTime();
  return Number.isFinite(ts) ? ts : null;
}

/**
 * Granular, human-friendly file type folder classification.
 * Separates Imagens, Vídeos, Áudios e Músicas, PDFs, Word, Planilhas, etc.
 */
export function getSmartTypeFolderName(entry: LocalEntry): string {
  const ext = entry.extension.trim().toLowerCase().replace(/^\./, '');
  if (ext === 'ts') {
    return entry.mimeType?.startsWith('video/') ? 'Vídeos' : 'Código e Dados';
  }
  if (ext === 'pdf' || entry.category === 'pdf') return 'PDFs';
  if (IMAGE_EXTS.has(ext)) return 'Imagens';
  if (VIDEO_EXTS.has(ext)) return 'Vídeos';
  if (AUDIO_EXTS.has(ext)) return 'Áudios e Músicas';
  if (WORD_EXTS.has(ext) || entry.category === 'document') {
    return 'Documentos Word';
  }
  if (SHEET_EXTS.has(ext) || entry.category === 'spreadsheet') {
    return 'Planilhas';
  }
  if (SLIDE_EXTS.has(ext)) return 'Apresentações';
  if (ARCHIVE_EXTS.has(ext)) return 'Compactados';
  if (NOTE_TEXT_EXTS.has(ext)) return 'Texto e Notas';
  if (CODE_DATA_EXTS.has(ext) || entry.category === 'text') {
    return 'Código e Dados';
  }
  if (EBOOK_FONT_EXTS.has(ext)) return 'E-books e Fontes';
  if (INSTALLER_EXTS.has(ext)) return 'Instaladores';
  if (entry.mimeType?.startsWith('image/')) return 'Imagens';
  if (entry.mimeType?.startsWith('video/')) return 'Vídeos';
  if (entry.mimeType?.startsWith('audio/')) return 'Áudios e Músicas';
  return 'Outros';
}

/**
 * Type folder for organizing: the smart type, except the thematic
 * EDITAIS folder, kept as its own type with its subfolders together
 * (EDITAIS/SIMULADO does not scatter into PDFs).
 */
export function getOrganizeTypeFolderName(entry: LocalEntry): string {
  const parentSegs = sanitizeFolderSubpath(entry.parentPath).split('/').filter(Boolean);
  const editaisIdx = parentSegs.findIndex((seg) => seg.toUpperCase() === 'EDITAIS');
  if (editaisIdx >= 0) {
    const rest = parentSegs.slice(editaisIdx + 1).join('/');
    return rest ? `EDITAIS/${rest}` : 'EDITAIS';
  }
  return getSmartTypeFolderName(entry);
}

export function getCategoryFolderName(entry: LocalEntry): string {
  const ext = entry.extension.trim().toLowerCase().replace(/^\./, '');
  if (ARCHIVE_EXTS.has(ext)) return 'Compactados';
  switch (entry.category) {
    case 'document':
      return 'Documentos';
    case 'spreadsheet':
      return 'Planilhas';
    case 'pdf':
      return 'PDFs';
    case 'media':
      return 'Imagens e Mídia';
    case 'text':
      return 'Texto e Código';
    default:
      return 'Outros';
  }
}

export function getExtensionFolderName(
  entry: LocalEntry,
  format: ExtensionFolderFormat = 'upper'
): string {
  const raw = entry.extension.trim().replace(/^\./, '');
  if (!raw) return 'Sem Extensão';
  if (format === 'dot') return `.${raw.toLowerCase()}`;
  if (format === 'descriptive') return `Arquivos ${raw.toUpperCase()}`;
  return raw.toUpperCase();
}

/** Folder for files whose date could not be read: never "today". */
export const NO_DATE_FOLDER = 'Sem data';

/**
 * Download/creation date for the Tipo\\ano-mês-dia system, local timezone.
 * Creation wins, except when modification is much older than creation —
 * the bulk-copy case (everything copied on one day, originals older):
 * then modification is the real date. Without a creation time (web),
 * modification is all there is.
 */
export function getDownloadDateMs(entry: LocalEntry): number {
  const created = entry.createdAt ?? 0;
  const modified = entry.lastModified;
  if (created > 0 && modified > 0 && created - modified > 24 * 60 * 60 * 1000) {
    return modified;
  }
  return created > 0 ? created : modified;
}

export function getDateFolderName(
  entry: LocalEntry,
  template: DateFolderTemplate = 'year-month',
  overrideTimestampMs?: number
): string {
  const ts =
    overrideTimestampMs && overrideTimestampMs > 0
      ? overrideTimestampMs
      : template === 'iso-day'
        ? getDownloadDateMs(entry)
        : entry.lastModified;
  if (!(ts > 0)) return NO_DATE_FOLDER;
  const d = new Date(ts);
  const year = String(d.getFullYear());
  const monthNum = d.getMonth();
  const month = String(monthNum + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  if (template === 'year') return year;
  // One folder per month / per day, without nesting.
  if (template === 'month') return `${year}-${month}`;
  if (template === 'day') return `${day}-${month}-${year}`;
  if (template === 'iso-day') return `${year}-${month}-${day}`;
  if (template === 'year-month-name') {
    return `${year}/${PT_MONTH_NAMES[monthNum] ?? month}`;
  }
  if (template === 'year-month-day') {
    return `${year}/${year}-${month}/${year}-${month}-${day}`;
  }
  return `${year}/${year}-${month}`;
}

export function getSizeFolderName(entry: LocalEntry): string {
  const MB = 1024 * 1024;
  if (entry.size < MB) return 'Pequenos (até 1 MB)';
  if (entry.size < 50 * MB) return 'Médios (1 a 50 MB)';
  return 'Grandes (50 MB+)';
}

/**
 * Resolves dynamic path tokens like {ano}, {mes}, {mes_nome}, {dia},
 * {data}, {tipo}, {ext}, {palavra}, {primeira_letra}, {origem}.
 * {data} is the download/creation day as ano-mês-dia (2026-12-30, the
 * iso-day preset's date, via getDownloadDateMs); {palavra} is the rule's
 * word, capitalized, supplied by the caller (empty outside a rule).
 */
export function resolvePathTokens(
  template: string,
  entry: LocalEntry,
  overrideTimestampMs?: number,
  extraTokens?: { palavra?: string }
): string {
  if (!template.includes('{')) return sanitizeFolderSubpath(template);
  const ts =
    overrideTimestampMs && overrideTimestampMs > 0 ? overrideTimestampMs : entry.lastModified;
  const d = new Date(ts > 0 ? ts : NaN);
  const known = ts > 0;
  const year = known ? String(d.getFullYear()) : NO_DATE_FOLDER;
  const monthIdx = d.getMonth();
  const month = known ? String(monthIdx + 1).padStart(2, '0') : NO_DATE_FOLDER;
  const monthName = known ? (PT_MONTH_NAMES[monthIdx] ?? month) : NO_DATE_FOLDER;
  const day = known ? String(d.getDate()).padStart(2, '0') : NO_DATE_FOLDER;
  const ext = (entry.extension.trim().replace(/^\./, '') || 'SEM_EXT').toUpperCase();
  const type = getSmartTypeFolderName(entry);
  const firstCharMatch = /[a-zA-Z0-9]/.exec(foldForMatch(entry.name));
  const firstLetter = firstCharMatch ? firstCharMatch[0].toUpperCase() : '#';
  const parentSegs = sanitizeFolderSubpath(entry.parentPath).split('/').filter(Boolean);
  const origin = parentSegs[parentSegs.length - 1] || 'Raiz';
  const downloadMs = getDownloadDateMs(entry);
  const isoDay =
    downloadMs > 0
      ? getDateFolderName(entry, 'iso-day')
      : NO_DATE_FOLDER;
  const palavra = (extraTokens?.palavra ?? '').trim();

  const replaced = template
    .replace(/\{ano\}/gi, year)
    .replace(/\{mes_nome\}/gi, monthName)
    .replace(/\{mes\}/gi, month)
    .replace(/\{dia\}/gi, day)
    .replace(/\{data\}/gi, isoDay)
    .replace(/\{tipo\}/gi, type)
    .replace(/\{ext\}/gi, ext)
    .replace(/\{palavra\}/gi, palavra)
    .replace(/\{primeira_letra\}/gi, firstLetter)
    .replace(/\{origem\}/gi, origin);

  // '{ano}/{mes}' with no date is one folder, not 'Sem data/Sem data'.
  return sanitizeFolderSubpath(replaced.replace(/Sem data(?:[-_/ ]+Sem data)+/g, NO_DATE_FOLDER));
}

export function matchesCustomRule(
  entry: LocalEntry,
  rule: CustomOrganizeRule
): boolean {
  const ext = entry.extension.trim().toLowerCase().replace(/^\./, '');

  // 1. Extension filter (if specified)
  if (rule.extensions && rule.extensions.length > 0) {
    const hasExt = rule.extensions.some(
      (rExt) => rExt.trim().toLowerCase().replace(/^\./, '') === ext
    );
    if (!hasExt) return false;
  }

  // 2. Size filter (if specified)
  const MB = 1024 * 1024;
  if (typeof rule.minSizeMb === 'number' && rule.minSizeMb > 0) {
    if (entry.size < rule.minSizeMb * MB) return false;
  }
  if (typeof rule.maxSizeMb === 'number' && rule.maxSizeMb > 0) {
    if (entry.size > rule.maxSizeMb * MB) return false;
  }

  // 3. Name / Keyword / Regex filter (if specified)
  const rawPattern = rule.namePattern?.trim();
  if (rawPattern) {
    if (rule.isRegex) {
      try {
        const re = new RegExp(rawPattern, 'i');
        if (!re.test(entry.name)) return false;
      } catch {
        return false;
      }
    } else {
      const foldedName = foldForMatch(entry.name);
      const terms = rawPattern
        .split(/[|,;]+/)
        .map((t) => foldForMatch(t.trim()))
        .filter(Boolean);
      if (terms.length > 0 && !terms.some((term) => foldedName.includes(term))) {
        return false;
      }
    }
  }

  // Require at least one condition so an empty rule doesn't swallow everything accidentally
  const hasAnyCondition =
    (rule.extensions && rule.extensions.length > 0) ||
    Boolean(rawPattern) ||
    (typeof rule.minSizeMb === 'number' && rule.minSizeMb > 0) ||
    (typeof rule.maxSizeMb === 'number' && rule.maxSizeMb > 0);
  return hasAnyCondition;
}

/**
 * The word a rule is about, capitalized for the {palavra} token and for
 * labels: the first keyword term as typed ("livreto" → "Livreto"). For a
 * regex rule the word is unknowable, so the rule's name stands in.
 */
export function nameRuleWord(rule: CustomOrganizeRule): string {
  const raw = rule.isRegex
    ? (rule.name ?? '').trim()
    : (rule.namePattern ?? '').split(/[|,;]+/)[0]?.trim() ?? '';
  if (!raw) return '';
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Resolves a rule's target folder, with {palavra}/{data} filled in. */
export function resolveRuleTargetFolder(
  rule: CustomOrganizeRule,
  entry: LocalEntry
): string {
  return resolvePathTokens(rule.targetFolder, entry, undefined, {
    palavra: nameRuleWord(rule),
  });
}

export function getCustomRuleFolderName(
  entry: LocalEntry,
  rules: CustomOrganizeRule[]
): string | null {
  for (const rule of rules) {
    if (!rule.targetFolder?.trim()) continue;
    if (matchesCustomRule(entry, rule)) {
      const resolved = resolveRuleTargetFolder(rule, entry);
      if (resolved) return resolved;
    }
  }
  return null;
}

/**
 * First name rule (priority order) matching this file, with its resolved
 * destination. A name rule must carry a word: tipo+palavra → pasta
 * (PDF + "livreto" → PDFs/Livretos), accent/case-insensitive. A rule
 * with only extensions is a custom-mode rule, not a name rule, and never
 * fires here — it would swallow the whole preset.
 */
export function matchNameRule(
  entry: LocalEntry,
  rules: CustomOrganizeRule[]
): { rule: CustomOrganizeRule; folderName: string } | null {
  for (const rule of rules) {
    if (!rule.targetFolder?.trim() || !rule.namePattern?.trim()) continue;
    if (matchesCustomRule(entry, rule)) {
      const resolved = resolveRuleTargetFolder(rule, entry);
      if (resolved) return { rule, folderName: resolved };
    }
  }
  return null;
}

export function getNameRuleFolderName(
  entry: LocalEntry,
  rules: CustomOrganizeRule[]
): string | null {
  return matchNameRule(entry, rules)?.folderName ?? null;
}

/** Helper for the live rule tester inside FolderOrganizerModal. */
export function testCustomRuleMatch(
  sampleFileName: string,
  rules: CustomOrganizeRule[],
  sampleSizeMb = 2
): { matchedRule: CustomOrganizeRule; resolvedFolder: string } | null {
  const trimmed = sampleFileName.trim();
  if (!trimmed) return null;
  const dot = trimmed.lastIndexOf('.');
  const ext = dot > 0 ? trimmed.slice(dot + 1).toLowerCase() : '';
  const mockEntry: LocalEntry = {
    path: trimmed,
    parentPath: '',
    name: trimmed,
    kind: 'file',
    extension: ext,
    category: ext === 'pdf' ? 'pdf' : 'other',
    editorKind: 'unsupported',
    size: Math.max(0, sampleSizeMb) * 1024 * 1024,
    lastModified: Date.now(),
    mimeType: '',
  };
  for (const rule of rules) {
    if (!rule.targetFolder?.trim()) continue;
    if (matchesCustomRule(mockEntry, rule)) {
      const resolved = resolveRuleTargetFolder(rule, mockEntry);
      if (resolved) {
        return { matchedRule: rule, resolvedFolder: resolved };
      }
    }
  }
  return null;
}

/** Smart Netflix-style video folder classification: Animes/<Show>/Temporada 01, Séries/<Show>/Temporada 01, Filmes. */
export function getMediaVideoFolderName(entry: LocalEntry): string | null {
  const ext = entry.extension.trim().toLowerCase().replace(/^\./, '');
  if (!VIDEO_EXTS.has(ext) && !entry.mimeType?.startsWith('video/')) {
    return null;
  }
  const item = buildVideoItem(
    {
      path: entry.path,
      name: entry.name,
      size: entry.size,
      lastModified: entry.lastModified,
    },
    undefined,
    0
  );
  if (item.episode) {
    const rootFolder = item.kind === 'anime' ? 'Animes' : 'Séries';
    const showName = sanitizeFolderSubpath(item.episode.series) || 'Sem Nome';
    const seasonLabel = sanitizeFolderSubpath(
      formatSeasonLabel(item.episode.season)
    );
    return sanitizeFolderSubpath(`${rootFolder}/${showName}/${seasonLabel}`);
  }
  if (item.kind === 'anime') {
    return 'Animes/Filmes';
  }
  return 'Filmes';
}

/** Smart Spotify-style music folder classification: <Artista>/<Álbum>. */
export function getMediaMusicFolderName(
  entry: LocalEntry,
  tagsHint?: OrganizeMusicTagHint
): string | null {
  const ext = entry.extension.trim().toLowerCase().replace(/^\./, '');
  if (!AUDIO_EXTS.has(ext) && !entry.mimeType?.startsWith('audio/')) {
    return null;
  }
  const guessed = guessTagsFromPath(entry.path);
  const rawArtist = (tagsHint?.artist?.trim() || guessed.artist || UNKNOWN_ARTIST).trim();
  const rawAlbum = (tagsHint?.album?.trim() || guessed.album || UNKNOWN_ALBUM).trim();
  const artist = sanitizeFolderSubpath(rawArtist) || UNKNOWN_ARTIST;
  const album = sanitizeFolderSubpath(rawAlbum) || UNKNOWN_ALBUM;
  return sanitizeFolderSubpath(`${artist}/${album}`);
}

/** Smart EXIF photo folder classification (only image files). */
export function getPhotoExifFolderName(
  entry: LocalEntry,
  dateTemplate: DateFolderTemplate = 'year-month',
  exifTimestampMs?: number
): string | null {
  const ext = entry.extension.trim().toLowerCase().replace(/^\./, '');
  if (!IMAGE_EXTS.has(ext) && !entry.mimeType?.startsWith('image/')) {
    return null;
  }
  return getDateFolderName(entry, dateTemplate, exifTimestampMs);
}

export function resolveDestinationFolderPath(
  baseFolder: string,
  baseSubfolder = '',
  entry?: LocalEntry,
  overrideTimestampMs?: number
): string {
  const cleanGroup =
    entry && baseFolder.includes('{')
      ? resolvePathTokens(baseFolder, entry, overrideTimestampMs)
      : sanitizeFolderSubpath(baseFolder);
  const cleanBase =
    entry && baseSubfolder.includes('{')
      ? resolvePathTokens(baseSubfolder, entry, overrideTimestampMs)
      : sanitizeFolderSubpath(baseSubfolder);
  if (!cleanGroup) return cleanBase;
  return cleanBase ? `${cleanBase}/${cleanGroup}` : cleanGroup;
}

function getFileStem(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/** Strips optional subtitle language suffix like ".pt-BR", ".en", ".por", ".forced" from stem. */
function normalizeSubtitleStem(stem: string): string {
  return stem
    .replace(/\.(pt[-_]?br|pt|por|en|eng|es|spa|fr|de|ja|jpn|forced|sdh|cc|hi)$/i, '')
    .trim()
    .toLowerCase();
}

function findCompanionParentPath(
  file: LocalEntry,
  primaryTargetByKey: Map<
    string,
    {
      groupKey: string;
      folderName: string;
      kind: 'video' | 'audio' | 'raw';
      viaNameRule?: boolean;
    }
  >
): { groupKey: string; folderName: string; viaNameRule?: boolean } | null {
  const ext = file.extension.trim().toLowerCase().replace(/^\./, '');
  const parent = sanitizeFolderSubpath(file.parentPath);
  const stem = getFileStem(file.name);

  if (SUBTITLE_EXTS.has(ext)) {
    const exactKey = `${parent}::video::${stem.toLowerCase()}`;
    const exact = primaryTargetByKey.get(exactKey);
    if (exact) return exact;
    const langStripped = normalizeSubtitleStem(stem);
    const langKey = `${parent}::video::${langStripped}`;
    const byLang = primaryTargetByKey.get(langKey);
    if (byLang) return byLang;
  }

  if (ext === 'lrc') {
    const key = `${parent}::audio::${stem.toLowerCase()}`;
    const hit = primaryTargetByKey.get(key);
    if (hit) return hit;
  }

  if (ext === 'xmp' || ext === 'jpg' || ext === 'jpeg') {
    const key = `${parent}::raw::${stem.toLowerCase()}`;
    const hit = primaryTargetByKey.get(key);
    if (hit) return hit;
  }

  return null;
}

export function buildOrganizeGroups({
  entries,
  mode,
  modes,
  minAgeDays = 0,
  customRules = [],
  nameRules = [],
  extensionFormat = 'upper',
  dateTemplate = 'year-month',
  baseSubfolder = '',
  customFolderNames = {},
  ignoreAlreadyInTargetFolder = true,
  activeFolderPath = '',
  searchFilter = '',
  keepCompanionsTogether = false,
  exifDatesMap,
  musicTagsMap,
  protectProgramFolders = false,
}: BuildOrganizePlanOptions): OrganizeFolderPlanGroup[] {
  const effectiveModes = getEffectiveOrganizeModes(mode, modes);
  const cutoffMs =
    minAgeDays > 0 ? Date.now() - minAgeDays * 24 * 60 * 60 * 1000 : null;
  const query = searchFilter.trim().toLowerCase();
  const cleanActive = sanitizeFolderSubpath(activeFolderPath);

  const grouped = new Map<
    string,
    { folderName: string; files: LocalEntry[]; viaNameRule?: boolean }
  >();

  // Filter candidate files first
  // Program folders: a top-level folder (relative to the active one)
  // containing an .exe anywhere inside is an installed/portable app —
  // its files are never pulled out one by one.
  const programTopFolders = new Set<string>();
  if (protectProgramFolders) {
    for (const e of entries) {
      if (e.kind !== 'file') continue;
      if (e.extension.trim().toLowerCase().replace(/^\./, '') !== 'exe') continue;
      const rel = cleanActive && e.path.startsWith(`${cleanActive}/`)
        ? e.path.slice(cleanActive.length + 1)
        : e.path;
      const segs = rel.split('/').filter(Boolean);
      if (segs.length > 1) programTopFolders.add(segs[0]);
    }
  }
  const inProgramFolder = (file: LocalEntry): boolean => {
    if (programTopFolders.size === 0) return false;
    const rel = cleanActive && file.path.startsWith(`${cleanActive}/`)
      ? file.path.slice(cleanActive.length + 1)
      : file.path;
    const segs = rel.split('/').filter(Boolean);
    return segs.length > 1 && programTopFolders.has(segs[0]);
  };

  const candidates: LocalEntry[] = [];
  for (const file of entries) {
    if (file.kind !== 'file') continue;
    if (inProgramFolder(file)) continue;
    if (
      cutoffMs !== null &&
      file.lastModified > 0 &&
      file.lastModified > cutoffMs
    ) {
      continue;
    }
    if (query) {
      const hay = `${file.name} ${file.extension} ${file.parentPath}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }
    candidates.push(file);
  }

  // First pass: classify non-companion (or all) files and record primary media targets
  const primaryMediaTargets = new Map<
    string,
    {
      groupKey: string;
      folderName: string;
      kind: 'video' | 'audio' | 'raw';
      viaNameRule?: boolean;
    }
  >();
  const deferredCompanions: LocalEntry[] = [];

  const classifySingleMode = (
    file: LocalEntry,
    ruleMode: OrganizeRuleMode,
    isSecondary: boolean
  ): string | null => {
    const exifMs = exifDatesMap?.[file.path];
    if (ruleMode === 'type') return getOrganizeTypeFolderName(file);
    if (ruleMode === 'category') return getCategoryFolderName(file);
    if (ruleMode === 'extension') return getExtensionFolderName(file, extensionFormat);
    if (ruleMode === 'date') return getDateFolderName(file, dateTemplate);
    if (ruleMode === 'size') return getSizeFolderName(file);
    if (ruleMode === 'media-video') return getMediaVideoFolderName(file);
    if (ruleMode === 'media-music') {
      return getMediaMusicFolderName(file, musicTagsMap?.[file.path]);
    }
    if (ruleMode === 'photo-exif') {
      const photoDate = getPhotoExifFolderName(file, dateTemplate, exifMs);
      // When combined as a secondary level (e.g. Tipo + Fotos EXIF), fall back to normal file date for non-photos
      if (!photoDate && isSecondary) {
        return getDateFolderName(file, dateTemplate);
      }
      return photoDate;
    }
    return getCustomRuleFolderName(file, customRules);
  };

  const classifyPrimary = (
    file: LocalEntry
  ): { folderName: string; viaNameRule: boolean } | null => {
    // Name rules first, over any criterion/preset (tipo+data included):
    // PDF + "livreto" → PDFs/Livretos. No match → criterion as usual.
    if (nameRules.length > 0) {
      const hit = matchNameRule(file, nameRules);
      if (hit) return { folderName: hit.folderName, viaNameRule: true };
    }
    if (effectiveModes.length === 1) {
      const single = classifySingleMode(file, effectiveModes[0], false);
      return single ? { folderName: single, viaNameRule: false } : null;
    }
    const segments: string[] = [];
    for (let i = 0; i < effectiveModes.length; i += 1) {
      const m = effectiveModes[i];
      const seg = classifySingleMode(file, m, i > 0);
      if (!seg) {
        // If the primary criterion filters out the file (e.g. only videos), respect it
        if (i === 0) return null;
        // For secondary specialized criteria, simply omit that optional level
        continue;
      }
      const cleanSeg = sanitizeFolderSubpath(seg);
      if (cleanSeg) segments.push(cleanSeg);
    }
    if (segments.length === 0) return null;
    return {
      folderName: sanitizeFolderSubpath(segments.join('/')),
      viaNameRule: false,
    };
  };

  const addFileToGroup = (
    file: LocalEntry,
    rawGroupKey: string,
    overrideRelativeFolder?: string,
    viaNameRule = false
  ) => {
    const exifMs = exifDatesMap?.[file.path];
    const customOverride = customFolderNames[rawGroupKey];
    const effectiveBaseName =
      customOverride && sanitizeFolderSubpath(customOverride)
        ? sanitizeFolderSubpath(customOverride)
        : rawGroupKey;
    const relativeTargetFolder =
      overrideRelativeFolder ??
      resolveDestinationFolderPath(effectiveBaseName, baseSubfolder, file, exifMs);
    if (!relativeTargetFolder) return null;

    const fullTargetParent = cleanActive
      ? `${cleanActive}/${relativeTargetFolder}`
      : relativeTargetFolder;

    if (
      ignoreAlreadyInTargetFolder &&
      sanitizeFolderSubpath(file.parentPath) === fullTargetParent
    ) {
      return { groupKey: rawGroupKey, folderName: relativeTargetFolder, skipped: true };
    }

    const existing = grouped.get(rawGroupKey);
    if (existing) {
      existing.files.push(file);
      if (viaNameRule) existing.viaNameRule = true;
    } else {
      grouped.set(rawGroupKey, {
        folderName: relativeTargetFolder,
        files: [file],
        viaNameRule: viaNameRule || undefined,
      });
    }
    return { groupKey: rawGroupKey, folderName: relativeTargetFolder, skipped: false };
  };

  const sortedGroups = (): OrganizeFolderPlanGroup[] =>
    Array.from(grouped.entries())
      .map(([groupKey, data]) => ({
        groupKey,
        folderName: data.folderName,
        files: [...data.files].sort((a, b) => compareNames(a.name, b.name)),
        viaNameRule: data.viaNameRule || undefined,
      }))
      .sort(
        (a, b) =>
          b.files.length - a.files.length ||
          a.folderName.localeCompare(b.folderName, 'pt-BR')
      );

  // Special mode: Flatten subfolders directly into activeFolderPath (or
  // baseSubfolder). Name rules still win: a matching file goes to the
  // rule's folder instead of being flattened with the rest.
  if (effectiveModes.length === 1 && effectiveModes[0] === 'flatten') {
    const cleanBase = sanitizeFolderSubpath(baseSubfolder);
    const targetParent = cleanBase
      ? cleanActive
        ? `${cleanActive}/${cleanBase}`
        : cleanBase
      : cleanActive;
    const folderLabel = cleanBase || '.';
    const rest: LocalEntry[] = [];
    for (const file of candidates) {
      const hit = nameRules.length > 0 ? matchNameRule(file, nameRules) : null;
      if (hit) {
        addFileToGroup(file, hit.folderName, undefined, true);
      } else {
        rest.push(file);
      }
    }
    const filesToMove = rest.filter(
      (f) => sanitizeFolderSubpath(f.parentPath) !== targetParent
    );
    if (filesToMove.length > 0) {
      grouped.set('__flatten__', {
        folderName: folderLabel,
        files: filesToMove,
      });
    }
    return sortedGroups();
  }

  for (const file of candidates) {
    const ext = file.extension.trim().toLowerCase().replace(/^\./, '');
    if (
      keepCompanionsTogether &&
      (SUBTITLE_EXTS.has(ext) || ext === 'lrc' || ext === 'xmp')
    ) {
      deferredCompanions.push(file);
      continue;
    }

    const classified = classifyPrimary(file);
    if (!classified) continue;

    const res = addFileToGroup(
      file,
      classified.folderName,
      undefined,
      classified.viaNameRule
    );
    if (!res) continue;

    if (keepCompanionsTogether) {
      const parent = sanitizeFolderSubpath(file.parentPath);
      const stem = getFileStem(file.name).toLowerCase();
      if (VIDEO_EXTS.has(ext) || file.mimeType?.startsWith('video/')) {
        primaryMediaTargets.set(`${parent}::video::${stem}`, {
          groupKey: res.groupKey,
          folderName: res.folderName,
          kind: 'video',
          viaNameRule: classified.viaNameRule || undefined,
        });
      } else if (AUDIO_EXTS.has(ext) || file.mimeType?.startsWith('audio/')) {
        primaryMediaTargets.set(`${parent}::audio::${stem}`, {
          groupKey: res.groupKey,
          folderName: res.folderName,
          kind: 'audio',
          viaNameRule: classified.viaNameRule || undefined,
        });
      } else if (RAW_PHOTO_EXTS.has(ext)) {
        primaryMediaTargets.set(`${parent}::raw::${stem}`, {
          groupKey: res.groupKey,
          folderName: res.folderName,
          kind: 'raw',
          viaNameRule: classified.viaNameRule || undefined,
        });
      }
    }
  }

  // Second pass: attach companion files to their parent media file's destination (or classify normally if orphan)
  for (const comp of deferredCompanions) {
    const partner = findCompanionParentPath(comp, primaryMediaTargets);
    if (partner) {
      // Companion follows its primary file, name-rule folder included.
      addFileToGroup(
        comp,
        partner.groupKey,
        partner.folderName,
        Boolean(partner.viaNameRule)
      );
    } else {
      const fallback = classifyPrimary(comp);
      if (fallback) {
        addFileToGroup(comp, fallback.folderName, undefined, fallback.viaNameRule);
      }
    }
  }

  return sortedGroups();
}

/** Detects whether a folder has many loose mixed files worth offering 1-click organization. */
export function analyzeFolderClutter(entries: LocalEntry[]): {
  isCluttered: boolean;
  looseFileCount: number;
  distinctTypeCount: number;
  topTypes: string[];
} {
  const files = entries.filter((e) => e.kind === 'file');
  const counts = new Map<string, number>();
  for (const f of files) {
    const type = getSmartTypeFolderName(f);
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const sortedTypes = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([t]) => t);

  const isCluttered = files.length >= 8 && counts.size >= 3;
  return {
    isCluttered,
    looseFileCount: files.length,
    distinctTypeCount: counts.size,
    topTypes: sortedTypes.slice(0, 3),
  };
}

export interface VisualEntryGroup {
  key: string;
  label: string;
  entries: LocalEntry[];
  totalBytes: number;
}

/** Visually groups explorer entries without moving anything on disk. */
export function groupEntriesVisually(
  entries: LocalEntry[],
  groupBy: GroupByMode,
  tags: FileTag[] = [],
  annotationsMap: Record<string, FileAnnotationMeta> = {}
): VisualEntryGroup[] {
  if (groupBy === 'none' || entries.length === 0) {
    return [
      {
        key: 'all',
        label: 'Todos',
        entries,
        totalBytes: entries.reduce((s, e) => s + (e.kind === 'file' ? e.size : 0), 0),
      },
    ];
  }

  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const weekMs = now - 7 * 86400_000;
  const monthMs = now - 30 * 86400_000;
  const yearMs = now - 365 * 86400_000;

  const tagNameById = new Map(tags.map((t) => [t.id, t.name]));
  const buckets = new Map<string, { label: string; order: number; entries: LocalEntry[] }>();

  const pushTo = (key: string, label: string, order: number, entry: LocalEntry) => {
    const b = buckets.get(key);
    if (b) {
      b.entries.push(entry);
    } else {
      buckets.set(key, { label, order, entries: [entry] });
    }
  };

  for (const entry of entries) {
    if (entry.kind === 'directory' && groupBy !== 'date' && groupBy !== 'tag') {
      pushTo('__folders__', 'Pastas', -100, entry);
      continue;
    }

    if (groupBy === 'type') {
      const label = getSmartTypeFolderName(entry);
      pushTo(`type:${label}`, label, 0, entry);
    } else if (groupBy === 'extension') {
      const ext = entry.extension.trim().replace(/^\./, '').toUpperCase();
      const label = ext ? `.${ext.toLowerCase()} (${ext})` : 'Sem extensão';
      pushTo(`ext:${ext || '__none__'}`, label, ext ? 0 : 10, entry);
    } else if (groupBy === 'size') {
      const MB = 1024 * 1024;
      if (entry.size >= 100 * MB) {
        pushTo('size:huge', 'Enormes (100 MB+)', 1, entry);
      } else if (entry.size >= 10 * MB) {
        pushTo('size:large', 'Grandes (10 a 100 MB)', 2, entry);
      } else if (entry.size >= MB) {
        pushTo('size:medium', 'Médios (1 a 10 MB)', 3, entry);
      } else {
        pushTo('size:small', 'Pequenos (até 1 MB)', 4, entry);
      }
    } else if (groupBy === 'date') {
      const ts = entry.lastModified || 0;
      if (ts >= todayMs) {
        pushTo('date:today', 'Hoje', 1, entry);
      } else if (ts >= weekMs) {
        pushTo('date:week', 'Últimos 7 dias', 2, entry);
      } else if (ts >= monthMs) {
        pushTo('date:month', 'Últimos 30 dias', 3, entry);
      } else if (ts >= yearMs) {
        pushTo('date:year', 'Último ano', 4, entry);
      } else {
        pushTo('date:older', 'Mais antigos', 5, entry);
      }
    } else if (groupBy === 'tag') {
      const meta = annotationsMap[entry.path];
      const entryTags = meta?.tags?.filter((id) => tagNameById.has(id)) ?? [];
      if (entryTags.length === 0) {
        pushTo('tag:__none__', 'Sem etiqueta', 99, entry);
      } else {
        const primaryId = entryTags[0];
        const tagLabel = tagNameById.get(primaryId) ?? 'Etiqueta';
        pushTo(`tag:${primaryId}`, tagLabel, 1, entry);
      }
    }
  }

  return Array.from(buckets.entries())
    .sort(
      (a, b) =>
        a[1].order - b[1].order ||
        compareNames(a[1].label, b[1].label)
    )
    .map(([key, b]) => ({
      key,
      label: b.label,
      entries: b.entries,
      totalBytes: b.entries.reduce(
        (sum, e) => sum + (e.kind === 'file' ? e.size : 0),
        0
      ),
    }));
}
