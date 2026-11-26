import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Layers,
  PieChart,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { FileCategory, LocalEntry } from '../types/files';
import { formatBytes, formatDate } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface DiskTreemapModalProps {
  rootName: string;
  initialScopePath?: string;
  entries: LocalEntry[];
  canMutate: boolean;
  onClose: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onNavigateFolder: (folderPath: string) => void;
  onDeleteEntry?: (entry: LocalEntry) => void;
}

type ColorMode = 'category' | 'heat' | 'age';

interface TreemapItem {
  id: string;
  name: string;
  path: string;
  kind: 'folder' | 'file';
  bytes: number;
  pctOfScope: number;
  pctOfTotal: number;
  fileCount: number;
  lastModified: number;
  dominantCategory: FileCategory;
  entry?: LocalEntry;
  isAggregatedRest?: boolean;
}

interface TreemapRect extends TreemapItem {
  x: number;
  y: number;
  w: number;
  h: number;
}

const CATEGORY_LABELS: Record<FileCategory | 'all', string> = {
  all: 'Todos',
  folder: 'Pastas',
  document: 'Word / Docs',
  spreadsheet: 'Planilhas',
  pdf: 'PDFs',
  media: 'Mídia (Vídeo/Foto/Áudio)',
  text: 'Texto e Código',
  other: 'Outros',
};

const CATEGORY_SWATCH: Record<FileCategory, string> = {
  folder: 'bg-blue-600',
  document: 'bg-sky-600',
  spreadsheet: 'bg-emerald-600',
  pdf: 'bg-rose-600',
  media: 'bg-violet-600',
  text: 'bg-indigo-600',
  other: 'bg-slate-600',
};

const CATEGORY_TILE_STYLE: Record<FileCategory, string> = {
  folder:
    'bg-blue-600/92 hover:bg-blue-500 border-white/80 dark:border-slate-900',
  document:
    'bg-sky-600/90 hover:bg-sky-500 border-white/80 dark:border-slate-900',
  spreadsheet:
    'bg-emerald-600/90 hover:bg-emerald-500 border-white/80 dark:border-slate-900',
  pdf: 'bg-rose-600/90 hover:bg-rose-500 border-white/80 dark:border-slate-900',
  media:
    'bg-violet-600/90 hover:bg-violet-500 border-white/80 dark:border-slate-900',
  text: 'bg-indigo-600/90 hover:bg-indigo-500 border-white/80 dark:border-slate-900',
  other:
    'bg-slate-600/90 hover:bg-slate-500 border-white/80 dark:border-slate-900',
};

function getHeatTileStyle(pctOfScope: number): string {
  if (pctOfScope >= 35) {
    return 'bg-red-600/92 hover:bg-red-500 border-white/80 dark:border-slate-900';
  }
  if (pctOfScope >= 18) {
    return 'bg-orange-600/92 hover:bg-orange-500 border-white/80 dark:border-slate-900';
  }
  if (pctOfScope >= 8) {
    return 'bg-amber-600/90 hover:bg-amber-500 border-white/80 dark:border-slate-900';
  }
  if (pctOfScope >= 3) {
    return 'bg-teal-600/90 hover:bg-teal-500 border-white/80 dark:border-slate-900';
  }
  return 'bg-blue-600/88 hover:bg-blue-500 border-white/80 dark:border-slate-900';
}

function getAgeTileStyle(lastModified: number): string {
  if (!lastModified) {
    return 'bg-slate-600/90 hover:bg-slate-500 border-white/80 dark:border-slate-900';
  }
  const ageDays = (Date.now() - lastModified) / (1000 * 60 * 60 * 24);
  if (ageDays <= 7) {
    return 'bg-emerald-600/90 hover:bg-emerald-500 border-white/80 dark:border-slate-900';
  }
  if (ageDays <= 30) {
    return 'bg-sky-600/90 hover:bg-sky-500 border-white/80 dark:border-slate-900';
  }
  if (ageDays <= 180) {
    return 'bg-amber-600/90 hover:bg-amber-500 border-white/80 dark:border-slate-900';
  }
  return 'bg-rose-700/90 hover:bg-rose-600 border-white/80 dark:border-slate-900';
}

/**
 * Balanced Binary Space Partitioning (BSP) Treemap Layout
 * Produces squarified proportional rectangles in 0..100% coordinates.
 */
