import type {
  AdvancedFilterState,
  ContentSearchHit,
  FileAnnotationMeta,
  FileTag,
  FilterCategory,
  LocalEntry,
  RecentFileMeta,
  SearchMode,
  SidebarSection,
  SortDirection,
  SortField,
} from '../types/files';
import { matchesSmartSearchEntry, parseSmartSearchQuery } from './smartSearchParser';
import { compareNames } from './compareNames';

const MB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Unique, alphabetically sorted directory paths from both entry pools. */
export function collectFolderPaths(...pools: LocalEntry[][]): string[] {
  const dirSet = new Set<string>();
  for (const pool of pools) {
    for (const item of pool) {
      if (item.kind === 'directory') dirSet.add(item.path);
    }
  }
  return Array.from(dirSet).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** File counts per sidebar category (single pass). */
export function computeCategoryCounts(
  pool: LocalEntry[]
): Record<FilterCategory, number> {
  const counts: Record<FilterCategory, number> = {
    all: 0,
    document: 0,
    spreadsheet: 0,
    pdf: 0,
    text: 0,
    media: 0,
  };
  for (const e of pool) {
    if (e.kind !== 'file') continue;
    counts.all += 1;
    if (e.category in counts) {
      counts[e.category as Exclude<FilterCategory, 'all'>] += 1;
    }
  }
  return counts;
}

export function hasActiveAdvancedFilters(filters: AdvancedFilterState): boolean {
  return (
    filters.sizeRange !== 'any' ||
    filters.dateRange !== 'any' ||
    filters.extension.trim().length > 0 ||
    filters.tagIds.length > 0
  );
}

function matchesSizeRange(
  entry: LocalEntry,
  range: AdvancedFilterState['sizeRange']
): boolean {
  if (entry.kind !== 'file') return false;
  switch (range) {
    case 'small':
      return entry.size < MB;
    case 'medium':
      return entry.size >= MB && entry.size < 10 * MB;
    case 'large':
      return entry.size >= 10 * MB && entry.size < 100 * MB;
    case 'huge':
      return entry.size >= 100 * MB;
    default:
      return true;
  }
}

function maxAgeForDateRange(range: AdvancedFilterState['dateRange']): number {
  switch (range) {
    case 'today':
      return DAY_MS;
    case 'week':
      return 7 * DAY_MS;
    case 'month':
      return 30 * DAY_MS;
    default:
      return 365 * DAY_MS;
  }
}

export function parseExtensionFilter(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim().replace(/^\./, '').toLowerCase())
    .filter(Boolean);
}

export function applyAdvancedFilters(
  list: LocalEntry[],
  filters: AdvancedFilterState,
  annotationsMap: Record<string, FileAnnotationMeta>,
  now: number = Date.now()
): LocalEntry[] {
  let out = list;
  if (filters.sizeRange !== 'any') {
    out = out.filter((e) => matchesSizeRange(e, filters.sizeRange));
  }
  if (filters.dateRange !== 'any') {
    const maxAge = maxAgeForDateRange(filters.dateRange);
    out = out.filter((e) => e.lastModified > 0 && now - e.lastModified <= maxAge);
  }
  if (filters.extension.trim()) {
    const exts = parseExtensionFilter(filters.extension);
    if (exts.length > 0) {
      out = out.filter(
        (e) => e.kind === 'file' && exts.includes(e.extension.toLowerCase())
      );
    }
  }
  if (filters.tagIds.length > 0) {
    const matchAllTags = (filters.tagMatchMode ?? 'all') === 'all';
    out = out.filter((e) => {
      const entryTags = annotationsMap[e.path]?.tags ?? [];
      return matchAllTags
        ? filters.tagIds.every((id) => entryTags.includes(id))
        : filters.tagIds.some((id) => entryTags.includes(id));
    });
  }
  return out;
}

/** Direction on choosing a criterion, as in Windows: newest and largest first. */
export function defaultSortDirection(field: SortField): SortDirection {
  return field === 'lastModified' || field === 'createdAt' || field === 'size' ? 'desc' : 'asc';
}

