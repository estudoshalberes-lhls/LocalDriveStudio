import { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Columns2,
  GitCompareArrows,
  Image as ImageIcon,
  Loader2,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react';
import {
  readEntryAsArrayBuffer,
  readEntryAsText,
  readEntryFile,
} from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { formatBytes, isImageExtension } from '../utils/fileHelpers';

type CompareMode = 'text' | 'spreadsheet' | 'image';

const SPREADSHEET_EXTS = new Set(['xlsx', 'xls', 'ods', 'csv']);

function detectCompareMode(left: LocalEntry, right: LocalEntry): CompareMode {
  const lExt = left.extension.toLowerCase();
  const rExt = right.extension.toLowerCase();
  if (isImageExtension(lExt) && isImageExtension(rExt)) {
    return 'image';
  }
  if (
    (left.editorKind === 'spreadsheet' || SPREADSHEET_EXTS.has(lExt)) &&
    (right.editorKind === 'spreadsheet' || SPREADSHEET_EXTS.has(rExt))
  ) {
    return 'spreadsheet';
  }
  return 'text';
}

// --- Text Diff Helpers ---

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

// --- Spreadsheet Diff Helpers ---

interface CellDiffItem {
  cellRef: string;
  row: number;
  col: number;
  status: 'changed' | 'added' | 'removed' | 'same';
  leftVal: string;
  rightVal: string;
}

async function loadWorkbookForCompare(entry: LocalEntry): Promise<XLSX.WorkBook> {
  if (entry.extension.toLowerCase() === 'csv') {
    const text = await readEntryAsText(entry);
    return XLSX.read(text, { type: 'string' });
  }
  const buf = await readEntryAsArrayBuffer(entry);
  return XLSX.read(buf, { type: 'array' });
}

function formatSheetCell(cell: XLSX.CellObject | undefined): string {
  if (!cell) return '';
  if (cell.w !== undefined && cell.w !== '') return String(cell.w);
  if (cell.v !== undefined && cell.v !== null) return String(cell.v);
  if (cell.f) return `=${cell.f}`;
  return '';
}

function compareSheets(
  leftSheet: XLSX.WorkSheet | undefined,
  rightSheet: XLSX.WorkSheet | undefined
): CellDiffItem[] {
  const leftRange = leftSheet?.['!ref']
    ? XLSX.utils.decode_range(leftSheet['!ref'])
    : null;
  const rightRange = rightSheet?.['!ref']
    ? XLSX.utils.decode_range(rightSheet['!ref'])
    : null;

  if (!leftRange && !rightRange) return [];

  const minR = Math.min(leftRange?.s.r ?? 0, rightRange?.s.r ?? 0);
  const minC = Math.min(leftRange?.s.c ?? 0, rightRange?.s.c ?? 0);
  const maxR = Math.min(
    Math.max(leftRange?.e.r ?? 0, rightRange?.e.r ?? 0),
    2000
  );
  const maxC = Math.min(
    Math.max(leftRange?.e.c ?? 0, rightRange?.e.c ?? 0),
    100
  );

  const items: CellDiffItem[] = [];
  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      const lText = formatSheetCell(leftSheet?.[ref] as XLSX.CellObject | undefined);
      const rText = formatSheetCell(rightSheet?.[ref] as XLSX.CellObject | undefined);
      if (lText === '' && rText === '') continue;

      let status: CellDiffItem['status'] = 'same';
      if (lText !== rText) {
        if (lText === '') status = 'added';
        else if (rText === '') status = 'removed';
        else status = 'changed';
      }
      items.push({
        cellRef: ref,
        row: r + 1,
        col: c + 1,
        status,
        leftVal: lText,
        rightVal: rText,
      });
    }
  }
  return items;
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
  const mode = useMemo(
    () => detectCompareMode(leftEntry, rightEntry),
    [leftEntry, rightEntry]
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onlyDiffs, setOnlyDiffs] = useState(mode === 'spreadsheet');

  // Text state
  const [leftText, setLeftText] = useState('');
  const [rightText, setRightText] = useState('');

  // Spreadsheet state
  const [leftWb, setLeftWb] = useState<XLSX.WorkBook | null>(null);
  const [rightWb, setRightWb] = useState<XLSX.WorkBook | null>(null);
  const [activeSheetName, setActiveSheetName] = useState('');

  // Image state
  const [leftImgUrl, setLeftImgUrl] = useState<string | null>(null);
  const [rightImgUrl, setRightImgUrl] = useState<string | null>(null);
  const [leftImgDims, setLeftImgDims] = useState<{ w: number; h: number } | null>(null);
  const [rightImgDims, setRightImgDims] = useState<{ w: number; h: number } | null>(null);
  const [imageViewMode, setImageViewMode] = useState<'slider' | 'side-by-side'>('slider');
  const [sliderPct, setSliderPct] = useState(50);
  const sliderBoxRef = useRef<HTMLDivElement>(null);
  const draggingSliderRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let urlL: string | null = null;
    let urlR: string | null = null;

    async function loadBoth() {
      setLoading(true);
      setError(null);
      setLeftImgDims(null);
      setRightImgDims(null);
      try {
        if (mode === 'image') {
          const [lFile, rFile] = await Promise.all([
            readEntryFile(leftEntry),
            readEntryFile(rightEntry),
          ]);
          if (cancelled) return;
          urlL = URL.createObjectURL(lFile);
          urlR = URL.createObjectURL(rFile);
          setLeftImgUrl(urlL);
          setRightImgUrl(urlR);
        } else if (mode === 'spreadsheet') {
          const [wbL, wbR] = await Promise.all([
            loadWorkbookForCompare(leftEntry),
            loadWorkbookForCompare(rightEntry),
          ]);
          if (cancelled) return;
          setLeftWb(wbL);
          setRightWb(wbR);
          const firstSheet = wbL.SheetNames[0] || wbR.SheetNames[0] || '';
          setActiveSheetName(firstSheet);
        } else {
          const [l, r] = await Promise.all([
            readEntryAsText(leftEntry),
            readEntryAsText(rightEntry),
          ]);
          if (cancelled) return;
          setLeftText(l);
          setRightText(r);
        }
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
      if (urlL) URL.revokeObjectURL(urlL);
      if (urlR) URL.revokeObjectURL(urlR);
    };
  }, [leftEntry, mode, rightEntry]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (mode !== 'image') return;
    const handleMove = (e: PointerEvent) => {
      if (!draggingSliderRef.current || !sliderBoxRef.current) return;
      const rect = sliderBoxRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setSliderPct(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
    };
    const handleUp = () => {
      draggingSliderRef.current = false;
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [mode]);

  // Text computed diff
  const rows = useMemo(
    () =>
      loading || mode !== 'text'
        ? []
        : buildSideBySideDiff(leftText, rightText),
    [leftText, loading, mode, rightText]
  );

  const visibleRows = useMemo(
    () => (onlyDiffs ? rows.filter((r) => r.type !== 'same') : rows),
    [onlyDiffs, rows]
  );

  const textStats = useMemo(() => {
    let added = 0;
    let removed = 0;
    for (const r of rows) {
      if (r.type === 'added') added++;
      else if (r.type === 'removed') removed++;
    }
    return { added, removed };
  }, [rows]);

  // Spreadsheet computed diff
  const sheetNames = useMemo(() => {
    if (mode !== 'spreadsheet') return [];
    const set = new Set<string>([
      ...(leftWb?.SheetNames ?? []),
      ...(rightWb?.SheetNames ?? []),
    ]);
    return Array.from(set);
  }, [leftWb, mode, rightWb]);

  const cellDiffs = useMemo(() => {
    if (loading || mode !== 'spreadsheet' || !activeSheetName) return [];
    return compareSheets(
      leftWb?.Sheets[activeSheetName],
      rightWb?.Sheets[activeSheetName]
    );
  }, [activeSheetName, leftWb, loading, mode, rightWb]);

  const visibleCellDiffs = useMemo(
    () => (onlyDiffs ? cellDiffs.filter((c) => c.status !== 'same') : cellDiffs),
    [cellDiffs, onlyDiffs]
  );

  const sheetStats = useMemo(() => {
    let changed = 0;
    let added = 0;
    let removed = 0;
    for (const c of cellDiffs) {
      if (c.status === 'changed') changed++;
      else if (c.status === 'added') added++;
      else if (c.status === 'removed') removed++;
    }
    return { changed, added, removed };
  }, [cellDiffs]);

  const sizeDiffBytes = rightEntry.size - leftEntry.size;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-white dark:bg-slate-950"
      role="dialog"
      aria-modal="true"
      aria-label="Comparador de arquivos lado a lado"
    >
      <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {mode === 'image' ? (
            <ImageIcon className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
          ) : mode === 'spreadsheet' ? (
            <Table2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <GitCompareArrows className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Comparando &ldquo;{leftEntry.name}&rdquo; × &ldquo;{rightEntry.name}&rdquo;
            </h2>
            {!loading && !error && (
              <div className="text-xs font-mono tabular-nums flex flex-wrap items-center gap-3">
                {mode === 'text' && (
                  <>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      +{textStats.added} no 2º arquivo
                    </span>
                    <span className="text-red-600 dark:text-red-400">
                      -{textStats.removed} no 1º arquivo
                    </span>
                  </>
                )}
                {mode === 'spreadsheet' && (
                  <>
                    <span className="text-amber-600 dark:text-amber-400">
                      ~{sheetStats.changed} alteradas
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      +{sheetStats.added} no 2º
                    </span>
                    <span className="text-red-600 dark:text-red-400">
                      -{sheetStats.removed} removidas
                    </span>
                  </>
                )}
                {mode === 'image' && (
                  <span className="text-slate-500 dark:text-slate-400">
                    1º: {formatBytes(leftEntry.size)}
                    {leftImgDims ? ` (${leftImgDims.w}×${leftImgDims.h})` : ''} · 2º:{' '}
                    {formatBytes(rightEntry.size)}
                    {rightImgDims ? ` (${rightImgDims.w}×${rightImgDims.h})` : ''} · Δ{' '}
                    {sizeDiffBytes === 0
                      ? '0 B'
                      : `${sizeDiffBytes > 0 ? '+' : '-'}${formatBytes(Math.abs(sizeDiffBytes))}`}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {mode === 'image' ? (
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setImageViewMode('slider')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md ${
                  imageViewMode === 'slider'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Slider Antes/Depois</span>
              </button>
              <button
                type="button"
                onClick={() => setImageViewMode('side-by-side')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md ${
                  imageViewMode === 'side-by-side'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>Lado a lado</span>
              </button>
            </div>
          ) : (
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyDiffs}
                onChange={(e) => setOnlyDiffs(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Apenas diferenças</span>
            </label>
          )}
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

      {/* Sheet Tabs Bar in Spreadsheet Mode */}
      {mode === 'spreadsheet' && sheetNames.length > 0 && !loading && !error && (
        <div className="px-4 sm:px-6 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 flex items-center gap-1.5 overflow-x-auto shrink-0">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
            Aba:
          </span>
          {sheetNames.map((name) => {
            const active = name === activeSheetName;
            const inLeft = leftWb?.SheetNames.includes(name);
            const inRight = rightWb?.SheetNames.includes(name);
            return (
              <button
                key={name}
                type="button"
                onClick={() => setActiveSheetName(name)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  active
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {name}
                {(!inLeft || !inRight) && (
                  <span className="ml-1 text-[10px] opacity-75">
                    ({inLeft ? 'só 1º' : 'só 2º'})
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Column headers */}
      {mode !== 'image' && (
        <div className="grid grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
          <div className="px-4 py-2 border-r border-slate-200 dark:border-slate-800 truncate font-mono">
            1: /{leftEntry.path}
          </div>
          <div className="px-4 py-2 truncate font-mono">
            2: /{rightEntry.path}
          </div>
        </div>
      )}

      {/* Main Compare Content */}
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
        ) : mode === 'image' ? (
          imageViewMode === 'slider' && leftImgUrl && rightImgUrl ? (
            <div className="h-full flex flex-col items-center justify-center p-4 sm:p-8 gap-4 bg-slate-100/70 dark:bg-slate-950">
              <div
                ref={sliderBoxRef}
                onPointerDown={(e) => {
                  draggingSliderRef.current = true;
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (rect.width > 0) {
                    const pct = ((e.clientX - rect.left) / rect.width) * 100;
                    setSliderPct(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
                  }
                }}
                className="relative max-w-full max-h-[68vh] rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-900 overflow-hidden shadow-xl select-none cursor-ew-resize"
              >
                {/* Right (After) base layer */}
                <img
                  src={rightImgUrl}
                  alt={rightEntry.name}
                  draggable={false}
                  onLoad={(e) =>
                    setRightImgDims({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  className="block max-w-full max-h-[68vh] w-auto h-auto object-contain"
                />

                {/* Left (Before) clipped layer */}
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
                >
                  <img
                    src={leftImgUrl}
                    alt={leftEntry.name}
                    draggable={false}
                    onLoad={(e) =>
                      setLeftImgDims({
                        w: e.currentTarget.naturalWidth,
                        h: e.currentTarget.naturalHeight,
                      })
                    }
                    className="block w-full h-full object-contain"
                  />
                </div>

                {/* Vertical divider line + handle */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.6)] pointer-events-none"
                  style={{ left: `${sliderPct}%` }}
                >
                  <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white text-slate-900 shadow-lg border border-slate-300 flex items-center justify-center text-[11px] font-bold">
                    ↔
                  </div>
                </div>

                <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-md bg-slate-950/75 text-white text-[11px] font-medium">
                  1: {leftEntry.name}
                </div>
                <div className="pointer-events-none absolute top-3 right-3 px-2.5 py-1 rounded-md bg-slate-950/75 text-white text-[11px] font-medium">
                  2: {rightEntry.name}
                </div>
              </div>

              <div className="flex items-center gap-3 w-full max-w-md text-xs text-slate-600 dark:text-slate-300">
                <span className="font-mono tabular-nums">1º</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={0.5}
                  value={sliderPct}
                  onChange={(e) => setSliderPct(Number(e.target.value))}
                  aria-label="Posição da divisória antes e depois"
                  className="flex-1 accent-blue-600"
                />
                <span className="font-mono tabular-nums w-12 text-right">
                  {Math.round(sliderPct)}%
                </span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-6 h-full bg-slate-100/70 dark:bg-slate-950">
              {leftImgUrl && (
                <div className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                    1: /{leftEntry.path}
                  </div>
                  <div className="flex-1 p-4 flex items-center justify-center bg-slate-950/90">
                    <img
                      src={leftImgUrl}
                      alt={leftEntry.name}
                      className="max-w-full max-h-[64vh] object-contain"
                    />
                  </div>
                </div>
              )}
              {rightImgUrl && (
                <div className="flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                    2: /{rightEntry.path}
                  </div>
                  <div className="flex-1 p-4 flex items-center justify-center bg-slate-950/90">
                    <img
                      src={rightImgUrl}
                      alt={rightEntry.name}
                      className="max-w-full max-h-[64vh] object-contain"
                    />
                  </div>
                </div>
              )}
            </div>
          )
        ) : mode === 'spreadsheet' ? (
          sheetStats.changed === 0 &&
          sheetStats.added === 0 &&
          sheetStats.removed === 0 ? (
            <div className="p-12 text-center text-sm text-emerald-700 dark:text-emerald-400">
              A aba &ldquo;{activeSheetName}&rdquo; possui exatamente as mesmas células nas duas planilhas.
            </div>
          ) : (
            <div className="min-w-[640px]">
              <div className="grid grid-cols-[96px_1fr_1fr] border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <div className="px-3 py-2 border-r border-slate-200 dark:border-slate-800">
                  Célula
                </div>
                <div className="px-3 py-2 border-r border-slate-200 dark:border-slate-800">
                  Valor 1º arquivo
                </div>
                <div className="px-3 py-2">Valor 2º arquivo</div>
              </div>
              {visibleCellDiffs.map((item) => (
                <div
                  key={item.cellRef}
                  className="grid grid-cols-[96px_1fr_1fr] border-b border-slate-100 dark:border-slate-900 font-mono text-xs"
                >
                  <div className="px-3 py-2 border-r border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 tabular-nums font-semibold flex items-center justify-between">
                    <span>{item.cellRef}</span>
                    {item.status !== 'same' && (
                      <span
                        className={
                          item.status === 'changed'
                            ? 'text-amber-600 dark:text-amber-400'
                            : item.status === 'added'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {item.status === 'changed'
                          ? '~'
                          : item.status === 'added'
                            ? '+'
                            : '-'}
                      </span>
                    )}
                  </div>
                  <div
                    className={`px-3 py-2 border-r border-slate-200 dark:border-slate-800 break-all ${
                      item.status === 'removed' || item.status === 'changed'
                        ? 'bg-red-50/70 dark:bg-red-950/35 text-red-900 dark:text-red-200'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {item.leftVal || <span className="text-slate-400 italic">vazio</span>}
                  </div>
                  <div
                    className={`px-3 py-2 break-all ${
                      item.status === 'added' || item.status === 'changed'
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {item.rightVal || <span className="text-slate-400 italic">vazio</span>}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : textStats.added === 0 && textStats.removed === 0 ? (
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