function computeTreemapRects(items: TreemapItem[]): TreemapRect[] {
  const positive = items.filter((it) => it.bytes > 0);
  if (positive.length === 0) return [];

  const result: TreemapRect[] = [];

  function partition(
    slice: TreemapItem[],
    x: number,
    y: number,
    w: number,
    h: number
  ) {
    if (slice.length === 0 || w <= 0 || h <= 0) return;
    if (slice.length === 1) {
      result.push({
        ...slice[0],
        x,
        y,
        w,
        h,
      });
      return;
    }

    const total = slice.reduce((acc, it) => acc + it.bytes, 0);
    if (total <= 0) return;

    let running = 0;
    let splitIdx = 1;
    const half = total / 2;
    for (let i = 0; i < slice.length - 1; i++) {
      running += slice[i].bytes;
      splitIdx = i + 1;
      if (running >= half) break;
    }

    const firstGroup = slice.slice(0, splitIdx);
    const secondGroup = slice.slice(splitIdx);
    const firstSum = firstGroup.reduce((acc, it) => acc + it.bytes, 0);
    const ratio = Math.max(0.06, Math.min(0.94, firstSum / total));

    // Split along the wider axis to keep aspect ratios square-like
    if (w >= h * 1.15) {
      const w1 = w * ratio;
      partition(firstGroup, x, y, w1, h);
      partition(secondGroup, x + w1, y, w - w1, h);
    } else {
      const h1 = h * ratio;
      partition(firstGroup, x, y, w, h1);
      partition(secondGroup, x, y + h1, w, h - h1);
    }
  }

  partition(positive, 0, 0, 100, 100);
  return result;
}

