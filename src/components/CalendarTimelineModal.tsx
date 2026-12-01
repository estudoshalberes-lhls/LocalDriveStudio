import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  FolderOpen,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { FilterCategory, LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';
import { FileTypeIcon } from './FileTypeIcon';

interface CalendarTimelineModalProps {
  rootName: string;
  entries: LocalEntry[];
  canMutate: boolean;
  onClose: () => void;
  onOpenEntry: (entry: LocalEntry) => void;
  onNavigateFolder: (folderPath: string) => void;
  onDeleteEntry?: (entry: LocalEntry) => void;
}

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const CATEGORY_TABS: { id: FilterCategory; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'document', label: 'Documentos' },
  { id: 'spreadsheet', label: 'Planilhas' },
  { id: 'pdf', label: 'PDFs' },
  { id: 'text', label: 'Texto' },
  { id: 'media', label: 'Mídia' },
];

function toDayKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDayHeading(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function formatTimeOnly(ts: number): string {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

export function CalendarTimelineModal({
  rootName,
  entries,
  canMutate,
  onClose,
  onOpenEntry,
  onNavigateFolder,
  onDeleteEntry,
}: CalendarTimelineModalProps) {
  const fileEntries = useMemo(
    () =>
      entries
        .filter((e) => e.kind === 'file' && e.lastModified > 0)
        .sort((a, b) => b.lastModified - a.lastModified),
    [entries]
  );

  const initialAnchor = useMemo(() => {
    const latestTs = fileEntries[0]?.lastModified ?? Date.now();
    const d = new Date(latestTs);
    return { year: d.getFullYear(), month: d.getMonth() };
  }, [fileEntries]);

  const [viewYear, setViewYear] = useState(initialAnchor.year);
  const [viewMonth, setViewMonth] = useState(initialAnchor.month);
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(
    fileEntries[0] ? toDayKey(fileEntries[0].lastModified) : toDayKey(Date.now())
  );
  const [timelineScope, setTimelineScope] = useState<'day' | 'all'>('day');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<FilterCategory>('all');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return fileEntries.filter((e) => {
      if (categoryFilter !== 'all' && e.category !== categoryFilter) return false;
      if (
        q &&
        !e.name.toLowerCase().includes(q) &&
        !e.parentPath.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, fileEntries, searchQuery]);

  const filesByDay = useMemo(() => {
    const map = new Map<string, LocalEntry[]>();
    for (const item of filteredFiles) {
      const k = toDayKey(item.lastModified);
      const bucket = map.get(k);
      if (bucket) bucket.push(item);
      else map.set(k, [item]);
    }
    return map;
  }, [filteredFiles]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startWeekday = firstOfMonth.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

    const cells: {
      dayNum: number | null;
      dayKey: string | null;
      count: number;
    }[] = [];

    for (let i = 0; i < startWeekday; i++) {
      cells.push({ dayNum: null, dayKey: null, count: 0 });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({
        dayNum: d,
        dayKey: key,
        count: filesByDay.get(key)?.length ?? 0,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ dayNum: null, dayKey: null, count: 0 });
    }
    return cells;
  }, [filesByDay, viewMonth, viewYear]);

  const maxDayCountInMonth = useMemo(() => {
    let max = 0;
    for (const c of calendarCells) {
      if (c.count > max) max = c.count;
    }
    return Math.max(1, max);
  }, [calendarCells]);

  const monthTotalCount = useMemo(
    () => calendarCells.reduce((acc, c) => acc + c.count, 0),
    [calendarCells]
  );

  const activeDaysInMonth = useMemo(
    () => calendarCells.filter((c) => c.count > 0).length,
    [calendarCells]
  );

  const monthLabel = useMemo(() => {
    return new Intl.DateTimeFormat('pt-BR', {
      month: 'long',
      year: 'numeric',
    }).format(new Date(viewYear, viewMonth, 1));
  }, [viewMonth, viewYear]);

  const groupedTimeline = useMemo(() => {
    if (timelineScope === 'day' && selectedDayKey) {
      const list = filesByDay.get(selectedDayKey) ?? [];
      return list.length > 0 ? [{ dayKey: selectedDayKey, items: list }] : [];
    }
    const groups: { dayKey: string; items: LocalEntry[] }[] = [];
    const sortedKeys = Array.from(filesByDay.keys()).sort((a, b) =>
      b.localeCompare(a)
    );
    for (const k of sortedKeys.slice(0, 45)) {
      const items = filesByDay.get(k);
      if (items && items.length > 0) {
        groups.push({ dayKey: k, items });
      }
    }
    return groups;
  }, [filesByDay, selectedDayKey, timelineScope]);

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const todayKey = toDayKey(Date.now());

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-50 dark:bg-slate-950"
      role="dialog"
      aria-modal="true"
      aria-label="Calendário e linha do tempo de arquivos"
    >
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Calendar className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              Calendário e linha do tempo
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
              {rootName} · {filteredFiles.length} arquivos indexados por data de modificação
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-56 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar nome ou pasta..."
              className="w-full h-8 pl-8 pr-7 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                aria-label="Limpar busca"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            title="Fechar (Esc)"
            aria-label="Fechar calendário"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Category Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 shrink-0">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                categoryFilter === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setTimelineScope('day')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              timelineScope === 'day'
                ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            Dia selecionado
          </button>
          <button
            type="button"
            onClick={() => setTimelineScope('all')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              timelineScope === 'all'
                ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            Linha do tempo completa
          </button>
        </div>
      </div>

      {/* Main Split Workspace: Monthly Calendar Left + Daily Timeline Right */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
        {/* Monthly Calendar Grid */}
        <section className="lg:col-span-5 xl:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col overflow-y-auto">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-base font-semibold capitalize text-slate-900 dark:text-slate-100">
                {monthLabel}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {monthTotalCount} modificações em {activeDaysInMonth} dias ativos
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Mês anterior"
                aria-label="Mês anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  setViewYear(now.getFullYear());
                  setViewMonth(now.getMonth());
                  setSelectedDayKey(todayKey);
                  setTimelineScope('day');
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Hoje
              </button>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Próximo mês"
                aria-label="Próximo mês"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 mb-1.5">
            {WEEKDAYS.map((w) => (
              <div
                key={w}
                className="text-center text-[11px] font-medium text-slate-400 dark:text-slate-500 py-1"
              >
                {w}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {calendarCells.map((cell, idx) => {
              if (!cell.dayNum || !cell.dayKey) {
                return (
                  <div
                    key={`empty-${idx}`}
                    className="aspect-square rounded-xl bg-slate-50/60 dark:bg-slate-950/30"
                  />
                );
              }

              const isSelected =
                timelineScope === 'day' && selectedDayKey === cell.dayKey;
              const isToday = cell.dayKey === todayKey;
              const ratio = cell.count > 0 ? cell.count / maxDayCountInMonth : 0;
              const intensityClass =
                cell.count === 0
                  ? 'bg-slate-50 dark:bg-slate-950/50 border-slate-200/70 dark:border-slate-800/80 text-slate-500 dark:text-slate-400'
                  : ratio > 0.65
                    ? 'bg-blue-600/15 dark:bg-blue-500/25 border-blue-400/70 dark:border-blue-600/70 text-slate-900 dark:text-slate-100'
                    : ratio > 0.25
                      ? 'bg-blue-500/10 dark:bg-blue-500/15 border-blue-300/70 dark:border-blue-700/60 text-slate-900 dark:text-slate-100'
                      : 'bg-blue-50/70 dark:bg-blue-950/35 border-blue-200/80 dark:border-blue-900/60 text-slate-800 dark:text-slate-200';

              return (
                <button
                  key={cell.dayKey}
                  type="button"
                  onClick={() => {
                    setSelectedDayKey(cell.dayKey);
                    setTimelineScope('day');
                  }}
                  className={`aspect-square rounded-xl border p-1.5 flex flex-col items-start justify-between transition-all text-left ${intensityClass} ${
                    isSelected
                      ? 'ring-2 ring-blue-600 dark:ring-blue-400 border-blue-600 dark:border-blue-400'
                      : 'hover:border-blue-400 dark:hover:border-blue-500'
                  }`}
                >
                  <span
                    className={`text-xs font-semibold tabular-nums ${
                      isToday
                        ? 'text-blue-600 dark:text-blue-400 underline underline-offset-2'
                        : ''
                    }`}
                  >
                    {cell.dayNum}
                  </span>
                  {cell.count > 0 ? (
                    <div className="w-full space-y-1">
                      <div className="text-[11px] font-mono font-semibold tabular-nums text-blue-700 dark:text-blue-300">
                        {cell.count}
                      </div>
                      <div className="h-1 w-full rounded-full bg-slate-200/70 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-blue-600 dark:bg-blue-400"
                          style={{
                            width: `${Math.max(18, Math.round(ratio * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ) : (
                    <span className="text-[10px] text-slate-300 dark:text-slate-700">
                      —
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Quick Jump to Active Months */}
          <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
              Dias mais ativos recentemente
            </p>
            <div className="space-y-1">
              {Array.from(filesByDay.entries())
                .sort((a, b) => b[0].localeCompare(a[0]))
                .slice(0, 5)
                .map(([dayKey, list]) => (
                  <button
                    key={dayKey}
                    type="button"
                    onClick={() => {
                      const [y, m] = dayKey.split('-').map(Number);
                      if (y && m) {
                        setViewYear(y);
                        setViewMonth(m - 1);
                      }
                      setSelectedDayKey(dayKey);
                      setTimelineScope('day');
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                      timelineScope === 'day' && selectedDayKey === dayKey
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="capitalize truncate">
                      {formatDayHeading(dayKey)}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] shrink-0">
                      {list.length} {list.length === 1 ? 'arquivo' : 'arquivos'}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </section>

        {/* Daily Chronological Timeline */}
        <section className="lg:col-span-7 xl:col-span-7 p-5 overflow-y-auto space-y-5">
          {groupedTimeline.length === 0 ? (
            <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center px-6">
              <Clock className="w-9 h-9 text-slate-300 dark:text-slate-700 mb-3" />
              <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {timelineScope === 'day' && selectedDayKey
                  ? 'Nenhum arquivo modificado neste dia'
                  : 'Nenhum arquivo encontrado para este filtro'}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                Clique em outro dia destacado no calendário ou alterne para a
                linha do tempo completa para ver todos os dias registrados.
              </p>
              {timelineScope === 'day' && (
                <button
                  type="button"
                  onClick={() => setTimelineScope('all')}
                  className="mt-4 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium transition-colors"
                >
                  Ver todos os dias
                </button>
              )}
            </div>
          ) : (
            groupedTimeline.map((group) => (
              <div key={group.dayKey} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                  <h4 className="text-xs sm:text-sm font-semibold capitalize text-slate-800 dark:text-slate-200">
                    {formatDayHeading(group.dayKey)}
                  </h4>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {group.items.length}{' '}
                    {group.items.length === 1 ? 'arquivo' : 'arquivos'}
                  </span>
                </div>

                <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  {group.items.map((item) => (
                    <div
                      key={item.path}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenEntry(item);
                        }}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <span className="text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0 w-11">
                          {formatTimeOnly(item.lastModified)}
                        </span>
                        <FileTypeIcon
                          category={item.category}
                          extension={item.extension}
                          className="w-5 h-5 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                            <span className="truncate">
                              {item.parentPath || rootName}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="shrink-0">
                              {formatBytes(item.size)}
                            </span>
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateFolder(item.parentPath);
                          }}
                          className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700 transition-colors"
                          title={`Abrir pasta "${item.parentPath || rootName}"`}
                          aria-label={`Ir para pasta de ${item.name}`}
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                        {canMutate && onDeleteEntry && (
                          <button
                            type="button"
                            onClick={() => onDeleteEntry(item)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                            title="Excluir arquivo"
                            aria-label={`Excluir ${item.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