export function sortEntries(
  list: LocalEntry[],
  sortField: SortField,
  sortDirection: SortDirection,
  contentHitMap?: Map<string, ContentSearchHit>
): LocalEntry[] {
  const dirFactor = sortDirection === 'asc' ? 1 : -1;
  return [...list].sort((a, b) => {
    if (contentHitMap) {
      const hitA = contentHitMap.get(a.path)?.matchCount ?? 0;
      const hitB = contentHitMap.get(b.path)?.matchCount ?? 0;
      if (hitA !== hitB) return hitB - hitA;
    }
    if (a.kind !== b.kind) {
      return a.kind === 'directory' ? -1 : 1;
    }
    // Equal (folders often have no date or size): by name, not by disk order.
    const byName = compareNames(a.name, b.name);
    switch (sortField) {
      case 'size':
        return (a.size - b.size) * dirFactor || byName;
      case 'lastModified':
        return (a.lastModified - b.lastModified) * dirFactor || byName;
      case 'createdAt': {
        // Real creation date from disk in the installed program; where it
        // does not exist (web, Google Drive), fall back to modification.
        const createdA = a.createdAt || a.lastModified;
        const createdB = b.createdAt || b.lastModified;
        return (createdA - createdB) * dirFactor || byName;
      }
      case 'category':
        return a.category.localeCompare(b.category, 'pt-BR') * dirFactor || byName;
      case 'name':
      default:
        return byName * dirFactor;
    }
  });
}

export interface DisplayedEntriesInput {
  activeSection: SidebarSection;
  activeFilter: FilterCategory;
  activeTagId: string | null;
  advancedFilters: AdvancedFilterState;
  annotationsMap: Record<string, FileAnnotationMeta>;
  contentHitMap: Map<string, ContentSearchHit>;
  currentEntries: LocalEntry[];
  indexedEntries: LocalEntry[];
  indexedByPath: Pick<Map<string, LocalEntry>, 'get'>;
  customTags: FileTag[];
  favorites: string[];
  recents: RecentFileMeta[];
  searchMode: SearchMode;
  searchQuery: string;
  sortDirection: SortDirection;
  sortField: SortField;
  now?: number;
}

/**
 * Entries shown in the explorer for the current section, filters, search
 * (name or content) and sort order.
 */
export function computeDisplayedEntries(input: DisplayedEntriesInput): LocalEntry[] {
  const {
    activeSection,
    activeFilter,
    activeTagId,
    advancedFilters,
    annotationsMap,
    contentHitMap,
    currentEntries,
    indexedEntries,
    indexedByPath,
    customTags,
    favorites,
    recents,
    searchMode,
    searchQuery,
  } = input;
  const q = searchQuery.trim().toLowerCase();
  const advanced = hasActiveAdvancedFilters(advancedFilters);
  const globalPool = indexedEntries.length > 0 ? indexedEntries : currentEntries;
  let list: LocalEntry[];

  if (activeSection === 'recent') {
    list = recents
      .map((r) => indexedByPath.get(r.path))
      .filter((e): e is LocalEntry => Boolean(e));
  } else if (activeSection === 'favorites') {
    list = favorites
      .map((path) => indexedByPath.get(path))
      .filter((e): e is LocalEntry => Boolean(e));
  } else if (q || activeFilter !== 'all' || advanced) {
    list = globalPool;
  } else {
    list = currentEntries;
  }

  if (activeFilter !== 'all') {
    list = list.filter((e) => e.kind === 'file' && e.category === activeFilter);
  }

  if (activeTagId) {
    const pool =
      activeSection === 'drive' && !q && activeFilter === 'all' && !advanced
        ? globalPool
        : list;
    list = pool.filter((e) => annotationsMap[e.path]?.tags?.includes(activeTagId));
  }

  if (advanced) {
    list = applyAdvancedFilters(list, advancedFilters, annotationsMap, input.now);
  }

  const contentSearchActive = Boolean(q) && searchMode === 'content' && q.length >= 2;
  if (q) {
    if (contentSearchActive) {
      list = list.filter((e) => contentHitMap.has(e.path));
    } else {
      const parsedQuery = parseSmartSearchQuery(searchQuery);
      list = list.filter((e) =>
        matchesSmartSearchEntry(e, parsedQuery, {
          entryTagIds: annotationsMap[e.path]?.tags,
          allTags: customTags,
        })
      );
    }
  }

  return sortEntries(
    list,
    input.sortField,
    input.sortDirection,
    contentSearchActive ? contentHitMap : undefined
  );
}
