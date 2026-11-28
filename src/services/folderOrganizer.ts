import type {
  CustomOrganizeRule,
  ExtensionFolderFormat,
  LocalEntry,
  OrganizeConflictMode,
  OrganizeOperationMode,
  OrganizeRuleMode,
  OrganizeScope,
} from '../types/files';

export interface OrganizeFolderPlanGroup {
  /** Logical key before any inline user folder rename */
  groupKey: string;
  /** Target subfolder path relative to the active folder (including optional baseSubfolder) */
  folderName: string;
  files: LocalEntry[];
}

export interface OrganizeExecutionOptions {
  mode: OrganizeRuleMode;
  operation: OrganizeOperationMode;
  conflictMode: OrganizeConflictMode;
  baseSubfolder?: string;
}

export interface BuildOrganizePlanOptions {
  entries: LocalEntry[];
  mode: OrganizeRuleMode;
  minAgeDays?: number;
  customRules?: CustomOrganizeRule[];
  extensionFormat?: ExtensionFolderFormat;
  baseSubfolder?: string;
  customFolderNames?: Record<string, string>;
  ignoreAlreadyInTargetFolder?: boolean;
  activeFolderPath?: string;
  searchFilter?: string;
}

export const DEFAULT_CUSTOM_RULES: CustomOrganizeRule[] = [
  { id: 'rule-pdf', extensions: ['pdf'], targetFolder: 'PDFs' },
  {
    id: 'rule-img',
    extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'heic', 'avif'],
    targetFolder: 'Imagens',
  },
  {
    id: 'rule-video',
    extensions: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'flv', 'wmv'],
    targetFolder: 'Vídeos',
  },
  {
    id: 'rule-audio',
    extensions: ['mp3', 'wav', 'flac', 'm4a', 'opus', 'ogg', 'aac'],
    targetFolder: 'Áudios e Músicas',
  },
  {
    id: 'rule-office',
    extensions: ['docx', 'doc', 'xlsx', 'xls', 'csv', 'pptx', 'ppt'],
    targetFolder: 'Escritório',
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
  'psd',
]);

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

export const MODE_LABELS: Record<OrganizeRuleMode, string> = {
  type: 'Tipo de Arquivo',
  category: 'Categoria Geral',
  extension: 'Por Extensão',
  date: 'Ano / Mês',
  size: 'Por Tamanho',
  custom: 'Regras personalizadas',
};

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

export function getDateFolderName(entry: LocalEntry): string {
  const ts = entry.lastModified > 0 ? entry.lastModified : Date.now();
  const d = new Date(ts);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  return `${year}/${year}-${month}`;
}

export function getSizeFolderName(entry: LocalEntry): string {
  const MB = 1024 * 1024;
  if (entry.size < MB) return 'Pequenos (até 1 MB)';
  if (entry.size < 50 * MB) return 'Médios (1 a 50 MB)';
  return 'Grandes (50 MB+)';
}

export function getCustomRuleFolderName(
  entry: LocalEntry,
  rules: CustomOrganizeRule[]
): string | null {
  const ext = entry.extension.trim().toLowerCase().replace(/^\./, '');
  if (!ext) return null;
  for (const rule of rules) {
    const folder = sanitizeFolderSubpath(rule.targetFolder);
    if (!folder) continue;
    if (
      rule.extensions.some(
        (rExt) => rExt.trim().toLowerCase().replace(/^\./, '') === ext
      )
    ) {
      return folder;
    }
  }
  return null;
}

export function resolveDestinationFolderPath(
  baseFolder: string,
  baseSubfolder = ''
): string {
  const cleanGroup = sanitizeFolderSubpath(baseFolder);
  const cleanBase = sanitizeFolderSubpath(baseSubfolder);
  if (!cleanGroup) return cleanBase;
  return cleanBase ? `${cleanBase}/${cleanGroup}` : cleanGroup;
}

export function buildOrganizeGroups({
  entries,
  mode,
  minAgeDays = 0,
  customRules = [],
  extensionFormat = 'upper',
  baseSubfolder = '',
  customFolderNames = {},
  ignoreAlreadyInTargetFolder = true,
  activeFolderPath = '',
  searchFilter = '',
}: BuildOrganizePlanOptions): OrganizeFolderPlanGroup[] {
  const cutoffMs =
    minAgeDays > 0 ? Date.now() - minAgeDays * 24 * 60 * 60 * 1000 : null;
  const query = searchFilter.trim().toLowerCase();
  const cleanActive = sanitizeFolderSubpath(activeFolderPath);

  const grouped = new Map<
    string,
    { folderName: string; files: LocalEntry[] }
  >();

  for (const file of entries) {
    if (file.kind !== 'file') continue;
    if (cutoffMs !== null && file.lastModified > 0 && file.lastModified > cutoffMs) {
      continue;
    }
    if (query) {
      const hay = `${file.name} ${file.extension} ${file.parentPath}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }

    let rawGroupKey: string | null = null;
    if (mode === 'type') {
      rawGroupKey = getSmartTypeFolderName(file);
    } else if (mode === 'category') {
      rawGroupKey = getCategoryFolderName(file);
    } else if (mode === 'extension') {
      rawGroupKey = getExtensionFolderName(file, extensionFormat);
    } else if (mode === 'date') {
      rawGroupKey = getDateFolderName(file);
    } else if (mode === 'size') {
      rawGroupKey = getSizeFolderName(file);
    } else {
      rawGroupKey = getCustomRuleFolderName(file, customRules);
    }

    if (!rawGroupKey) continue;

    const customOverride = customFolderNames[rawGroupKey];
    const effectiveBaseName =
      customOverride && sanitizeFolderSubpath(customOverride)
        ? sanitizeFolderSubpath(customOverride)
        : rawGroupKey;
    const relativeTargetFolder = resolveDestinationFolderPath(
      effectiveBaseName,
      baseSubfolder
    );
    if (!relativeTargetFolder) continue;

    const fullTargetParent = cleanActive
      ? `${cleanActive}/${relativeTargetFolder}`
      : relativeTargetFolder;

    if (
      ignoreAlreadyInTargetFolder &&
      sanitizeFolderSubpath(file.parentPath) === fullTargetParent
    ) {
      continue;
    }

    const existing = grouped.get(rawGroupKey);
    if (existing) {
      existing.files.push(file);
    } else {
      grouped.set(rawGroupKey, {
        folderName: relativeTargetFolder,
        files: [file],
      });
    }
  }

  return Array.from(grouped.entries())
    .map(([groupKey, data]) => ({
      groupKey,
      folderName: data.folderName,
      files: [...data.files].sort((a, b) =>
        a.name.localeCompare(b.name, 'pt-BR', {
          sensitivity: 'base',
          numeric: true,
        })
      ),
    }))
    .sort(
      (a, b) =>
        b.files.length - a.files.length ||
        a.folderName.localeCompare(b.folderName, 'pt-BR')
    );
}
