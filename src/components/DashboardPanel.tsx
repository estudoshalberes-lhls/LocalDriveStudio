import { memo, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Clock,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  LayoutGrid,
  RefreshCw,
  ScanSearch,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type {
  FileActivityEvent,
  FileActivityType,
  FileCategory,
  FilterCategory,
  LocalEntry,
  PermissionMode,
  RecentFileMeta,
  StudyNote,
  TrashItemMeta,
} from '../types/files';
import { formatBytes, formatDate } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface DashboardPanelProps {
  rootName: string | null;
  permissionMode: PermissionMode;
  indexedEntries: LocalEntry[];
  indexing: boolean;
  recents: RecentFileMeta[];
  activityMap: Record<string, FileActivityEvent[]>;
  trashItems: TrashItemMeta[];
  studyNotes: StudyNote[];
  searchQuery?: string;
  onConnectFolder: () => void;
  onFallbackFolder: () => void;
  onRefresh: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onNavigateToFolder: (folderPath: string) => void;
  onSelectCategoryFilter: (filter: FilterCategory) => void;
  onOpenStorageAnalyzer: () => void;
  onOpenDiskTreemap: () => void;
  onOpenStudyNotes: (noteId?: string) => void;
  onOpenTrash: () => void;
}

interface CategorySlice {
  category: Exclude<FileCategory, 'folder'>;
  label: string;
  bytes: number;
  count: number;
  color: string;
  filterKey?: FilterCategory;
}

type TimelineFilter = 'all' | 'edits' | 'opened' | 'notes';

interface TimelineItem {
  id: string;
  timestamp: number;
  kind: 'edit' | 'opened' | 'note' | 'disk';
  actionLabel: string;
  title: string;
  subtitle: string;
  detail?: string;
  size?: number;
  entry?: LocalEntry;
  noteId?: string;
}

const CATEGORY_META: {
  category: Exclude<FileCategory, 'folder'>;
  label: string;
  color: string;
  filterKey?: FilterCategory;
}[] = [
  { category: 'document', label: 'Documentos', color: '#2563eb', filterKey: 'document' },
  { category: 'spreadsheet', label: 'Planilhas', color: '#059669', filterKey: 'spreadsheet' },
  { category: 'pdf', label: 'PDFs', color: '#dc2626', filterKey: 'pdf' },
  { category: 'text', label: 'Texto e Código', color: '#4f46e5', filterKey: 'text' },
  { category: 'media', label: 'Imagens e Mídia', color: '#d97706', filterKey: 'media' },
  { category: 'other', label: 'Outros', color: '#64748b' },
];

const ACTIVITY_LABELS: Record<FileActivityType, string> = {
  created: 'Criado no HD',
  renamed: 'Renomeado',
  modified: 'Salvo no HD',
  moved: 'Movido',
  copied: 'Copiado',
  restored: 'Restaurado',
  tagged: 'Etiqueta atualizada',
  note: 'Anotação atualizada',
  favorited: 'Favoritado',
  converted: 'Convertido',
  optimized: 'Otimizado',
  encrypted: 'Criptografado',
  decrypted: 'Descriptografado',
};

function formatTimeOnly(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '—';
  }
}

function formatDayBucket(timestamp: number): 'Hoje' | 'Ontem' | 'Últimos 7 dias' | 'Anteriores' {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const startWeek = startToday - 6 * 86_400_000;
  if (timestamp >= startToday) return 'Hoje';
  if (timestamp >= startYesterday) return 'Ontem';
  if (timestamp >= startWeek) return 'Últimos 7 dias';
  return 'Anteriores';
}

function formatShortDay(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '—';
  }
}

