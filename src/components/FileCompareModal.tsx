import { useEffect, useMemo, useState } from 'react';
import { GitCompareArrows, Loader2, X } from 'lucide-react';
import { readEntryAsText } from '../services/fileSystem';
import type { LocalEntry } from '../types/files';

interface SideBySideRow {
  type: 'same' | 'added' | 'removed';
  leftNum: number | null;
  leftText: string;
  rightNum: number | null;
  rightText: string;
}

function buildSideBySideDiff(leftRaw: string, rightRaw: string): SideBySideRow[] {
  const a = leftRaw.split('\n');
  const b = rightRaw.split('\n');
  const rows: SideBySideRow[] = [];

  if (a.length * b.length > 150_000) {
    const maxLen = Math.max(a.length, b.length);
    for (let i = 0; i < maxLen; i++) {
      if (a[i] === b[i]) {
        rows.push({
          type: 'same',
          leftNum: i + 1,
          leftText: a[i],
          rightNum: i + 1,
          rightText: b[i],
        });
      } else {
        if (i < a.length) {
          rows.push({
            type: 'removed',
            leftNum: i + 1,
            leftText: a[i],
            rightNum: null,
            rightText: '',
          });
        }
        if (i < b.length) {
          rows.push({
            type: 'added',
            leftNum: null,
            leftText: '',
            rightNum: i + 1,
            rightText: b[i],
          });
        }
      }
    }
    return rows;
  }

  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rows.push({
        type: 'same',
        leftNum: i + 1,
        leftText: a[i],
        rightNum: j + 1,
        rightText: b[j],
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({
        type: 'removed',
        leftNum: i + 1,
        leftText: a[i],
        rightNum: null,
        rightText: '',
      });
      i++;
    } else {
      rows.push({
        type: 'added',
        leftNum: null,
        leftText: '',
        rightNum: j + 1,
        rightText: b[j],
      });
      j++;
    }
  }
  while (i < m) {
    rows.push({
      type: 'removed',
      leftNum: i + 1,
      leftText: a[i],
      rightNum: null,
      rightText: '',
    });
    i++;
  }
  while (j < n) {
    rows.push({
      type: 'added',
      leftNum: null,
      leftText: '',
      rightNum: j + 1,
      rightText: b[j],
    });
    j++;
  }
  return rows;
}

interface FileCompareModalProps {
  leftEntry: LocalEntry;
  rightEntry: LocalEntry;
  onClose: () => void;
}

export function FileCompareModal({
  leftEntry,
  rightEntry,
  onClose,
}: FileCompareModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [leftText, setLeftText] = useState('');
  const [rightText, setRightText] = useState('');
  const [onlyDiffs, setOnlyDiffs] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadBoth() {
      setLoading(true);
      setError(null);
      try {
        const [l, r] = await Promise.all([
          readEntryAsText(leftEntry),
          readEntryAsText(rightEntry),
        ]);
        if (cancelled) return;
        setLeftText(l);
        setRightText(r);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Não foi possível ler os arquivos para comparação.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadBoth();
    return () => {
      cancelled = true;
    };
  }, [leftEntry, rightEntry]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows = useMemo(
    () => (loading ? [] : buildSideBySideDiff(leftText, rightText)),
    [leftText, loading, rightText]
  );

  const visibleRows = useMemo(
    () => (onlyDiffs ? rows.filter((r) => r.type !== 'same') : rows),
    [onlyDiffs, rows]
  );

  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const r of rows) {
      if (r.type === 'added') added++;
      else if (r.type === 'removed') removed++;
    }
    return { added, removed };
  }, [rows]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-slate-950"
      role="dialog"
      aria-modal="true"
      aria-label="Comparador de arquivos lado a lado"
    >
      <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <GitCompareArrows className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Comparando &ldquo;{leftEntry.name}&rdquo; × &ldquo;{rightEntry.name}&rdquo;
            </h2>
            {!loading && !error && (
              <div className="text-xs font-mono tabular-nums space-x-3">
                <span className="text-emerald-600 dark:text-emerald-400">
                  +{stats.added} no 2º arquivo
                </span>
                <span className="text-red-600 dark:text-red-400">
                  -{stats.removed} no 1º arquivo
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyDiffs}
              onChange={(e) => setOnlyDiffs(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Apenas diferenças</span>
          </label>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar comparador"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Column headers */}
      <div className="grid grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
        <div className="px-4 py-2 border-r border-slate-200 dark:border-slate-800 truncate font-mono">
          1: /{leftEntry.path}
        </div>
        <div className="px-4 py-2 truncate font-mono">
          2: /{rightEntry.path}
        </div>
      </div>

      {/* Diff content */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>Carregando arquivos para comparação...</span>
          </div>
        ) : error ? (
          <div className="p-8 text-center text-sm text-red-600 dark:text-red-400">
            {error}
          </div>
        ) : stats.added === 0 && stats.removed === 0 ? (
          <div className="p-12 text-center text-sm text-emerald-700 dark:text-emerald-400">
            Os dois arquivos possuem conteúdo textual idêntico.
          </div>
        ) : (
          <div className="font-mono text-xs leading-6 min-w-[700px]">
            {visibleRows.map((row, idx) => (
              <div
                key={idx}
                className="grid grid-cols-2 border-b border-slate-100/60 dark:border-slate-900"
              >
                <div
                  className={`flex px-2 border-r border-slate-200 dark:border-slate-800 ${
                    row.type === 'removed'
                      ? 'bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="w-10 text-right pr-2 text-slate-400 select-none tabular-nums shrink-0">
                    {row.leftNum ?? ''}
                  </span>
                  <span className="whitespace-pre-wrap break-all flex-1">
                    {row.leftText}
                  </span>
                </div>
                <div
                  className={`flex px-2 ${
                    row.type === 'added'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="w-10 text-right pr-2 text-slate-400 select-none tabular-nums shrink-0">
                    {row.rightNum ?? ''}
                  </span>
                  <span className="whitespace-pre-wrap break-all flex-1">
                    {row.rightText}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
