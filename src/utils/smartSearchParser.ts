import type {
  AdvancedFilterState,
  FileTag,
  FilterCategory,
  LocalEntry,
} from '../types/files';
import {
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
} from './fileHelpers';

export interface ParsedSmartSearch {
  raw: string;
  includeTerms: string[];
  excludeTerms: string[];
  extensions: string[];
  tagTerms: string[];
  folderTerms: string[];
  typeFilters: Array<
    | 'video'
    | 'image'
    | 'audio'
    | 'document'
    | 'spreadsheet'
    | 'pdf'
    | 'text'
    | 'folder'
  >;
  minBytes: number | null;
  maxBytes: number | null;
  datePreset: 'today' | 'yesterday' | 'week' | 'month' | 'year' | null;
  hasOperators: boolean;
  chips: Array<{ id: string; label: string; token: string }>;
}

const SIZE_UNIT_MULT: Record<string, number> = {
  b: 1,
  kb: 1024,
  k: 1024,
  mb: 1024 * 1024,
  m: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
  g: 1024 * 1024 * 1024,
};

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function parseHumanSize(raw: string): number | null {
  const m = raw
    .trim()
    .toLowerCase()
    .replace(',', '.')
    .match(/^(\d+(?:\.\d+)?)\s*(b|kb|k|mb|m|gb|g)?$/i);
  if (!m) return null;
  const num = Number.parseFloat(m[1]);
  if (!Number.isFinite(num) || num < 0) return null;
  const unit = (m[2] || 'mb').toLowerCase();
  const mult = SIZE_UNIT_MULT[unit] ?? 1024 * 1024;
  return Math.round(num * mult);
}

