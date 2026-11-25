import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as XLSX from 'xlsx';
import {
  Columns3,
  Pin,
  Plus,
  Rows3,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { readEntryAsArrayBuffer, readEntryAsText } from '../../services/fileSystem';
import type { BaseEditorProps, EditorHandle } from './types';

interface SheetData {
  name: string;
  rows: string[][];
}

function getColumnLabel(index: number): string {
  let label = '';
  let n = index;
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

function parseColumnIndex(letters: string): number {
  let result = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    result = result * 26 + (upper.charCodeAt(i) - 64);
  }
  return result - 1;
}

function parseCellRef(token: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(token.trim());
  if (!m) return null;
  const col = parseColumnIndex(m[1]);
  const row = parseInt(m[2], 10) - 1;
  if (col < 0 || row < 0) return null;
  return { row, col };
}

function parseNumericValue(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Support Brazilian comma decimals if there's no dot, e.g. "12,50"
  const normalized =
    trimmed.includes(',') && !trimmed.includes('.')
      ? trimmed.replace(',', '.')
      : trimmed;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

// --- Deterministic, Zero-Eval Formula Engine ---

function evaluateFormulaCell(
  rows: string[][],
  rowIdx: number,
  colIdx: number,
  visited = new Set<string>()
): string {
  const raw = rows[rowIdx]?.[colIdx] ?? '';
  if (!raw.startsWith('=')) return raw;

  const key = `${rowIdx}:${colIdx}`;
  if (visited.has(key)) return '#CICLO!';
  const nextVisited = new Set(visited);
  nextVisited.add(key);

  const expr = raw.slice(1).trim();
  if (!expr) return '';

  try {
    const val = evalExpression(expr, rows, nextVisited);
    if (!Number.isFinite(val)) return '#DIV/0!';
    const rounded = Math.round(val * 1e10) / 1e10;
    return String(rounded);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('#')) {
      return err.message;
    }
    return '#ERRO!';
  }
}

function getCellNumeric(
  rows: string[][],
  row: number,
  col: number,
  visited: Set<string>
): number {
  const raw = rows[row]?.[col] ?? '';
  if (!raw.trim()) return 0;
  const resolved = raw.startsWith('=')
    ? evaluateFormulaCell(rows, row, col, visited)
    : raw;
  if (resolved.startsWith('#')) {
    throw new Error(resolved);
  }
  const num = parseNumericValue(resolved);
  return num ?? 0;
}

function collectRangeNumbers(
  argsStr: string,
  rows: string[][],
  visited: Set<string>
): number[] {
  const values: number[] = [];
  // Split arguments by semicolon or comma (outside nested parens)
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < argsStr.length; i++) {
    const ch = argsStr[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if ((ch === ';' || ch === ',') && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());

  for (const part of parts) {
    if (!part) continue;
    if (part.includes(':')) {
      const [startStr, endStr] = part.split(':');
      const start = parseCellRef(startStr);
      const end = parseCellRef(endStr);
      if (!start || !end) throw new Error('#REF!');
      const rMin = Math.min(start.row, end.row);
      const rMax = Math.max(start.row, end.row);
      const cMin = Math.min(start.col, end.col);
      const cMax = Math.max(start.col, end.col);
      for (let r = rMin; r <= rMax; r++) {
        for (let c = cMin; c <= cMax; c++) {
          const cellRaw = rows[r]?.[c] ?? '';
          if (!cellRaw.trim()) continue;
          const resolved = cellRaw.startsWith('=')
            ? evaluateFormulaCell(rows, r, c, visited)
            : cellRaw;
          if (resolved.startsWith('#')) throw new Error(resolved);
          const n = parseNumericValue(resolved);
          if (n !== null) values.push(n);
        }
      }
    } else {
      const ref = parseCellRef(part);
      if (ref) {
        const cellRaw = rows[ref.row]?.[ref.col] ?? '';
        if (!cellRaw.trim()) continue;
        const resolved = cellRaw.startsWith('=')
          ? evaluateFormulaCell(rows, ref.row, ref.col, visited)
          : cellRaw;
        if (resolved.startsWith('#')) throw new Error(resolved);
        const n = parseNumericValue(resolved);
        if (n !== null) values.push(n);
      } else {
        const val = evalExpression(part, rows, visited);
        if (Number.isFinite(val)) values.push(val);
      }
    }
  }
  return values;
}

function evalFunctionCall(
  fnName: string,
  argsStr: string,
  rows: string[][],
  visited: Set<string>
): number {
  const normalized = fnName
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const nums = collectRangeNumbers(argsStr, rows, visited);

  switch (normalized) {
    case 'SOMA':
    case 'SUM':
      return nums.reduce((acc, v) => acc + v, 0);
    case 'MEDIA':
    case 'AVERAGE':
    case 'AVG':
      if (nums.length === 0) throw new Error('#DIV/0!');
      return nums.reduce((acc, v) => acc + v, 0) / nums.length;
    case 'MIN':
      if (nums.length === 0) return 0;
      return Math.min(...nums);
    case 'MAX':
      if (nums.length === 0) return 0;
      return Math.max(...nums);
    case 'CONT.NUM':
    case 'CONTNUM':
    case 'COUNT':
      return nums.length;
    default:
      throw new Error('#NOME?');
  }
}

function evalExpression(
  input: string,
  rows: string[][],
  visited: Set<string>
): number {
  let pos = 0;
  const len = input.length;

  const skipSpaces = () => {
    while (pos < len && /\s/.test(input[pos])) pos++;
  };

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (true) {
      skipSpaces();
      if (pos < len && (input[pos] === '+' || input[pos] === '-')) {
        const op = input[pos++];
        const right = parseMulDiv();
        left = op === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parseUnary();
    while (true) {
      skipSpaces();
      if (pos < len && (input[pos] === '*' || input[pos] === '/')) {
        const op = input[pos++];
        const right = parseUnary();
        if (op === '/') {
          if (right === 0) throw new Error('#DIV/0!');
          left = left / right;
        } else {
          left = left * right;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): number => {
    skipSpaces();
    if (pos < len && input[pos] === '+') {
      pos++;
      return parseUnary();
    }
    if (pos < len && input[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    skipSpaces();
    if (pos >= len) throw new Error('#ERRO!');

    if (input[pos] === '(') {
      pos++;
      const val = parseAddSub();
      skipSpaces();
      if (input[pos] !== ')') throw new Error('#ERRO!');
      pos++;
      return val;
    }

    // Number literal
    const numMatch = /^\d+(?:[.,]\d+)?/.exec(input.slice(pos));
    if (numMatch) {
      pos += numMatch[0].length;
      return Number(numMatch[0].replace(',', '.'));
    }

    // Function name or cell reference (supports accents like MÉDIA, MÍN, MÁX, CONT.NÚM)
    const idMatch = /^\$?[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9.$_]*/.exec(input.slice(pos));
    if (idMatch) {
      const ident = idMatch[0];
      pos += ident.length;
      skipSpaces();
      if (pos < len && input[pos] === '(') {
        // Capture balanced argument string
        pos++;
        let depth = 1;
        const start = pos;
        while (pos < len && depth > 0) {
          if (input[pos] === '(') depth++;
          else if (input[pos] === ')') depth--;
          if (depth > 0) pos++;
        }
        if (depth !== 0) throw new Error('#ERRO!');
        const argsStr = input.slice(start, pos);
        pos++; // consume closing ')'
        return evalFunctionCall(ident, argsStr, rows, visited);
      }

      const ref = parseCellRef(ident);
      if (ref) {
        return getCellNumeric(rows, ref.row, ref.col, visited);
      }
      throw new Error('#NOME?');
    }

    throw new Error('#ERRO!');
  };

  const result = parseAddSub();
  skipSpaces();
  if (pos < len) throw new Error('#ERRO!');
  return result;
}

// --- CSV Delimiter helpers ---

function detectCsvDelimiter(text: string): ',' | ';' {
  const firstLines = text.split(/\r?\n/).slice(0, 5).join('\n');
  const semicolons = (firstLines.match(/;/g) || []).length;
  const commas = (firstLines.match(/,/g) || []).length;
  return semicolons > commas ? ';' : ',';
}

function parseCsvWithDelimiter(text: string, delimiter: ',' | ';'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function serializeCsvWithDelimiter(rows: string[][], delimiter: ',' | ';'): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const needsQuote =
            cell.includes(delimiter) ||
            cell.includes('"') ||
            cell.includes('\n') ||
            cell.includes('\r');
          if (!needsQuote) return cell;
          return `"${cell.replace(/"/g, '""')}"`;
        })
        .join(delimiter)
    )
    .join('\r\n');
}

function normalizeGrid(rawRows: unknown[][]): string[][] {
  const minRows = Math.max(rawRows.length, 20);
  let maxCols = 8;
  for (const row of rawRows) {
    if (Array.isArray(row) && row.length > maxCols) {
      maxCols = row.length;
    }
  }

  const normalized: string[][] = [];
  for (let r = 0; r < minRows; r++) {
    const sourceRow = Array.isArray(rawRows[r]) ? rawRows[r] : [];
    const targetRow: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      const val = sourceRow[c];
      targetRow.push(val === null || val === undefined ? '' : String(val));
    }
    normalized.push(targetRow);
  }
  return normalized;
}

function trimEmptyEdges(rows: string[][]): string[][] {
  let lastRow = -1;
  let lastCol = -1;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (rows[r][c].trim() !== '') {
        if (r > lastRow) lastRow = r;
        if (c > lastCol) lastCol = c;
      }
    }
  }
  if (lastRow === -1 || lastCol === -1) return [['']];
  return rows.slice(0, lastRow + 1).map((r) => r.slice(0, lastCol + 1));
}

export const SheetEditor = forwardRef<EditorHandle, BaseEditorProps>(
  function SheetEditor({ entry, onDirtyChange, onError }, ref) {
    const [sheets, setSheets] = useState<SheetData[]>([]);
    const [activeSheetIdx, setActiveSheetIdx] = useState(0);
    const [selectedCell, setSelectedCell] = useState<{ row: number; col: number }>({
      row: 0,
      col: 0,
    });
    const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(
      null
    );
    const [loading, setLoading] = useState(true);
    const [searchFilter, setSearchFilter] = useState('');
    const [freezeFirstRow, setFreezeFirstRow] = useState(true);
    const [csvDelimiter, setCsvDelimiter] = useState<',' | ';'>(',');
    const [colWidths, setColWidths] = useState<Record<number, number>>({});

    const resizingRef = useRef<{
      colIdx: number;
      startX: number;
      startWidth: number;
    } | null>(null);

    const isCsv = entry.extension.toLowerCase() === 'csv';

    useEffect(() => {
      let cancelled = false;

      async function loadSpreadsheet() {
        setLoading(true);
        try {
          if (isCsv) {
            const text = await readEntryAsText(entry);
            if (cancelled) return;
            const detected = detectCsvDelimiter(text);
            setCsvDelimiter(detected);
            const rawRows = parseCsvWithDelimiter(text, detected);
            setSheets([{ name: 'CSV', rows: normalizeGrid(rawRows) }]);
          } else {
            const buffer = await readEntryAsArrayBuffer(entry);
            if (cancelled) return;
            const workbook = XLSX.read(buffer, {
              type: 'array',
              cellHTML: false,
            });
            const parsedSheets: SheetData[] = workbook.SheetNames.map((name) => {
              const sheet = workbook.Sheets[name];
              // Preserve formula strings prefixed with '=' when present
              const rangeRef = sheet['!ref'];
              if (!rangeRef) {
                return { name, rows: normalizeGrid([]) };
              }
              const range = XLSX.utils.decode_range(rangeRef);
              const rawRows: string[][] = [];
              for (let r = range.s.r; r <= range.e.r; r++) {
                const rowVals: string[] = [];
                for (let c = range.s.c; c <= range.e.c; c++) {
                  const addr = XLSX.utils.encode_cell({ r, c });
                  const cell = sheet[addr];
                  if (!cell) {
                    rowVals.push('');
                  } else if (cell.f) {
                    rowVals.push(`=${cell.f}`);
                  } else if (cell.v !== undefined && cell.v !== null) {
                    rowVals.push(String(cell.v));
                  } else {
                    rowVals.push('');
                  }
                }
                rawRows.push(rowVals);
              }
              return { name, rows: normalizeGrid(rawRows) };
            });

            if (parsedSheets.length === 0) {
              parsedSheets.push({ name: 'Planilha1', rows: normalizeGrid([]) });
            }
            setSheets(parsedSheets);
          }
          setActiveSheetIdx(0);
          setSelectedCell({ row: 0, col: 0 });
          setEditingCell(null);
          onDirtyChange(false);
        } catch (err) {
          if (!cancelled) {
            onError(
              err instanceof Error
                ? `Erro ao abrir planilha: ${err.message}`
                : 'Não foi possível decodificar a planilha.'
            );
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      void loadSpreadsheet();
      return () => {
        cancelled = true;
      };
    }, [entry, isCsv, onDirtyChange, onError]);

    // Handle column width pointer resizing
    useEffect(() => {
      const handleMove = (e: PointerEvent) => {
        if (!resizingRef.current) return;
        const { colIdx, startX, startWidth } = resizingRef.current;
        const nextWidth = Math.max(72, Math.min(480, startWidth + (e.clientX - startX)));
        setColWidths((prev) => ({ ...prev, [colIdx]: nextWidth }));
      };
      const handleUp = () => {
        resizingRef.current = null;
      };
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      return () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };
    }, []);

    const activeSheet = sheets[activeSheetIdx] ?? null;

    // Precompute evaluated display values for the active sheet
    const evaluatedGrid = useMemo<string[][]>(() => {
      if (!activeSheet) return [];
      return activeSheet.rows.map((row, rIdx) =>
        row.map((cell, cIdx) =>
          cell.startsWith('=')
            ? evaluateFormulaCell(activeSheet.rows, rIdx, cIdx)
            : cell
        )
      );
    }, [activeSheet]);

    const updateCell = useCallback(
      (rowIdx: number, colIdx: number, value: string) => {
        setSheets((prev) =>
          prev.map((sheet, idx) => {
            if (idx !== activeSheetIdx) return sheet;
            const nextRows = sheet.rows.map((r, rI) =>
              rI === rowIdx
                ? r.map((cell, cI) => (cI === colIdx ? value : cell))
                : r
            );
            return { ...sheet, rows: nextRows };
          })
        );
        onDirtyChange(true);
      },
      [activeSheetIdx, onDirtyChange]
    );

    const addRow = () => {
      setSheets((prev) =>
        prev.map((sheet, idx) => {
          if (idx !== activeSheetIdx) return sheet;
          const colCount = sheet.rows[0]?.length ?? 8;
          return {
            ...sheet,
            rows: [...sheet.rows, Array(colCount).fill('')],
          };
        })
      );
      onDirtyChange(true);
    };

    const removeSelectedRow = () => {
      if (!activeSheet || activeSheet.rows.length <= 1) return;
      setSheets((prev) =>
        prev.map((sheet, idx) => {
          if (idx !== activeSheetIdx) return sheet;
          const nextRows = sheet.rows.filter((_, rI) => rI !== selectedCell.row);
          return { ...sheet, rows: nextRows };
        })
      );
      setSelectedCell((prev) => ({
        ...prev,
        row: Math.max(0, prev.row - 1),
      }));
      onDirtyChange(true);
    };

    const addColumn = () => {
      setSheets((prev) =>
        prev.map((sheet, idx) => {
          if (idx !== activeSheetIdx) return sheet;
          return {
            ...sheet,
            rows: sheet.rows.map((r) => [...r, '']),
          };
        })
      );
      onDirtyChange(true);
    };

    const removeSelectedColumn = () => {
      if (!activeSheet || (activeSheet.rows[0]?.length ?? 0) <= 1) return;
      setSheets((prev) =>
        prev.map((sheet, idx) => {
          if (idx !== activeSheetIdx) return sheet;
          return {
            ...sheet,
            rows: sheet.rows.map((r) =>
              r.filter((_, cI) => cI !== selectedCell.col)
            ),
          };
        })
      );
      setSelectedCell((prev) => ({
        ...prev,
        col: Math.max(0, prev.col - 1),
      }));
      onDirtyChange(true);
    };

    const addNewTab = () => {
      if (isCsv) return;
      const newIdx = sheets.length + 1;
      const name = `Planilha${newIdx}`;
      setSheets((prev) => [...prev, { name, rows: normalizeGrid([]) }]);
      setActiveSheetIdx(sheets.length);
      setSelectedCell({ row: 0, col: 0 });
      onDirtyChange(true);
    };

    const deleteTab = (idxToRemove: number) => {
      if (isCsv || sheets.length <= 1) return;
      setSheets((prev) => prev.filter((_, i) => i !== idxToRemove));
      setActiveSheetIdx((curr) =>
        curr >= idxToRemove ? Math.max(0, curr - 1) : curr
      );
      onDirtyChange(true);
    };

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          if (isCsv) {
            const trimmed = trimEmptyEdges(sheets[0]?.rows ?? [['']]);
            // Export evaluated values for CSV
            const evalRows = trimmed.map((row, rI) =>
              row.map((val, cI) =>
                val.startsWith('=')
                  ? evaluateFormulaCell(sheets[0]?.rows ?? [['']], rI, cI)
                  : val
              )
            );
            return serializeCsvWithDelimiter(evalRows, csvDelimiter);
          }

          const wb = XLSX.utils.book_new();
          for (const sheet of sheets) {
            const trimmed = trimEmptyEdges(sheet.rows);
            const ws: XLSX.WorkSheet = {};
            const rowCount = trimmed.length;
            const colCount = Math.max(...trimmed.map((r) => r.length), 1);

            for (let r = 0; r < rowCount; r++) {
              for (let c = 0; c < trimmed[r].length; c++) {
                const raw = trimmed[r][c];
                if (!raw) continue;
                const addr = XLSX.utils.encode_cell({ r, c });
                if (raw.startsWith('=')) {
                  const computed = evaluateFormulaCell(sheet.rows, r, c);
                  const numVal = parseNumericValue(computed);
                  ws[addr] =
                    numVal !== null
                      ? { t: 'n', f: raw.slice(1), v: numVal }
                      : { t: 's', f: raw.slice(1), v: computed };
                } else {
                  const numVal = parseNumericValue(raw);
                  ws[addr] =
                    numVal !== null && !raw.includes(',')
                      ? { t: 'n', v: numVal }
                      : { t: 's', v: raw };
                }
              }
            }
            ws['!ref'] = XLSX.utils.encode_range({
              s: { r: 0, c: 0 },
              e: { r: Math.max(0, rowCount - 1), c: Math.max(0, colCount - 1) },
            });
            XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
          }

          const ext = entry.extension.toLowerCase();
          const bookType: XLSX.BookType = ext === 'xls' ? 'biff8' : 'xlsx';
          const out = XLSX.write(wb, { bookType, type: 'array' });
          return new Uint8Array(out);
        },
      }),
      [csvDelimiter, entry.extension, isCsv, sheets]
    );

    const activeCellRaw =
      activeSheet?.rows[selectedCell.row]?.[selectedCell.col] ?? '';
    const activeCellEvaluated =
      evaluatedGrid[selectedCell.row]?.[selectedCell.col] ?? '';
    const activeCellAddress = `${getColumnLabel(selectedCell.col)}${selectedCell.row + 1}`;
    const colCount = activeSheet?.rows[0]?.length ?? 0;

    const visibleRowIndices = useMemo(() => {
      if (!activeSheet) return [];
      const q = searchFilter.trim().toLowerCase();
      if (!q) return activeSheet.rows.map((_, idx) => idx);
      return activeSheet.rows
        .map((row, idx) => ({ row, idx }))
        .filter(
          ({ row, idx }) =>
            row.some((cell) => cell.toLowerCase().includes(q)) ||
            (evaluatedGrid[idx] ?? []).some((cell) =>
              cell.toLowerCase().includes(q)
            )
        )
        .map(({ idx }) => idx);
    }, [activeSheet, evaluatedGrid, searchFilter]);

    if (loading) {
      return (
        <div className="flex flex-col h-full p-6 gap-3 animate-pulse">
          <div className="h-9 bg-slate-200 dark:bg-slate-800 rounded-md w-full" />
          <div className="flex-1 bg-slate-100 dark:bg-slate-800/50 rounded-md" />
        </div>
      );
    }

    return (
      <div className="flex flex-col h-full bg-white dark:bg-slate-900">
        {/* Sheet Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={addRow}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <Rows3 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>+ Linha</span>
            </button>
            <button
              type="button"
              onClick={addColumn}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <Columns3 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>+ Coluna</span>
            </button>
            <button
              type="button"
              onClick={removeSelectedRow}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap"
              title={`Remover linha ${selectedCell.row + 1}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Linha {selectedCell.row + 1}</span>
            </button>
            <button
              type="button"
              onClick={removeSelectedColumn}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap"
              title={`Remover coluna ${getColumnLabel(selectedCell.col)}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Col {getColumnLabel(selectedCell.col)}</span>
            </button>

            <button
              type="button"
              onClick={() => setFreezeFirstRow((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                freezeFirstRow
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
              title="Congelar primeira linha ao rolar"
            >
              <Pin className="w-3.5 h-3.5" />
              <span>Congelar 1ª linha</span>
            </button>

            {isCsv && (
              <div className="inline-flex items-center gap-1 ml-1 text-xs text-slate-500 dark:text-slate-400">
                <span>Separador:</span>
                <div className="flex items-center rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setCsvDelimiter(',');
                      onDirtyChange(true);
                    }}
                    className={`px-2 py-1 font-mono text-xs ${
                      csvDelimiter === ','
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    ,
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCsvDelimiter(';');
                      onDirtyChange(true);
                    }}
                    className={`px-2 py-1 font-mono text-xs ${
                      csvDelimiter === ';'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    ;
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="relative w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Filtrar linhas..."
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {searchFilter && (
              <button
                type="button"
                onClick={() => setSearchFilter('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Formula Bar */}
        <div className="flex items-center gap-2 px-4 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="w-16 text-center font-mono text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 py-1 rounded border border-slate-200 dark:border-slate-700 tabular-nums shrink-0">
            {activeCellAddress}
          </div>
          <span className="text-xs font-mono text-slate-400 select-none shrink-0">
            fx
          </span>
          <input
            type="text"
            value={activeCellRaw}
            onChange={(e) =>
              updateCell(selectedCell.row, selectedCell.col, e.target.value)
            }
            placeholder="Valor ou fórmula (=SOMA(A1:A10), =MÉDIA(B1:B5), =MÍN, =MÁX, =CONT.NÚM)..."
            className="flex-1 px-2.5 py-1 text-xs font-mono bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none focus:bg-slate-50 dark:focus:bg-slate-800/60 rounded"
          />
          {activeCellRaw.startsWith('=') && (
            <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap shrink-0">
              = {activeCellEvaluated}
            </span>
          )}
        </div>

        {/* Spreadsheet Grid */}
        <div className="flex-1 overflow-auto relative">
          <table className="border-collapse table-fixed">
            <thead className="sticky top-0 z-20">
              <tr>
                <th className="w-12 h-8 bg-slate-100 dark:bg-slate-800 border-b border-r border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-400 select-none sticky left-0 z-30" />
                {Array.from({ length: colCount }).map((_, cIdx) => {
                  const width = colWidths[cIdx] ?? 136;
                  return (
                    <th
                      key={cIdx}
                      style={{ width: `${width}px`, minWidth: `${width}px` }}
                      className={`relative h-8 px-2 text-xs font-mono font-semibold border-b border-r border-slate-200 dark:border-slate-700 select-none ${
                        selectedCell.col === cIdx
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {getColumnLabel(cIdx)}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          resizingRef.current = {
                            colIdx: cIdx,
                            startX: e.clientX,
                            startWidth: width,
                          };
                        }}
                        className="absolute top-0 right-0 w-1.5 h-full cursor-col-resize hover:bg-blue-500/60"
                        title="Arraste para redimensionar coluna"
                      />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visibleRowIndices.map((rIdx) => {
                const row = activeSheet!.rows[rIdx];
                const isFrozenRow = freezeFirstRow && rIdx === 0;
                return (
                  <tr
                    key={rIdx}
                    className={
                      isFrozenRow ? 'sticky top-8 z-10 shadow-xs' : undefined
                    }
                  >
                    <td
                      className={`w-12 h-8 text-center text-xs font-mono tabular-nums border-b border-r border-slate-200 dark:border-slate-700 select-none sticky left-0 z-10 ${
                        selectedCell.row === rIdx
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                          : isFrozenRow
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold'
                            : 'bg-slate-50 dark:bg-slate-900 text-slate-400'
                      }`}
                    >
                      {rIdx + 1}
                    </td>
                    {row.map((cellVal, cIdx) => {
                      const isSelected =
                        selectedCell.row === rIdx && selectedCell.col === cIdx;
                      const isEditing =
                        editingCell?.row === rIdx && editingCell?.col === cIdx;
                      const displayVal =
                        isEditing || !cellVal.startsWith('=')
                          ? cellVal
                          : (evaluatedGrid[rIdx]?.[cIdx] ?? cellVal);
                      const isFormulaError =
                        !isEditing &&
                        cellVal.startsWith('=') &&
                        displayVal.startsWith('#');
                      const width = colWidths[cIdx] ?? 136;

                      return (
                        <td
                          key={cIdx}
                          style={{ width: `${width}px`, minWidth: `${width}px` }}
                          className={`p-0 border-b border-r border-slate-200 dark:border-slate-800 ${
                            isSelected
                              ? 'ring-2 ring-inset ring-blue-500 z-10 relative'
                              : ''
                          } ${
                            isFrozenRow
                              ? 'bg-slate-50 dark:bg-slate-900/95'
                              : 'bg-white dark:bg-slate-950'
                          }`}
                        >
                          <input
                            type="text"
                            value={displayVal}
                            onFocus={() => {
                              setSelectedCell({ row: rIdx, col: cIdx });
                              setEditingCell({ row: rIdx, col: cIdx });
                            }}
                            onBlur={() => {
                              setEditingCell((curr) =>
                                curr && curr.row === rIdx && curr.col === cIdx
                                  ? null
                                  : curr
                              );
                            }}
                            onChange={(e) =>
                              updateCell(rIdx, cIdx, e.target.value)
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                setSelectedCell({
                                  row: Math.min(
                                    activeSheet!.rows.length - 1,
                                    rIdx + 1
                                  ),
                                  col: cIdx,
                                });
                              }
                            }}
                            className={`w-full h-8 px-2 text-xs bg-transparent focus:outline-none tabular-nums ${
                              isFormulaError
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : isFrozenRow
                                  ? 'font-semibold text-slate-900 dark:text-slate-100'
                                  : 'text-slate-900 dark:text-slate-100'
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Bottom Sheet Tabs */}
        <div className="flex items-center justify-between gap-4 px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
          <div className="flex items-center gap-1 overflow-x-auto">
            {sheets.map((sheet, idx) => {
              const active = idx === activeSheetIdx;
              return (
                <div
                  key={`${sheet.name}-${idx}`}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 border border-slate-200 dark:border-slate-700 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800/60'
                  }`}
                  onClick={() => {
                    setActiveSheetIdx(idx);
                    setSelectedCell({ row: 0, col: 0 });
                    setEditingCell(null);
                  }}
                >
                  <span>{sheet.name}</span>
                  {!isCsv && sheets.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteTab(idx);
                      }}
                      className="text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      title={`Remover aba ${sheet.name}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            {!isCsv && (
              <button
                type="button"
                onClick={addNewTab}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 rounded-md whitespace-nowrap"
                title="Adicionar nova aba"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova aba</span>
              </button>
            )}
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap hidden sm:inline">
            {activeSheet?.rows.length ?? 0} linhas · {colCount} colunas
          </span>
        </div>
      </div>
    );
  }
);