export function DiskTreemapModal({
  rootName,
  initialScopePath = '',
  entries,
  canMutate,
  onClose,
  onOpenEntry,
  onNavigateFolder,
  onDeleteEntry,
}: DiskTreemapModalProps) {
  const [scopePath, setScopePath] = useState<string>(initialScopePath);
  const [colorMode, setColorMode] = useState<ColorMode>('category');
  const [categoryFilter, setCategoryFilter] = useState<FileCategory | 'all'>(
    'all'
  );
  const [minSizeBytes, setMinSizeBytes] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [hoveredItem, setHoveredItem] = useState<TreemapRect | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{
    item: TreemapRect;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (ctxMenu) {
          setCtxMenu(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ctxMenu, onClose]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [ctxMenu]);

  // All real files in the workspace
  const allFiles = useMemo(
    () => entries.filter((e) => e.kind === 'file'),
    [entries]
  );

  // Known directory LocalEntry map by path (so user can also delete a folder if needed)
  const folderEntryByPath = useMemo(() => {
    const map = new Map<string, LocalEntry>();
    for (const e of entries) {
      if (e.kind === 'directory') {
        map.set(e.path, e);
      }
    }
    return map;
  }, [entries]);

  const workspaceTotalBytes = useMemo(
    () => allFiles.reduce((sum, f) => sum + (f.size || 0), 0),
    [allFiles]
  );

  // Filtered files inside current scopePath
  const scopedFiles = useMemo(() => {
    const prefix = scopePath ? `${scopePath}/` : '';
    const q = searchQuery.trim().toLowerCase();

    return allFiles.filter((file) => {
      if (scopePath) {
        if (!file.path.startsWith(prefix)) return false;
      }
      if (categoryFilter !== 'all' && file.category !== categoryFilter) {
        return false;
      }
      if (minSizeBytes > 0 && file.size < minSizeBytes) {
        return false;
      }
      if (
        q &&
        !file.name.toLowerCase().includes(q) &&
        !file.path.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allFiles, categoryFilter, minSizeBytes, scopePath, searchQuery]);

  const scopeTotalBytes = useMemo(
    () => scopedFiles.reduce((sum, f) => sum + (f.size || 0), 0),
    [scopedFiles]
  );

  // Category breakdown within current scope
  const scopeCategoryBreakdown = useMemo(() => {
    const map = new Map<FileCategory, { bytes: number; count: number }>();
    for (const f of scopedFiles) {
      const cur = map.get(f.category) ?? { bytes: 0, count: 0 };
      cur.bytes += f.size || 0;
      cur.count += 1;
      map.set(f.category, cur);
    }
    return Array.from(map.entries())
      .map(([category, data]) => ({
        category,
        bytes: data.bytes,
        count: data.count,
        pct: scopeTotalBytes > 0 ? (data.bytes / scopeTotalBytes) * 100 : 0,
      }))
      .sort((a, b) => b.bytes - a.bytes);
  }, [scopeTotalBytes, scopedFiles]);

  // Build immediate children (subfolders + direct files) for the active scopePath
  const { treemapRects, rankedChildren, topHeavyFilesInScope } = useMemo(() => {
    const prefix = scopePath ? `${scopePath}/` : '';

    const folderBuckets = new Map<
      string,
      {
        name: string;
        path: string;
        bytes: number;
        fileCount: number;
        lastModified: number;
        catBytes: Map<FileCategory, number>;
      }
    >();
    const directFiles: TreemapItem[] = [];

    for (const file of scopedFiles) {
      const rel = prefix ? file.path.slice(prefix.length) : file.path;
      const slashIdx = rel.indexOf('/');

      if (slashIdx === -1) {
        // Direct file inside scopePath
        const bytes = Math.max(1, file.size || 0);
        directFiles.push({
          id: `file:${file.path}`,
          name: file.name,
          path: file.path,
          kind: 'file',
          bytes,
          pctOfScope: scopeTotalBytes > 0 ? (file.size / scopeTotalBytes) * 100 : 0,
          pctOfTotal:
            workspaceTotalBytes > 0 ? (file.size / workspaceTotalBytes) * 100 : 0,
          fileCount: 1,
          lastModified: file.lastModified,
          dominantCategory: file.category,
          entry: file,
        });
      } else {
        const subFolderName = rel.slice(0, slashIdx);
        const subFolderPath = scopePath
          ? `${scopePath}/${subFolderName}`
          : subFolderName;
        let bucket = folderBuckets.get(subFolderPath);
        if (!bucket) {
          bucket = {
            name: subFolderName,
            path: subFolderPath,
            bytes: 0,
            fileCount: 0,
            lastModified: 0,
            catBytes: new Map(),
          };
          folderBuckets.set(subFolderPath, bucket);
        }
        bucket.bytes += file.size || 0;
        bucket.fileCount += 1;
        if (file.lastModified > bucket.lastModified) {
          bucket.lastModified = file.lastModified;
        }
        bucket.catBytes.set(
          file.category,
          (bucket.catBytes.get(file.category) ?? 0) + (file.size || 0)
        );
      }
    }

    const folderItems: TreemapItem[] = Array.from(folderBuckets.values()).map(
      (b) => {
        let dominantCategory: FileCategory = 'folder';
        let bestBytes = -1;
        for (const [cat, bBytes] of b.catBytes.entries()) {
          if (bBytes > bestBytes) {
            bestBytes = bBytes;
            dominantCategory = cat;
          }
        }
        return {
          id: `folder:${b.path}`,
          name: b.name,
          path: b.path,
          kind: 'folder',
          bytes: Math.max(1, b.bytes),
          pctOfScope: scopeTotalBytes > 0 ? (b.bytes / scopeTotalBytes) * 100 : 0,
          pctOfTotal:
            workspaceTotalBytes > 0 ? (b.bytes / workspaceTotalBytes) * 100 : 0,
          fileCount: b.fileCount,
          lastModified: b.lastModified,
          dominantCategory,
          entry: folderEntryByPath.get(b.path),
        };
      }
    );

    const allChildren = [...folderItems, ...directFiles].sort(
      (a, b) => b.bytes - a.bytes
    );

    // Cap visual blocks to 34 + 1 aggregated "Outros itens menores" block so tiles stay legible
    const MAX_VISIBLE_TILES = 34;
    let visualItems = allChildren;
    if (allChildren.length > MAX_VISIBLE_TILES) {
      const head = allChildren.slice(0, MAX_VISIBLE_TILES);
      const tail = allChildren.slice(MAX_VISIBLE_TILES);
      const tailBytes = tail.reduce((s, it) => s + it.bytes, 0);
      const tailCount = tail.reduce((s, it) => s + it.fileCount, 0);
      visualItems = [
        ...head,
        {
          id: `rest:${scopePath}`,
          name: `+${tail.length} itens menores agrupados`,
          path: scopePath,
          kind: 'file',
          bytes: Math.max(1, tailBytes),
          pctOfScope:
            scopeTotalBytes > 0 ? (tailBytes / scopeTotalBytes) * 100 : 0,
          pctOfTotal:
            workspaceTotalBytes > 0
              ? (tailBytes / workspaceTotalBytes) * 100
              : 0,
          fileCount: tailCount,
          lastModified: 0,
          dominantCategory: 'other',
          isAggregatedRest: true,
        },
      ];
    }

    const rects = computeTreemapRects(visualItems);
    const topHeavy = [...scopedFiles]
      .sort((a, b) => b.size - a.size)
      .slice(0, 25);

    return {
      treemapRects: rects,
      rankedChildren: allChildren,
      topHeavyFilesInScope: topHeavy,
    };
  }, [
    folderEntryByPath,
    scopePath,
    scopeTotalBytes,
    scopedFiles,
    workspaceTotalBytes,
  ]);

  const handleGoUp = useCallback(() => {
    if (!scopePath) return;
    const parts = scopePath.split('/').filter(Boolean);
    parts.pop();
    setScopePath(parts.join('/'));
    setHoveredItem(null);
  }, [scopePath]);

  const breadcrumbs = useMemo(
    () => (scopePath ? scopePath.split('/').filter(Boolean) : []),
    [scopePath]
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Mapeador Visual de Espaço em Disco (Treemap Interativo)"
    >
      <div className="w-full max-w-6xl h-[90vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <PieChart className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Mapeador Visual de Espaço em Disco (Treemap)
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                {scopedFiles.length}{' '}
                {scopedFiles.length === 1 ? 'arquivo' : 'arquivos'} no escopo ·{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {formatBytes(scopeTotalBytes)}
                </span>
                {scopePath && workspaceTotalBytes > 0
                  ? ` (${((scopeTotalBytes / workspaceTotalBytes) * 100).toFixed(1)}% de ${formatBytes(workspaceTotalBytes)} totais no HD)`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Color Mode Switcher */}
            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700"
              role="group"
              aria-label="Modo de cores do Treemap"
            >
              <button
                type="button"
                onClick={() => setColorMode('category')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  colorMode === 'category'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Por Categoria
              </button>
              <button
                type="button"
                onClick={() => setColorMode('heat')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  colorMode === 'heat'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Mapa de Calor (Peso)
              </button>
              <button
                type="button"
                onClick={() => setColorMode('age')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  colorMode === 'age'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Por Idade
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigateFolder(scopePath);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              title="Abrir a pasta atual no explorador de arquivos"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
              <span>Ir para esta pasta</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Fechar mapeador de espaço"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Breadcrumb + Filter Bar */}
        <div className="px-5 py-2.5 bg-slate-50/90 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          {/* Breadcrumbs */}
          <div className="flex items-center gap-1 flex-wrap text-xs min-w-0">
            {scopePath && (
              <button
                type="button"
                onClick={handleGoUp}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 font-medium mr-1"
                title="Voltar um nível acima"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Subir</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setScopePath('')}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                scopePath === ''
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              {rootName || 'Raiz'}
            </button>
            {breadcrumbs.map((seg, idx) => {
              const target = breadcrumbs.slice(0, idx + 1).join('/');
              const isLast = idx === breadcrumbs.length - 1;
              return (
                <span key={target} className="inline-flex items-center gap-1">
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  <button
                    type="button"
                    onClick={() => setScopePath(target)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors max-w-[180px] truncate ${
                      isLast
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    {seg}
                  </button>
                </span>
              );
            })}
          </div>

          {/* Search, Category & Minimum Size Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar arquivo ou pasta..."
                className="h-7 w-44 pl-8 pr-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as FileCategory | 'all')
              }
              aria-label="Filtrar por categoria"
              className="h-7 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            >
              <option value="all">Todas as categorias</option>
              <option value="media">Mídia (Vídeos, Fotos, Áudio)</option>
              <option value="pdf">PDFs</option>
              <option value="document">Documentos Word</option>
              <option value="spreadsheet">Planilhas</option>
              <option value="text">Texto e Código</option>
              <option value="other">Outros / Compactados</option>
            </select>

            <select
              value={minSizeBytes}
              onChange={(e) => setMinSizeBytes(Number(e.target.value))}
              aria-label="Tamanho mínimo do arquivo"
              className="h-7 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 tabular-nums"
            >
              <option value={0}>Qualquer tamanho</option>
              <option value={1024 * 1024}>Maiores que 1 MB</option>
              <option value={10 * 1024 * 1024}>Maiores que 10 MB</option>
              <option value={50 * 1024 * 1024}>Maiores que 50 MB</option>
              <option value={100 * 1024 * 1024}>Maiores que 100 MB</option>
            </select>
          </div>
        </div>

        {/* Proportional Category Strip */}
        {scopeCategoryBreakdown.length > 0 && (
          <div className="px-5 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex-1 min-w-[200px] h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              {scopeCategoryBreakdown.map((item) => {
                if (item.pct < 0.4) return null;
                return (
                  <div
                    key={item.category}
                    style={{ width: `${item.pct}%` }}
                    className={`${CATEGORY_SWATCH[item.category]} h-full transition-all`}
                    title={`${CATEGORY_LABELS[item.category]}: ${formatBytes(item.bytes)} (${item.pct.toFixed(1)}%)`}
                  />
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
              {scopeCategoryBreakdown.map((item) => (
                <button
                  key={item.category}
                  type="button"
                  onClick={() =>
                    setCategoryFilter((prev) =>
                      prev === item.category ? 'all' : item.category
                    )
                  }
                  className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded transition-colors ${
                    categoryFilter === item.category
                      ? 'bg-slate-200 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-xs ${CATEGORY_SWATCH[item.category]}`}
                  />
                  <span>{CATEGORY_LABELS[item.category]}</span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    {formatBytes(item.bytes)} ({item.pct.toFixed(0)}%)
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Main Workspace Split: Left 2D Treemap Canvas + Right Ranked Inspector */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
          {/* Left: Interactive 2D Treemap Canvas */}
          <div className="lg:col-span-8 flex flex-col min-h-0 p-4 bg-slate-50/50 dark:bg-slate-950/40">
            <div className="relative flex-1 min-h-[280px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-200/70 dark:bg-slate-950 overflow-hidden shadow-inner">
              {treemapRects.length === 0 ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 p-6 text-center">
                  <HardDrive className="w-8 h-8 stroke-[1.5]" />
                  <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                    Nenhum arquivo encontrado com os filtros atuais
                  </p>
                  <p className="text-xs text-slate-400">
                    Experimente limpar o filtro de tamanho mínimo ou subir para a pasta raiz.
                  </p>
                </div>
              ) : (
                treemapRects.map((node) => {
                  const tileColor =
                    colorMode === 'category'
                      ? CATEGORY_TILE_STYLE[
                          node.kind === 'folder' ? 'folder' : node.dominantCategory
                        ]
                      : colorMode === 'heat'
                        ? getHeatTileStyle(node.pctOfScope)
                        : getAgeTileStyle(node.lastModified);

                  const showTitle = node.w >= 7 && node.h >= 9;
                  const showSize = node.w >= 10 && node.h >= 15;
                  const showSubMeta = node.w >= 16 && node.h >= 22;

                  return (
                    <div
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      onMouseEnter={() => setHoveredItem(node)}
                      onMouseLeave={() => setHoveredItem(null)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (node.isAggregatedRest) return;
                        setCtxMenu({ item: node, x: e.clientX, y: e.clientY });
                      }}
                      onClick={() => {
                        if (node.isAggregatedRest) return;
                        if (node.kind === 'folder') {
                          setScopePath(node.path);
                          setHoveredItem(null);
                        } else if (node.entry) {
                          onClose();
                          onOpenEntry(node.entry);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          if (node.isAggregatedRest) return;
                          if (node.kind === 'folder') {
                            setScopePath(node.path);
                            setHoveredItem(null);
                          } else if (node.entry) {
                            onClose();
                            onOpenEntry(node.entry);
                          }
                        }
                      }}
                      style={{
                        left: `${node.x}%`,
                        top: `${node.y}%`,
                        width: `${node.w}%`,
                        height: `${node.h}%`,
                      }}
                      title={`${node.kind === 'folder' ? 'Pasta' : 'Arquivo'}: ${node.name}\nTamanho: ${formatBytes(node.bytes)} (${node.pctOfScope.toFixed(1)}% desta pasta)\n${node.kind === 'folder' ? `${node.fileCount} arquivos internos · Clique para entrar` : 'Clique para abrir · Botão direito para opções'}`}
                      className={`group absolute border p-2 text-left text-white transition-all overflow-hidden flex flex-col justify-between cursor-pointer select-none focus:outline-none focus:ring-2 focus:ring-inset focus:ring-white ${tileColor}`}
                    >
                      {showTitle && (
                        <div className="flex items-start justify-between gap-1 min-w-0">
                          <span className="text-xs font-semibold leading-tight truncate">
                            {node.kind === 'folder'
                              ? `📁 ${node.name}`
                              : node.name}
                          </span>
                          {!node.isAggregatedRest &&
                            canMutate &&
                            onDeleteEntry &&
                            node.entry &&
                            node.w >= 14 &&
                            node.h >= 16 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteEntry(node.entry!);
                                }}
                                className="opacity-0 group-hover:opacity-100 p-1 rounded bg-black/35 hover:bg-red-600 text-white transition-opacity shrink-0"
                                title={`Excluir ${node.name}`}
                                aria-label={`Excluir ${node.name}`}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                        </div>
                      )}

                      {showSize && (
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono font-semibold tabular-nums truncate">
                            {formatBytes(node.bytes)} · {node.pctOfScope.toFixed(1)}%
                          </div>
                          {showSubMeta && (
                            <div className="text-[10px] text-white/80 truncate tabular-nums">
                              {node.kind === 'folder'
                                ? `${node.fileCount} ${node.fileCount === 1 ? 'arquivo' : 'arquivos'}`
                                : node.lastModified
                                  ? formatDate(node.lastModified)
                                  : ''}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom Live Hover Inspector Strip */}
            <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
              {hoveredItem ? (
                <>
                  <div className="flex items-center gap-2 min-w-0">
                    {hoveredItem.kind === 'folder' ? (
                      <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    ) : hoveredItem.entry ? (
                      <FileTypeIcon
                        category={hoveredItem.entry.category}
                        extension={hoveredItem.entry.extension}
                        className="w-4 h-4 shrink-0"
                      />
                    ) : (
                      <Layers className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {hoveredItem.name}
                    </span>
                    <span className="text-slate-400 font-mono text-[11px] truncate hidden sm:inline">
                      /{hoveredItem.path}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 shrink-0">
                    <span className="font-semibold">
                      {formatBytes(hoveredItem.bytes)}
                    </span>
                    <span className="text-blue-600 dark:text-blue-400">
                      {hoveredItem.pctOfScope.toFixed(1)}% da pasta
                    </span>
                    {hoveredItem.kind === 'folder' && (
                      <span className="text-slate-500">
                        {hoveredItem.fileCount}{' '}
                        {hoveredItem.fileCount === 1 ? 'arquivo' : 'arquivos'}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between w-full text-slate-500 dark:text-slate-400">
                  <span>
                    Passe o mouse sobre um bloco para inspecionar · Clique em uma pasta para mergulhar nela ou com o botão direito para ações rápidas.
                  </span>
                  {colorMode === 'age' && (
                    <span className="hidden md:inline-flex items-center gap-2 text-[11px]">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        Verde: &le;7d · Azul: &le;30d · Âmbar: &le;6m · Vermelho: &gt;6m
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: Ranked Breakdown List & Top Heavy Files */}
          <div className="lg:col-span-4 flex flex-col min-h-0 bg-white dark:bg-slate-900 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
            {/* Immediate Folders & Files in Scope */}
            <div className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Itens nesta pasta por peso ({rankedChildren.length})
                </h3>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {formatBytes(scopeTotalBytes)}
                </span>
              </div>

              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {rankedChildren.slice(0, 30).map((item) => (
                  <div
                    key={item.id}
                    className="group p-2 rounded-lg border border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          if (item.kind === 'folder') {
                            setScopePath(item.path);
                          } else if (item.entry) {
                            onClose();
                            onOpenEntry(item.entry);
                          }
                        }}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                      >
                        {item.kind === 'folder' ? (
                          <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        ) : item.entry ? (
                          <FileTypeIcon
                            category={item.entry.category}
                            extension={item.entry.extension}
                            className="w-4 h-4 shrink-0"
                          />
                        ) : (
                          <Layers className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span className="font-medium text-slate-900 dark:text-slate-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400">
                          {item.name}
                        </span>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                          {formatBytes(item.bytes)}
                        </span>
                        {item.kind === 'folder' && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onNavigateFolder(item.path);
                            }}
                            className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                            title="Abrir pasta no explorador"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canMutate && onDeleteEntry && item.entry && (
                          <button
                            type="button"
                            onClick={() => onDeleteEntry(item.entry!)}
                            className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                            title={`Excluir ${item.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          style={{
                            width: `${Math.max(2, Math.min(100, item.pctOfScope))}%`,
                          }}
                          className={`h-full rounded-full ${
                            item.kind === 'folder'
                              ? 'bg-blue-600 dark:bg-blue-500'
                              : CATEGORY_SWATCH[item.dominantCategory]
                          }`}
                        />
                      </div>
                      <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 w-11 text-right">
                        {item.pctOfScope.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Top Heavy Individual Files inside Scope (Recursive) */}
            <div className="p-4 space-y-2.5 flex-1">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Maiores arquivos neste escopo (Top {topHeavyFilesInScope.length})
                </h3>
              </div>

              <div className="space-y-1.5">
                {topHeavyFilesInScope.map((file) => {
                  const pct =
                    scopeTotalBytes > 0
                      ? (file.size / scopeTotalBytes) * 100
                      : 0;
                  return (
                    <div
                      key={file.path}
                      className="p-2 rounded-lg border border-slate-200/70 dark:border-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800/40 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <FileTypeIcon
                          category={file.category}
                          extension={file.extension}
                          className="w-4 h-4 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {file.name}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            /{file.parentPath || ''} · {pct.toFixed(1)}%
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums mr-1">
                          {formatBytes(file.size)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenEntry(file);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                          title="Visualizar arquivo"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateFolder(file.parentPath);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-amber-600 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                          title="Ir para a pasta do arquivo"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                        {canMutate && onDeleteEntry && (
                          <button
                            type="button"
                            onClick={() => onDeleteEntry(file)}
                            className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                            title="Excluir arquivo do HD"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right-click Context Menu on Treemap Tile */}
      {ctxMenu && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            left: Math.min(ctxMenu.x, Math.max(12, window.innerWidth - 240)),
            top: Math.min(ctxMenu.y, Math.max(12, window.innerHeight - 190)),
          }}
          className="fixed z-[65] w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-1.5 text-xs"
          role="menu"
        >
          <div className="px-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800 mb-1">
            <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
              {ctxMenu.item.name}
            </div>
            <div className="text-[11px] font-mono text-slate-500 tabular-nums">
              {formatBytes(ctxMenu.item.bytes)} ({ctxMenu.item.pctOfScope.toFixed(1)}%)
            </div>
          </div>

          {ctxMenu.item.kind === 'folder' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenu.item.path;
                  setCtxMenu(null);
                  setScopePath(target);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <PieChart className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>Inspecionar pasta no mapa</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenu.item.path;
                  setCtxMenu(null);
                  onClose();
                  onNavigateFolder(target);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
                <span>Abrir pasta no explorador</span>
              </button>
            </>
          ) : (
            <>
              {ctxMenu.item.entry && (
                <button
                  type="button"
                  onClick={() => {
                    const target = ctxMenu.item.entry!;
                    setCtxMenu(null);
                    onClose();
                    onOpenEntry(target);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Abrir arquivo</span>
                </button>
              )}
              {ctxMenu.item.entry && (
                <button
                  type="button"
                  onClick={() => {
                    const parent = ctxMenu.item.entry!.parentPath;
                    setCtxMenu(null);
                    onClose();
                    onNavigateFolder(parent);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
                  <span>Ir para a pasta do arquivo</span>
                </button>
              )}
            </>
          )}

          {canMutate && onDeleteEntry && ctxMenu.item.entry && (
            <button
              type="button"
              onClick={() => {
                const target = ctxMenu.item.entry!;
                setCtxMenu(null);
                onDeleteEntry(target);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-medium mt-0.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {ctxMenu.item.kind === 'folder'
                  ? 'Excluir esta pasta'
                  : 'Excluir este arquivo'}
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