function tokenizeQuery(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (/\s/.test(ch) && !inQuotes) {
      if (current.trim()) {
        tokens.push(current.trim());
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function mapTypeAlias(
  raw: string
): ParsedSmartSearch['typeFilters'][number] | null {
  const v = normalizeText(raw);
  if (['video', 'videos', 'filme', 'filmes', 'mp4'].includes(v)) return 'video';
  if (['imagem', 'imagens', 'foto', 'fotos', 'img', 'image', 'images'].includes(v))
    return 'image';
  if (['audio', 'audios', 'musica', 'musicas', 'som', 'mp3'].includes(v))
    return 'audio';
  if (['doc', 'docs', 'word', 'documento', 'documentos', 'docx'].includes(v))
    return 'document';
  if (['planilha', 'planilhas', 'excel', 'sheet', 'sheets', 'csv', 'xlsx'].includes(v))
    return 'spreadsheet';
  if (['pdf', 'pdfs'].includes(v)) return 'pdf';
  if (['codigo', 'code', 'texto', 'text', 'txt', 'md', 'json'].includes(v))
    return 'text';
  if (['pasta', 'pastas', 'dir', 'folder', 'folders'].includes(v))
    return 'folder';
  return null;
}

export function parseSmartSearchQuery(raw: string): ParsedSmartSearch {
  const result: ParsedSmartSearch = {
    raw,
    includeTerms: [],
    excludeTerms: [],
    extensions: [],
    tagTerms: [],
    folderTerms: [],
    typeFilters: [],
    minBytes: null,
    maxBytes: null,
    datePreset: null,
    hasOperators: false,
    chips: [],
  };

  const trimmed = raw.trim();
  if (!trimmed) return result;

  // Normalize spaced comparison syntax like "> 10mb" or "< 500kb" into ">10mb"
  const normalizedInput = trimmed.replace(
    /([<>]=?)\s+(\d+(?:[.,]\d+)?\s*(?:gb|mb|kb|b|g|m|k)\b)/gi,
    '$1$2'
  );
  const tokens = tokenizeQuery(normalizedInput);

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const norm = normalizeText(token);

    // Date natural tokens
    if (norm === 'hoje' || norm === 'data:hoje' || norm === 'today') {
      result.datePreset = 'today';
      result.hasOperators = true;
      result.chips.push({ id: `date-${i}`, label: 'Editados hoje', token });
      continue;
    }
    if (norm === 'ontem' || norm === 'data:ontem' || norm === 'yesterday') {
      result.datePreset = 'yesterday';
      result.hasOperators = true;
      result.chips.push({ id: `date-${i}`, label: 'Ontem', token });
      continue;
    }
    if (
      norm === 'semana' ||
      norm === 'data:semana' ||
      norm === 'ultimos7dias' ||
      norm === 'week'
    ) {
      result.datePreset = 'week';
      result.hasOperators = true;
      result.chips.push({ id: `date-${i}`, label: 'Últimos 7 dias', token });
      continue;
    }
    if (norm === 'mes' || norm === 'data:mes' || norm === 'month') {
      result.datePreset = 'month';
      result.hasOperators = true;
      result.chips.push({ id: `date-${i}`, label: 'Últimos 30 dias', token });
      continue;
    }
    if (norm === 'ano' || norm === 'data:ano' || norm === 'year') {
      result.datePreset = 'year';
      result.hasOperators = true;
      result.chips.push({ id: `date-${i}`, label: 'Último ano', token });
      continue;
    }

    // Extension operator: ext:pdf or ext:jpg,png
    if (norm.startsWith('ext:') || norm.startsWith('tipo_ext:')) {
      const val = token.slice(token.indexOf(':') + 1);
      const exts = val
        .split(/[,;|]/)
        .map((e) => e.replace(/^\./, '').trim().toLowerCase())
        .filter(Boolean);
      if (exts.length > 0) {
        result.extensions.push(...exts);
        result.hasOperators = true;
        result.chips.push({
          id: `ext-${i}`,
          label: `Extensão: .${exts.join(', .')}`,
          token,
        });
        continue;
      }
    }

    // Tag operator: tag:trabalho
    if (norm.startsWith('tag:') || norm.startsWith('etiqueta:')) {
      const val = token.slice(token.indexOf(':') + 1).trim();
      if (val) {
        result.tagTerms.push(normalizeText(val));
        result.hasOperators = true;
        result.chips.push({
          id: `tag-${i}`,
          label: `Etiqueta: ${val}`,
          token,
        });
        continue;
      }
    }

    // Folder operator: pasta:projetos or in:projetos
    if (
      norm.startsWith('pasta:') ||
      norm.startsWith('dir:') ||
      norm.startsWith('in:')
    ) {
      const val = token.slice(token.indexOf(':') + 1).trim();
      if (val) {
        result.folderTerms.push(normalizeText(val));
        result.hasOperators = true;
        result.chips.push({
          id: `folder-${i}`,
          label: `Pasta: ${val}`,
          token,
        });
        continue;
      }
    }

    // Type operator: tipo:video or standalone "video" / "imagem" when combined with another operator
    if (norm.startsWith('tipo:') || norm.startsWith('type:')) {
      const val = token.slice(token.indexOf(':') + 1).trim();
      const mapped = mapTypeAlias(val);
      if (mapped) {
        result.typeFilters.push(mapped);
        result.hasOperators = true;
        result.chips.push({
          id: `type-${i}`,
          label: `Tipo: ${val}`,
          token,
        });
        continue;
      }
    }

    // Size operators: maior:10mb, >10mb, >=10mb, menor:5mb, <5mb
    const gtMatch = norm.match(/^(?:maior:|min:|>=?)(.+)$/);
    if (gtMatch) {
      const bytes = parseHumanSize(gtMatch[1]);
      if (bytes !== null) {
        result.minBytes = bytes;
        result.hasOperators = true;
        result.chips.push({
          id: `min-${i}`,
          label: `Maior que ${gtMatch[1].toUpperCase()}`,
          token,
        });
        continue;
      }
    }

    const ltMatch = norm.match(/^(?:menor:|max:|<=?)(.+)$/);
    if (ltMatch) {
      const bytes = parseHumanSize(ltMatch[1]);
      if (bytes !== null) {
        result.maxBytes = bytes;
        result.hasOperators = true;
        result.chips.push({
          id: `max-${i}`,
          label: `Menor que ${ltMatch[1].toUpperCase()}`,
          token,
        });
        continue;
      }
    }

    // Negation: -rascunho
    if (token.startsWith('-') && token.length > 1) {
      const excl = normalizeText(token.slice(1));
      if (excl) {
        result.excludeTerms.push(excl);
        result.hasOperators = true;
        result.chips.push({
          id: `excl-${i}`,
          label: `Sem "${token.slice(1)}"`,
          token,
        });
        continue;
      }
    }

    // Check natural type keyword if user writes e.g. "video >50mb" or "imagem hoje"
    const naturalType = mapTypeAlias(norm);
    if (
      naturalType &&
      tokens.length > 1 &&
      tokens.some((t) =>
        /^(?:maior:|menor:|ext:|tag:|pasta:|tipo:|[<>]|hoje|ontem|semana|mes|ano|-)/i.test(
          normalizeText(t)
        )
      )
    ) {
      result.typeFilters.push(naturalType);
      result.hasOperators = true;
      result.chips.push({
        id: `ntype-${i}`,
        label: `Tipo: ${token}`,
        token,
      });
      continue;
    }

    result.includeTerms.push(norm);
  }

  return result;
}

export function matchesSmartSearchEntry(
  entry: LocalEntry,
  parsed: ParsedSmartSearch,
  ctx?: {
    entryTagIds?: string[];
    allTags?: FileTag[];
    now?: number;
  }
): boolean {
  const now = ctx?.now ?? Date.now();
  const hayName = normalizeText(entry.name);
  const hayPath = normalizeText(entry.path);
  const hayParent = normalizeText(entry.parentPath || '');

  // Excluded terms
  for (const ex of parsed.excludeTerms) {
    if (hayName.includes(ex) || hayPath.includes(ex)) return false;
  }

  // Extensions
  if (parsed.extensions.length > 0) {
    if (entry.kind !== 'file') return false;
    const ext = (entry.extension || '').toLowerCase();
    if (!parsed.extensions.includes(ext)) return false;
  }

  // Folder filter
  for (const fTerm of parsed.folderTerms) {
    if (!hayParent.includes(fTerm) && !hayPath.includes(fTerm)) return false;
  }

  // Type filter
  if (parsed.typeFilters.length > 0) {
    const matchesAnyType = parsed.typeFilters.some((tf) => {
      if (tf === 'folder') return entry.kind === 'directory';
      if (entry.kind !== 'file') return false;
      if (tf === 'video') return isVideoExtension(entry.extension);
      if (tf === 'image') return isImageExtension(entry.extension);
      if (tf === 'audio') return isAudioExtension(entry.extension);
      if (tf === 'pdf') return entry.category === 'pdf';
      if (tf === 'document') return entry.category === 'document';
      if (tf === 'spreadsheet') return entry.category === 'spreadsheet';
      if (tf === 'text') return entry.category === 'text';
      return false;
    });
    if (!matchesAnyType) return false;
  }

  // Size bounds
  if (parsed.minBytes !== null) {
    if (entry.kind !== 'file' || entry.size < parsed.minBytes) return false;
  }
  if (parsed.maxBytes !== null) {
    if (entry.kind !== 'file' || entry.size > parsed.maxBytes) return false;
  }

  // Date preset
  if (parsed.datePreset) {
    if (!entry.lastModified) return false;
    const dayMs = 86_400_000;
    const age = now - entry.lastModified;
    if (parsed.datePreset === 'today') {
      const startToday = new Date(now);
      startToday.setHours(0, 0, 0, 0);
      if (entry.lastModified < startToday.getTime()) return false;
    } else if (parsed.datePreset === 'yesterday') {
      const startToday = new Date(now);
      startToday.setHours(0, 0, 0, 0);
      const startYesterday = startToday.getTime() - dayMs;
      if (
        entry.lastModified < startYesterday ||
        entry.lastModified >= startToday.getTime()
      ) {
        return false;
      }
    } else if (parsed.datePreset === 'week') {
      if (age > 7 * dayMs) return false;
    } else if (parsed.datePreset === 'month') {
      if (age > 30 * dayMs) return false;
    } else if (parsed.datePreset === 'year') {
      if (age > 365 * dayMs) return false;
    }
  }

  // Tags
  if (parsed.tagTerms.length > 0) {
    const entryTags = ctx?.entryTagIds ?? [];
    const allTags = ctx?.allTags ?? [];
    if (entryTags.length === 0) return false;
    const entryTagNames = entryTags.map((id) => {
      const found = allTags.find((t) => t.id === id);
      return normalizeText(found ? `${found.name} ${found.id}` : id);
    });
    for (const wanted of parsed.tagTerms) {
      if (!entryTagNames.some((n) => n.includes(wanted))) return false;
    }
  }

  // Free text include terms
  for (const term of parsed.includeTerms) {
    if (!hayName.includes(term) && !hayPath.includes(term)) return false;
  }

  return true;
}

export interface SmartSearchSuggestion {
  label: string;
  insertToken: string;
  hint: string;
}

export function getSmartSearchSuggestions(
  query: string,
  tags: FileTag[]
): SmartSearchSuggestion[] {
  const base: SmartSearchSuggestion[] = [
    { label: 'ext:pdf', insertToken: 'ext:pdf', hint: 'Apenas arquivos PDF' },
    { label: 'maior:10mb', insertToken: 'maior:10mb', hint: 'Arquivos acima de 10 MB' },
    { label: 'hoje', insertToken: 'hoje', hint: 'Modificados hoje' },
    { label: 'semana', insertToken: 'semana', hint: 'Últimos 7 dias' },
    { label: 'tipo:video', insertToken: 'tipo:video', hint: 'Somente vídeos' },
    { label: 'tipo:imagem', insertToken: 'tipo:imagem', hint: 'Somente imagens' },
    { label: 'tipo:audio', insertToken: 'tipo:audio', hint: 'Somente áudios' },
    { label: '-rascunho', insertToken: '-rascunho', hint: 'Excluir termo da busca' },
  ];

  for (const tag of tags.slice(0, 4)) {
    base.push({
      label: `tag:${tag.name}`,
      insertToken: tag.name.includes(' ') ? `tag:"${tag.name}"` : `tag:${tag.name}`,
      hint: `Etiqueta ${tag.name}`,
    });
  }

  const lastToken = query.split(/\s+/).pop()?.toLowerCase() ?? '';
  if (!lastToken) return base.slice(0, 8);

  const filtered = base.filter(
    (s) =>
      s.label.toLowerCase().includes(lastToken) ||
      s.hint.toLowerCase().includes(lastToken)
  );
  return (filtered.length > 0 ? filtered : base).slice(0, 8);
}

export function buildSmartFolderDraftFromQuery(
  rawQuery: string,
  parsed: ParsedSmartSearch
): {
  name: string;
  filter: FilterCategory;
  searchQuery: string;
  advancedFilters: AdvancedFilterState;
} {
  let filter: FilterCategory = 'all';
  if (parsed.typeFilters.length === 1) {
    const tf = parsed.typeFilters[0];
    if (tf === 'pdf') filter = 'pdf';
    else if (tf === 'document') filter = 'document';
    else if (tf === 'spreadsheet') filter = 'spreadsheet';
    else if (tf === 'text') filter = 'text';
    else if (tf === 'image' || tf === 'video' || tf === 'audio') filter = 'media';
  }

  const label =
    parsed.chips.length > 0
      ? parsed.chips.map((c) => c.label).slice(0, 2).join(' + ')
      : rawQuery.trim().slice(0, 36);

  return {
    name: label || 'Busca Inteligente',
    filter,
    searchQuery: rawQuery.trim(),
    advancedFilters: {
      sizeRange: 'any',
      dateRange: 'any',
      extension: '',
      tagIds: [],
      tagMatchMode: 'any',
    },
  };
}
