import { useMemo } from 'react';
import { ScanSearch } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { FileCategory, FilterCategory, LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

interface StorageUsageChartProps {
  indexedEntries: LocalEntry[];
  indexing: boolean;
  onSelectFilter: (filter: FilterCategory) => void;
  onOpenAnalyzer?: () => void;
}

interface StorageSlice {
  category: Exclude<FileCategory, 'folder'>;
  label: string;
  bytes: number;
  count: number;
  color: string;
  filterKey?: FilterCategory;
}

const CATEGORY_CONFIG: {
  category: Exclude<FileCategory, 'folder'>;
  label: string;
  color: string;
  filterKey?: FilterCategory;
}[] = [
  {
    category: 'document',
    label: 'Documentos',
    color: '#2563eb',
    filterKey: 'document',
  },
  {
    category: 'spreadsheet',
    label: 'Planilhas',
    color: '#059669',
    filterKey: 'spreadsheet',
  },
  {
    category: 'pdf',
    label: 'PDFs',
    color: '#dc2626',
    filterKey: 'pdf',
  },
  {
    category: 'text',
    label: 'Texto e código',
    color: '#4f46e5',
    filterKey: 'text',
  },
  {
    category: 'media',
    label: 'Imagens e mídia',
    color: '#d97706',
    filterKey: 'media',
  },
  {
    category: 'other',
    label: 'Outros',
    color: '#64748b',
  },
];

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: StorageSlice }>;
  totalBytes: number;
}

function StorageTooltip({ active, payload, totalBytes }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  const pct =
    totalBytes > 0 ? Math.round((item.bytes / totalBytes) * 1000) / 10 : 0;

  return (
    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 shadow-md text-xs">
      <div className="font-medium text-slate-900 dark:text-slate-100">
        {item.label}
      </div>
      <div className="text-slate-600 dark:text-slate-300 tabular-nums mt-0.5">
        {formatBytes(item.bytes)} · {pct}% · {item.count}{' '}
        {item.count === 1 ? 'arq.' : 'arqs.'}
      </div>
    </div>
  );
}

export function StorageUsageChart({
  indexedEntries,
  indexing,
  onSelectFilter,
  onOpenAnalyzer,
}: StorageUsageChartProps) {
  const { slices, totalBytes, totalFiles } = useMemo(() => {
    const totals = new Map<
      Exclude<FileCategory, 'folder'>,
      { bytes: number; count: number }
    >();
    let bytesSum = 0;
    let filesSum = 0;

    for (const entry of indexedEntries) {
      if (entry.kind !== 'file' || entry.category === 'folder') continue;
      const prev = totals.get(entry.category) ?? { bytes: 0, count: 0 };
      const size = Number.isFinite(entry.size) && entry.size > 0 ? entry.size : 0;
      prev.bytes += size;
      prev.count += 1;
      totals.set(entry.category, prev);
      bytesSum += size;
      filesSum += 1;
    }

    const built: StorageSlice[] = CATEGORY_CONFIG.map((cfg) => {
      const stat = totals.get(cfg.category) ?? { bytes: 0, count: 0 };
      return {
        category: cfg.category,
        label: cfg.label,
        bytes: stat.bytes,
        count: stat.count,
        color: cfg.color,
        filterKey: cfg.filterKey,
      };
    })
      .filter((s) => s.bytes > 0)
      .sort((a, b) => b.bytes - a.bytes);

    return { slices: built, totalBytes: bytesSum, totalFiles: filesSum };
  }, [indexedEntries]);

  return (
    <div className="px-4 py-3.5 border-t border-slate-200 dark:border-slate-800 shrink-0">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
          Uso de armazenamento
        </span>
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          {indexing && totalFiles === 0
            ? 'Calculando...'
            : formatBytes(totalBytes)}
        </span>
      </div>

      {indexing && slices.length === 0 ? (
        <div className="flex items-center justify-center h-[112px]">
          <div className="w-20 h-20 rounded-full border-8 border-slate-200 dark:border-slate-800 animate-pulse" />
        </div>
      ) : slices.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
          {totalFiles === 0
            ? 'Nenhum arquivo indexado nesta pasta.'
            : 'Arquivos com 0 B no diretório atual.'}
        </p>
      ) : (
        <>
          <div className="relative h-[116px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={slices}
                  dataKey="bytes"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  innerRadius={32}
                  outerRadius={50}
                  paddingAngle={slices.length > 1 ? 2 : 0}
                  stroke="none"
                  isAnimationActive={false}
                  onClick={(_, index) => {
                    const slice = slices[index];
                    if (slice?.filterKey) {
                      onSelectFilter(slice.filterKey);
                    }
                  }}
                >
                  {slices.map((slice) => (
                    <Cell
                      key={slice.category}
                      fill={slice.color}
                      className={slice.filterKey ? 'cursor-pointer' : ''}
                    />
                  ))}
                </Pie>
                <Tooltip
                  content={<StorageTooltip totalBytes={totalBytes} />}
                  wrapperStyle={{ zIndex: 40 }}
                />
              </PieChart>
            </ResponsiveContainer>
            {/* Center total readout */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[11px] font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums leading-tight">
                {formatBytes(totalBytes)}
              </span>
              <span className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                {totalFiles} {totalFiles === 1 ? 'arq.' : 'arqs.'}
              </span>
            </div>
          </div>

          {/* Compact interactive legend */}
          <div className="mt-2 space-y-1 max-h-24 overflow-y-auto">
            {slices.map((slice) => {
              const clickable = Boolean(slice.filterKey);
              return (
                <button
                  key={slice.category}
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    if (slice.filterKey) onSelectFilter(slice.filterKey);
                  }}
                  className={`w-full flex items-center justify-between gap-2 text-[11px] rounded px-1 py-0.5 transition-colors ${
                    clickable
                      ? 'hover:bg-slate-200/60 dark:hover:bg-slate-800/80 cursor-pointer'
                      : 'cursor-default'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0 text-slate-600 dark:text-slate-400">
                    <span
                      className="w-2 h-2 rounded-xs shrink-0"
                      style={{ backgroundColor: slice.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{slice.label}</span>
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {formatBytes(slice.bytes)}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {onOpenAnalyzer && totalFiles > 0 && (
        <button
          type="button"
          onClick={onOpenAnalyzer}
          className="mt-3 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <ScanSearch className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          <span>Analisar duplicados e espaço</span>
        </button>
      )}
    </div>
  );
}