function DonutTooltip({
  active,
  payload,
  totalBytes,
}: {
  active?: boolean;
  payload?: Array<{ payload: CategorySlice }>;
  totalBytes: number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  const pct = totalBytes > 0 ? Math.round((item.bytes / totalBytes) * 1000) / 10 : 0;
  return (
    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2 shadow-sm text-xs">
      <div className="font-semibold text-slate-900 dark:text-slate-100">{item.label}</div>
      <div className="text-slate-600 dark:text-slate-300 font-mono tabular-nums mt-0.5">
        {formatBytes(item.bytes)} · {pct}% · {item.count} {item.count === 1 ? 'arquivo' : 'arquivos'}
      </div>
    </div>
  );
}

export const DashboardPanel = memo(function DashboardPanel({
  rootName,
  permissionMode,
  indexedEntries,
  indexing,
  recents,
  activityMap,
  trashItems,
  studyNotes,
  searchQuery = '',
  onConnectFolder,
  onFallbackFolder,
  onRefresh,
  onOpenEntry,
  onNavigateToFolder,
  onSelectCategoryFilter,
  onOpenStorageAnalyzer,
  onOpenDiskTreemap,
  onOpenStudyNotes,
  onOpenTrash,
}: DashboardPanelProps) {
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>('all');

  const entryByPath = useMemo(() => {
    const map = new Map<string, LocalEntry>();
    for (const entry of indexedEntries) {
      map.set(entry.path, entry);
    }
    return map;
  }, [indexedEntries]);

  const diskStats = useMemo(() => {
    let totalBytes = 0;
    let totalFiles = 0;
    let totalFolders = 0;
    let modifiedLast7Days = 0;
    const weekAgo = Date.now() - 7 * 86_400_000;

    const categoryTotals = new Map<
      Exclude<FileCategory, 'folder'>,
      { bytes: number; count: number }
    >();
    const folderTotals = new Map<string, { bytes: number; count: number }>();
    const files: LocalEntry[] = [];

    for (const entry of indexedEntries) {
      if (entry.kind === 'directory') {
        totalFolders += 1;
        continue;
      }
      totalFiles += 1;
      const size = Number.isFinite(entry.size) && entry.size > 0 ? entry.size : 0;
      totalBytes += size;
      files.push(entry);

      if (entry.lastModified >= weekAgo) {
        modifiedLast7Days += 1;
      }

      if (entry.category !== 'folder') {
        const prev = categoryTotals.get(entry.category) ?? { bytes: 0, count: 0 };
        prev.bytes += size;
        prev.count += 1;
        categoryTotals.set(entry.category, prev);
      }

      const topFolder = entry.parentPath ? entry.parentPath.split('/')[0] : '';
      const fPrev = folderTotals.get(topFolder) ?? { bytes: 0, count: 0 };
      fPrev.bytes += size;
      fPrev.count += 1;
      folderTotals.set(topFolder, fPrev);
    }

    const slices: CategorySlice[] = CATEGORY_META.map((meta) => {
      const stat = categoryTotals.get(meta.category) ?? { bytes: 0, count: 0 };
      return {
        ...meta,
        bytes: stat.bytes,
        count: stat.count,
      };
    })
      .filter((s) => s.count > 0 || s.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes);

    const heaviestFiles = [...files]
      .sort((a, b) => b.size - a.size)
      .slice(0, 5);

    const topFolders = Array.from(folderTotals.entries())
      .map(([path, stat]) => ({
        path,
        name: path || rootName || 'Raiz',
        bytes: stat.bytes,
        count: stat.count,
      }))
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 4);

    const trashBytes = trashItems.reduce(
      (acc, item) => acc + (Number.isFinite(item.size) ? item.size : 0),
      0
    );

    const activeNotes = studyNotes.filter((n) => !n.trashed && !n.archived);
    const notesToReview = activeNotes.filter((n) => {
      if (n.mastery === 'to_review') return true;
      if (n.reviewDate) {
        const todayStr = new Date().toISOString().slice(0, 10);
        return n.reviewDate <= todayStr;
      }
      return false;
    }).length;

    return {
      totalBytes,
      totalFiles,
      totalFolders,
      modifiedLast7Days,
      slices,
      heaviestFiles,
      topFolders,
      trashBytes,
      activeNotesCount: activeNotes.length,
      notesToReview,
    };
  }, [indexedEntries, rootName, studyNotes, trashItems]);

  const timelineItems = useMemo(() => {
    const items: TimelineItem[] = [];
    const seenKeys = new Set<string>();

    // 1. Real tracked file activities (created, modified, renamed, moved, etc.)
    for (const [filePath, events] of Object.entries(activityMap)) {
      const entry = entryByPath.get(filePath);
      const name = entry?.name ?? filePath.split('/').pop() ?? filePath;
      const parentPath =
        entry?.parentPath ??
        (filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '');
      for (const ev of events) {
        const dedupeKey = `act:${filePath}:${ev.type}:${Math.floor(ev.timestamp / 60_000)}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
        items.push({
          id: `act-${ev.id}`,
          timestamp: ev.timestamp,
          kind: 'edit',
          actionLabel: ACTIVITY_LABELS[ev.type] ?? 'Atividade registrada',
          title: name,
          subtitle: parentPath ? `${rootName ?? 'HD'}/${parentPath}` : (rootName ?? 'Raiz'),
          detail: ev.detail,
          size: entry?.size,
          entry,
        });
      }
    }

    // 2. Real recently opened files
    for (const recent of recents) {
      const entry = entryByPath.get(recent.path);
      const parentPath = recent.path.includes('/')
        ? recent.path.slice(0, recent.path.lastIndexOf('/'))
        : '';
      items.push({
        id: `rec-${recent.path}-${recent.lastOpened}`,
        timestamp: recent.lastOpened,
        kind: 'opened',
        actionLabel: 'Aberto recentemente',
        title: recent.name,
        subtitle: parentPath ? `${rootName ?? 'HD'}/${parentPath}` : (rootName ?? 'Raiz'),
        size: entry?.size ?? recent.size,
        entry,
      });
    }

    // 3. Real study notes created/edited on HD
    for (const note of studyNotes) {
      if (note.trashed) continue;
      items.push({
        id: `note-${note.id}-${note.updatedAt}`,
        timestamp: note.updatedAt,
        kind: 'note',
        actionLabel: note.createdAt === note.updatedAt ? 'Nota de estudo criada' : 'Nota de estudo salva',
        title: note.title.trim() || 'Nota sem título',
        subtitle: note.subject ? `Notas de Estudo · ${note.subject}` : 'Notas de Estudo',
        detail: note.fileName,
        noteId: note.id,
      });
    }

    // 4. Real recent modifications on disk (lastModified) so a freshly connected HD has real timeline entries
    const recentDiskFiles = indexedEntries
      .filter((e) => e.kind === 'file' && e.lastModified > 0)
      .sort((a, b) => b.lastModified - a.lastModified)
      .slice(0, 14);

    for (const file of recentDiskFiles) {
      const alreadyTracked = items.some(
        (it) =>
          it.entry?.path === file.path &&
          Math.abs(it.timestamp - file.lastModified) < 120_000
      );
      if (alreadyTracked) continue;
      items.push({
        id: `disk-${file.path}-${file.lastModified}`,
        timestamp: file.lastModified,
        kind: 'disk',
        actionLabel: 'Modificado no HD',
        title: file.name,
        subtitle: file.parentPath ? `${rootName ?? 'HD'}/${file.parentPath}` : (rootName ?? 'Raiz'),
        size: file.size,
        entry: file,
      });
    }

    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((item) => {
        if (timelineFilter === 'edits') return item.kind === 'edit' || item.kind === 'disk';
        if (timelineFilter === 'opened') return item.kind === 'opened';
        if (timelineFilter === 'notes') return item.kind === 'note';
        return true;
      })
      .filter((item) => {
        if (!q) return true;
        return (
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q) ||
          item.actionLabel.toLowerCase().includes(q) ||
          (item.detail?.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 30);
  }, [activityMap, entryByPath, indexedEntries, recents, rootName, searchQuery, studyNotes, timelineFilter]);

  const groupedTimeline = useMemo(() => {
    const order: ('Hoje' | 'Ontem' | 'Últimos 7 dias' | 'Anteriores')[] = [
      'Hoje',
      'Ontem',
      'Últimos 7 dias',
      'Anteriores',
    ];
    const groups = new Map<string, TimelineItem[]>();
    for (const item of timelineItems) {
      const bucket = formatDayBucket(item.timestamp);
      const list = groups.get(bucket) ?? [];
      list.push(item);
      groups.set(bucket, list);
    }
    return order
      .filter((bucket) => (groups.get(bucket)?.length ?? 0) > 0)
      .map((bucket) => ({ bucket, items: groups.get(bucket)! }));
  }, [timelineItems]);

  if (!rootName) {
    return (
      <div className="flex-1 overflow-y-auto bg-white dark:bg-slate-950">
        <div className="max-w-3xl mx-auto px-6 py-16">
          <div className="border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-10 bg-slate-50/60 dark:bg-slate-900/40">
            <div className="w-11 h-11 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-5">
              <HardDrive className="w-5 h-5" />
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Painel do seu HD Local
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-xl leading-relaxed">
              Conecte uma pasta do computador para visualizar estatísticas reais de uso do disco, os 5 arquivos mais pesados e a linha do tempo de atividades recentes. Nenhum dado sai do seu dispositivo.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onConnectFolder}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
              >
                <FolderPlus className="w-4 h-4 shrink-0" />
                <span>Conectar Pasta Local</span>
              </button>
              <button
                type="button"
                onClick={onFallbackFolder}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <FolderOpen className="w-4 h-4 shrink-0" />
                <span>Abrir via seleção</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenStudyNotes()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors whitespace-nowrap"
              >
                <StickyNote className="w-4 h-4 shrink-0" />
                <span>Abrir Notas de Estudo</span>
              </button>
            </div>
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Nota: Chrome e Edge bloqueiam pastas raiz do sistema (como <span className="font-mono">C:\</span>, <span className="font-mono">Área de Trabalho</span> ou <span className="font-mono">Documentos</span>). Selecione uma subpasta específica (ex.: <span className="font-mono">Documentos/Estudos</span>).
            </p>
          </div>
        </div>
      </div>
    );
  }

  const heaviestMaxBytes = diskStats.heaviestFiles[0]?.size ?? 1;
  const topFolder = diskStats.topFolders[0];

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-slate-950">
      <div className="max-w-7xl mx-auto px-5 sm:px-8 py-6 space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>Painel</span>
              <span aria-hidden="true">/</span>
              <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                {rootName}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {permissionMode === 'granted'
                  ? 'Leitura e gravação direta no HD'
                  : 'Modo leitura (fallback)'}
              </span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Visão geral do disco e atividades
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${indexing ? 'animate-spin' : ''}`} />
              <span>{indexing ? 'Atualizando...' : 'Atualizar índice'}</span>
            </button>
            <button
              type="button"
              onClick={onOpenDiskTreemap}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Mapa de disco</span>
            </button>
            <button
              type="button"
              onClick={onOpenStorageAnalyzer}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
            >
              <ScanSearch className="w-3.5 h-3.5" />
              <span>Analisar duplicados</span>
            </button>
          </div>
        </div>

        {/* 4-Column KPI Strip (single elevation, tabular figures) */}
        <section aria-label="Estatísticas principais do disco">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-4">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Espaço indexado no diretório
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                {indexing && diskStats.totalFiles === 0
                  ? 'Calculando...'
                  : formatBytes(diskStats.totalBytes)}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {diskStats.totalFiles} {diskStats.totalFiles === 1 ? 'arquivo' : 'arquivos'} ·{' '}
                {diskStats.totalFolders} {diskStats.totalFolders === 1 ? 'pasta' : 'pastas'}
              </div>
            </div>

            <button
              type="button"
              onClick={() => topFolder && onNavigateToFolder(topFolder.path)}
              disabled={!topFolder}
              className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 hover:bg-slate-100/70 dark:hover:bg-slate-900 p-4 transition-colors disabled:opacity-60"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Pasta com maior volume</span>
                {topFolder && <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />}
              </div>
              <div className="mt-2 font-display text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
                {topFolder ? topFolder.name : '—'}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {topFolder
                  ? `${formatBytes(topFolder.bytes)} · ${
                      diskStats.totalBytes > 0
                        ? Math.round((topFolder.bytes / diskStats.totalBytes) * 100)
                        : 0
                    }% do total`
                  : 'Sem arquivos indexados'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenStudyNotes()}
              className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 hover:bg-slate-100/70 dark:hover:bg-slate-900 p-4 transition-colors"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Notas de Estudo no HD</span>
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                {diskStats.activeNotesCount}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {diskStats.notesToReview > 0
                  ? `${diskStats.notesToReview} para revisar · pasta Notas de Estudo`
                  : 'Sincronizadas em Notas de Estudo/'}
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenTrash}
              className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 hover:bg-slate-100/70 dark:hover:bg-slate-900 p-4 transition-colors"
            >
              <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Alterados (7 dias) e Lixeira</span>
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                {diskStats.modifiedLast7Days}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {trashItems.length === 0
                  ? 'Lixeira local vazia'
                  : `${trashItems.length} na lixeira (${formatBytes(diskStats.trashBytes)})`}
              </div>
            </button>
          </div>
        </section>

        {/* Middle 2-Column Section: Disk Breakdown + Top 5 Heaviest Files */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Disk Usage Distribution */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 p-5 flex flex-col">
            <div className="flex items-baseline justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800/80">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Distribuição por categoria
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Clique em uma categoria para filtrar os arquivos no HD
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {formatBytes(diskStats.totalBytes)}
              </span>
            </div>

            {indexing && diskStats.slices.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-12">
                <div className="w-28 h-28 rounded-full border-8 border-slate-200 dark:border-slate-800 animate-pulse" />
              </div>
            ) : diskStats.slices.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Nenhum arquivo encontrado nesta pasta.
                </p>
              </div>
            ) : (
              <div className="mt-4 flex-1 flex flex-col gap-5">
                <div className="relative h-44 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={diskStats.slices}
                        dataKey="bytes"
                        nameKey="label"
                        cx="50%"
                        cy="50%"
                        innerRadius={52}
                        outerRadius={78}
                        paddingAngle={diskStats.slices.length > 1 ? 2 : 0}
                        stroke="none"
                        isAnimationActive={false}
                        onClick={(_, idx) => {
                          const target = diskStats.slices[idx];
                          if (target?.filterKey) {
                            onSelectCategoryFilter(target.filterKey);
                          }
                        }}
                      >
                        {diskStats.slices.map((slice) => (
                          <Cell
                            key={slice.category}
                            fill={slice.color}
                            className={slice.filterKey ? 'cursor-pointer' : ''}
                          />
                        ))}
                      </Pie>
                      <Tooltip content={<DonutTooltip totalBytes={diskStats.totalBytes} />} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatBytes(diskStats.totalBytes)}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {diskStats.totalFiles} {diskStats.totalFiles === 1 ? 'arquivo' : 'arquivos'}
                    </span>
                  </div>
                </div>

                {/* Category rows with proportional bars */}
                <div className="space-y-2">
                  {diskStats.slices.map((slice) => {
                    const pct =
                      diskStats.totalBytes > 0
                        ? (slice.bytes / diskStats.totalBytes) * 100
                        : 0;
                    const clickable = Boolean(slice.filterKey);
                    return (
                      <button
                        key={slice.category}
                        type="button"
                        disabled={!clickable}
                        onClick={() => slice.filterKey && onSelectCategoryFilter(slice.filterKey)}
                        className={`w-full text-left rounded-lg px-2 py-1.5 transition-colors ${
                          clickable
                            ? 'hover:bg-slate-100/80 dark:hover:bg-slate-800/70 cursor-pointer'
                            : 'cursor-default'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex items-center gap-2 min-w-0 font-medium text-slate-700 dark:text-slate-200">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0"
                              style={{ backgroundColor: slice.color }}
                              aria-hidden="true"
                            />
                            <span className="truncate">{slice.label}</span>
                            <span className="text-slate-400 dark:text-slate-500 font-normal tabular-nums">
                              ({slice.count})
                            </span>
                          </span>
                          <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                            {formatBytes(slice.bytes)} · {pct < 1 && pct > 0 ? '<1' : Math.round(pct)}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(2, Math.min(100, pct))}%`,
                              backgroundColor: slice.color,
                            }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Top 5 Heaviest Files */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 p-5 flex flex-col">
            <div className="flex items-baseline justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800/80">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Os 5 arquivos mais pesados
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Maiores consumidores de espaço em {rootName}
                </p>
              </div>
              {diskStats.heaviestFiles.length > 0 && (
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {Math.round(
                    (diskStats.heaviestFiles.reduce((a, f) => a + f.size, 0) /
                      Math.max(1, diskStats.totalBytes)) *
                      100
                  )}
                  % do diretório
                </span>
              )}
            </div>

            {indexing && diskStats.heaviestFiles.length === 0 ? (
              <div className="mt-4 space-y-3">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <div
                    key={idx}
                    className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse"
                  />
                ))}
              </div>
            ) : diskStats.heaviestFiles.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-center">
                <FileText className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-2" />
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Nenhum arquivo indexado para classificar por tamanho.
                </p>
              </div>
            ) : (
              <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-800/80 flex-1">
                {diskStats.heaviestFiles.map((file, idx) => {
                  const sharePct =
                    diskStats.totalBytes > 0
                      ? Math.round((file.size / diskStats.totalBytes) * 1000) / 10
                      : 0;
                  const barWidth = Math.max(
                    4,
                    Math.round((file.size / Math.max(1, heaviestMaxBytes)) * 100)
                  );
                  return (
                    <div
                      key={file.path}
                      className="group py-3 flex items-center gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 -mx-2 px-2 rounded-lg transition-colors"
                    >
                      <span className="w-6 text-xs font-mono font-semibold text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                        0{idx + 1}.
                      </span>

                      <FileTypeIcon
                        category={file.category}
                        extension={file.extension}
                        className="w-5 h-5 shrink-0"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onOpenEntry(file)}
                            className="text-sm font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 truncate text-left transition-colors"
                            title={`Abrir ${file.name}`}
                          >
                            {file.name}
                          </button>
                          <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap shrink-0">
                            {formatBytes(file.size)}
                          </span>
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="truncate">
                            {file.parentPath ? `${rootName}/${file.parentPath}` : rootName}
                            <span aria-hidden="true"> · </span>
                            {formatDate(file.lastModified)}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums whitespace-nowrap shrink-0">
                            {sharePct}%
                          </span>
                        </div>

                        <div className="mt-1.5 h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-600/80 dark:bg-blue-500/80"
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onNavigateToFolder(file.parentPath)}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
                          title="Ir para a pasta do arquivo"
                          aria-label={`Ir para a pasta de ${file.name}`}
                        >
                          <Folder className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenEntry(file)}
                          className="p-2 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 transition-colors"
                          title="Abrir arquivo"
                          aria-label={`Abrir ${file.name}`}
                        >
                          <ExternalLink className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Top directories quick strip */}
            {diskStats.topFolders.length > 1 && (
              <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800/80">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Maiores pastas no primeiro nível
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {diskStats.topFolders.map((folder) => (
                    <button
                      key={folder.path || '__root'}
                      type="button"
                      onClick={() => onNavigateToFolder(folder.path)}
                      className="text-left rounded-lg border border-slate-200/80 dark:border-slate-800 px-2.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                        {folder.name}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatBytes(folder.bytes)} · {folder.count}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Bottom Section: Recent Activity Timeline */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/40 p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800/80">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Timeline de atividades recentes
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Histórico cronológico de arquivos editados, abertos e notas de estudo salvas no HD
              </p>
            </div>

            {/* Interactive segmented filter */}
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 self-start sm:self-auto">
              {(
                [
                  { id: 'all', label: 'Todas' },
                  { id: 'edits', label: 'Edições no HD' },
                  { id: 'opened', label: 'Abertos' },
                  { id: 'notes', label: 'Estudos' },
                ] as { id: TimelineFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTimelineFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    timelineFilter === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {groupedTimeline.length === 0 ? (
            <div className="py-12 text-center">
              <Clock className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Nenhuma atividade encontrada para este filtro.
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                Abra, edite arquivos ou crie uma nota de estudo para acompanhar o histórico aqui.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-6">
              {groupedTimeline.map(({ bucket, items }) => (
                <div key={bucket}>
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                    {bucket}
                  </div>
                  <div className="relative pl-5 border-l border-slate-200 dark:border-slate-800 space-y-1">
                    {items.map((item) => {
                      const isClickable = Boolean(item.entry || item.noteId);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={!isClickable}
                          onClick={() => {
                            if (item.noteId) {
                              onOpenStudyNotes(item.noteId);
                            } else if (item.entry) {
                              onOpenEntry(item.entry);
                            }
                          }}
                          className={`relative w-full text-left flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-4 px-3 py-2.5 rounded-lg transition-colors ${
                            isClickable
                              ? 'hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer'
                              : 'cursor-default'
                          }`}
                        >
                          {/* Subtle timeline node */}
                          <span
                            className="absolute -left-[25px] top-4 w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600 ring-4 ring-white dark:ring-slate-950"
                            aria-hidden="true"
                          />

                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            {item.noteId ? (
                              <StickyNote className="w-4 h-4 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
                            ) : item.entry ? (
                              <FileTypeIcon
                                category={item.entry.category}
                                extension={item.entry.extension}
                                className="w-4 h-4 mt-0.5 shrink-0"
                              />
                            ) : (
                              <FileText className="w-4 h-4 mt-0.5 text-slate-400 shrink-0" />
                            )}

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {item.title}
                                </span>
                                <span className="text-xs text-slate-500 dark:text-slate-400">
                                  {item.actionLabel}
                                </span>
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {item.subtitle}
                                {item.detail ? ` · ${item.detail}` : ''}
                                {typeof item.size === 'number' && item.size > 0
                                  ? ` · ${formatBytes(item.size)}`
                                  : ''}
                              </div>
                            </div>
                          </div>

                          <span className="font-mono text-xs text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap shrink-0 pl-6 sm:pl-0">
                            {bucket === 'Hoje' || bucket === 'Ontem'
                              ? formatTimeOnly(item.timestamp)
                              : formatShortDay(item.timestamp)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
});
