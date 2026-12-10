import {
  Fragment,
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
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownZA,
  ArrowRightLeft,
  ArrowUpAZ,
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  Download,
  Filter,
  Highlighter,
  ImageDown,
  Loader2,
  Maximize2,
  Minimize2,
  MoveHorizontal,
  Pin,
  Plus,
  Redo2,
  Rows3,
  Search,
  Sigma,
  Trash2,
  Undo2,
  WrapText,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
  readEntryFile,
} from '../../services/fileSystem';
import {
  parseCsvInWorker,
  parseXlsxInWorker,
} from '../../services/workerParser';
import {
  ENCODING_LABELS,
  type SupportedTextEncoding,
} from '../../utils/encoding';
import { isEventInActiveEditorPane, type BaseEditorProps, type EditorHandle } from './types';
import { MenuBar, type MenuBarMenu } from './MenuBar';
import {
  computeAllColumnWidthsPx,
  computeColumnAutoWidthPx,
  generateAutoFillValues,
  pxToXlsxWch,
  SHEET_DEFAULT_COL_WIDTH,
  SHEET_FORMULA_SUGGESTIONS,
  SHEET_MAX_EXPLICIT_FIT_WIDTH,
  SHEET_MAX_MANUAL_COL_WIDTH,
  SHEET_MIN_COL_WIDTH,
} from './sheetUtils';

interface SheetData {
  name: string;
  rows: string[][];
}

interface CellCoord {
  row: number;
  col: number;
}

interface CellRange {
  start: CellCoord;
  end: CellCoord;
}

type FormulaVal = number | string | boolean;

interface CondFmtRule {
  id: string;
  col: number;
  op: '>' | '<' | '=' | 'contains';
  value: string;
  tone: 'green' | 'amber' | 'red';
}

const CHART_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6'];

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
  // Strip currency/percent spaces if pure BR number e.g. "12,50"
  const normalized =
    trimmed.includes(',') && !trimmed.includes('.')
      ? trimmed.replace(',', '.')
      : trimmed;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function toNum(v: FormulaVal): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const parsed = parseNumericValue(v);
  if (parsed !== null) return parsed;
  if (v.trim() === '') return 0;
  throw new Error('#VALOR!');
}

function toBool(v: FormulaVal): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const up = v.trim().toUpperCase();
  if (up === 'VERDADEIRO' || up === 'TRUE') return true;
  if (up === 'FALSO' || up === 'FALSE' || up === '') return false;
  const n = parseNumericValue(v);
  return n !== null ? n !== 0 : true;
}

function formatFormulaResult(v: FormulaVal): string {
  if (typeof v === 'boolean') return v ? 'VERDADEIRO' : 'FALSO';
  if (typeof v === 'string') return v;
  if (!Number.isFinite(v)) return '#DIV/0!';
  const rounded = Math.round(v * 1e10) / 1e10;
  return String(rounded);
}

// --- Deterministic, Zero-Eval Formula Engine (20+ Functions + Cross-Sheet Refs) ---

interface EvalContext {
  sheets: SheetData[];
  sheetIdx: number;
  visited: Set<string>;
}

function resolveSheetIdxByName(
  rawName: string,
  sheets: SheetData[]
): number {
  const clean = rawName.replace(/^'|'$/g, '').trim().toLowerCase();
  return sheets.findIndex((s) => s.name.trim().toLowerCase() === clean);
}

function splitTopLevelArgs(argsStr: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuotes = false;
  let current = '';

  for (let i = 0; i < argsStr.length; i++) {
    const ch = argsStr[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (!inQuotes) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if ((ch === ';' || ch === ',') && depth === 0) {
        parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim() || parts.length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function resolveCellValue(
  ctx: EvalContext,
  targetSheetIdx: number,
  row: number,
  col: number
): FormulaVal {
  const sheet = ctx.sheets[targetSheetIdx];
  if (!sheet) throw new Error('#REF!');
  const raw = sheet.rows[row]?.[col] ?? '';
  if (!raw.trim()) return '';
  if (raw.startsWith('=')) {
    const res = evaluateFormulaCell(ctx.sheets, targetSheetIdx, row, col, ctx.visited);
    if (res.startsWith('#')) throw new Error(res);
    const n = parseNumericValue(res);
    return n !== null ? n : res;
  }
  const n = parseNumericValue(raw);
  return n !== null ? n : raw;
}

function parseQualifiedRef(
  token: string,
  ctx: EvalContext
): { sheetIdx: number; start: CellCoord; end?: CellCoord } | null {
  let targetSheetIdx = ctx.sheetIdx;
  let refPart = token.trim();

  const bangIdx = refPart.indexOf('!');
  if (bangIdx !== -1) {
    const sheetToken = refPart.slice(0, bangIdx).trim();
    const found = resolveSheetIdxByName(sheetToken, ctx.sheets);
    if (found === -1) throw new Error('#REF!');
    targetSheetIdx = found;
    refPart = refPart.slice(bangIdx + 1).trim();
  }

  if (refPart.includes(':')) {
    const [s, e] = refPart.split(':');
    const start = parseCellRef(s);
    const end = parseCellRef(e);
    if (!start || !end) return null;
    return { sheetIdx: targetSheetIdx, start, end };
  }

  const single = parseCellRef(refPart);
  if (!single) return null;
  return { sheetIdx: targetSheetIdx, start: single };
}

function collectValuesFromArgs(
  args: string[],
  ctx: EvalContext,
  numericOnly: boolean
): FormulaVal[] {
  const out: FormulaVal[] = [];
  for (const part of args) {
    if (!part) continue;
    const qRef = parseQualifiedRef(part, ctx);
    if (qRef) {
      const end = qRef.end ?? qRef.start;
      const rMin = Math.min(qRef.start.row, end.row);
      const rMax = Math.max(qRef.start.row, end.row);
      const cMin = Math.min(qRef.start.col, end.col);
      const cMax = Math.max(qRef.start.col, end.col);
      for (let r = rMin; r <= rMax; r++) {
        for (let c = cMin; c <= cMax; c++) {
          const val = resolveCellValue(ctx, qRef.sheetIdx, r, c);
          if (val === '') continue;
          if (numericOnly) {
            if (typeof val === 'number') out.push(val);
            else if (typeof val === 'string') {
              const n = parseNumericValue(val);
              if (n !== null) out.push(n);
            }
          } else {
            out.push(val);
          }
        }
      }
    } else {
      const evaluated = evalExpr(part, ctx);
      if (numericOnly) {
        if (typeof evaluated === 'number') out.push(evaluated);
        else if (typeof evaluated === 'string') {
          const n = parseNumericValue(evaluated);
          if (n !== null) out.push(n);
        }
      } else if (evaluated !== '') {
        out.push(evaluated);
      }
    }
  }
  return out;
}

function matchesCriterion(val: FormulaVal, criterion: FormulaVal): boolean {
  const critStr = String(criterion).trim();
  const opMatch = /^(>=|<=|<>|!=|>|<|=)(.*)$/.exec(critStr);
  if (opMatch) {
    const op = opMatch[1];
    const rhsRaw = opMatch[2].trim();
    const rhsNum = parseNumericValue(rhsRaw);
    const lhsNum =
      typeof val === 'number' ? val : parseNumericValue(String(val));
    if (rhsNum !== null && lhsNum !== null) {
      if (op === '>=') return lhsNum >= rhsNum;
      if (op === '<=') return lhsNum <= rhsNum;
      if (op === '>') return lhsNum > rhsNum;
      if (op === '<') return lhsNum < rhsNum;
      if (op === '=') return lhsNum === rhsNum;
      return lhsNum !== rhsNum;
    }
    const a = String(val).toLowerCase();
    const b = rhsRaw.toLowerCase();
    if (op === '=') return a === b;
    if (op === '<>' || op === '!=') return a !== b;
    return false;
  }
  if (typeof val === 'number' && typeof criterion === 'number') {
    return val === criterion;
  }
  return String(val).trim().toLowerCase() === critStr.toLowerCase();
}

function evalFunction(
  fnName: string,
  argsStr: string,
  ctx: EvalContext
): FormulaVal {
  const norm = fnName
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const args = splitTopLevelArgs(argsStr);

  switch (norm) {
    case 'SOMA':
    case 'SUM': {
      const nums = collectValuesFromArgs(args, ctx, true) as number[];
      return nums.reduce((acc, v) => acc + v, 0);
    }
    case 'MEDIA':
    case 'AVERAGE':
    case 'AVG': {
      const nums = collectValuesFromArgs(args, ctx, true) as number[];
      if (nums.length === 0) throw new Error('#DIV/0!');
      return nums.reduce((acc, v) => acc + v, 0) / nums.length;
    }
    case 'MEDIANA':
    case 'MEDIAN': {
      const nums = (collectValuesFromArgs(args, ctx, true) as number[]).sort(
        (a, b) => a - b
      );
      if (nums.length === 0) return 0;
      const mid = Math.floor(nums.length / 2);
      return nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
    }
    case 'MIN': {
      const nums = collectValuesFromArgs(args, ctx, true) as number[];
      return nums.length === 0 ? 0 : Math.min(...nums);
    }
    case 'MAX': {
      const nums = collectValuesFromArgs(args, ctx, true) as number[];
      return nums.length === 0 ? 0 : Math.max(...nums);
    }
    case 'CONT.NUM':
    case 'CONTNUM':
    case 'COUNT': {
      const nums = collectValuesFromArgs(args, ctx, true);
      return nums.length;
    }
    case 'CONT.VALORES':
    case 'CONTVALORES':
    case 'COUNTA': {
      const vals = collectValuesFromArgs(args, ctx, false);
      return vals.length;
    }
    case 'CONT.SE':
    case 'COUNTIF': {
      if (args.length < 2) throw new Error('#VALOR!');
      const vals = collectValuesFromArgs([args[0]], ctx, false);
      const crit = evalExpr(args[1], ctx);
      return vals.filter((v) => matchesCriterion(v, crit)).length;
    }
    case 'SOMA.SE':
    case 'SUMIF': {
      if (args.length < 2) throw new Error('#VALOR!');
      const rangeRef = parseQualifiedRef(args[0], ctx);
      if (!rangeRef) throw new Error('#REF!');
      const end = rangeRef.end ?? rangeRef.start;
      const sumRef = args[2] ? parseQualifiedRef(args[2], ctx) : rangeRef;
      if (!sumRef) throw new Error('#REF!');
      const crit = evalExpr(args[1], ctx);
      const rMin = Math.min(rangeRef.start.row, end.row);
      const rMax = Math.max(rangeRef.start.row, end.row);
      const cMin = Math.min(rangeRef.start.col, end.col);
      const cMax = Math.max(rangeRef.start.col, end.col);
      const sumStartRow = Math.min(
        sumRef.start.row,
        (sumRef.end ?? sumRef.start).row
      );
      const sumStartCol = Math.min(
        sumRef.start.col,
        (sumRef.end ?? sumRef.start).col
      );
      let total = 0;
      for (let r = rMin; r <= rMax; r++) {
        for (let c = cMin; c <= cMax; c++) {
          const checkVal = resolveCellValue(ctx, rangeRef.sheetIdx, r, c);
          if (matchesCriterion(checkVal, crit)) {
            const sVal = resolveCellValue(
              ctx,
              sumRef.sheetIdx,
              sumStartRow + (r - rMin),
              sumStartCol + (c - cMin)
            );
            const n = typeof sVal === 'number' ? sVal : parseNumericValue(String(sVal));
            if (n !== null) total += n;
          }
        }
      }
      return total;
    }
    case 'SE':
    case 'IF': {
      if (args.length < 2) throw new Error('#VALOR!');
      const cond = toBool(evalExpr(args[0], ctx));
      if (cond) return evalExpr(args[1], ctx);
      return args[2] !== undefined ? evalExpr(args[2], ctx) : false;
    }
    case 'E':
    case 'AND':
      return args.every((a) => toBool(evalExpr(a, ctx)));
    case 'OU':
    case 'OR':
      return args.some((a) => toBool(evalExpr(a, ctx)));
    case 'NAO':
    case 'NOT':
      if (args.length < 1) throw new Error('#VALOR!');
      return !toBool(evalExpr(args[0], ctx));
    case 'ABS':
      return Math.abs(toNum(evalExpr(args[0] ?? '0', ctx)));
    case 'INT':
      return Math.floor(toNum(evalExpr(args[0] ?? '0', ctx)));
    case 'RAIZ':
    case 'SQRT': {
      const v = toNum(evalExpr(args[0] ?? '0', ctx));
      if (v < 0) throw new Error('#NUM!');
      return Math.sqrt(v);
    }
    case 'POTENCIA':
    case 'POWER': {
      const base = toNum(evalExpr(args[0] ?? '0', ctx));
      const exp = toNum(evalExpr(args[1] ?? '1', ctx));
      return Math.pow(base, exp);
    }
    case 'MOD': {
      const a = toNum(evalExpr(args[0] ?? '0', ctx));
      const b = toNum(evalExpr(args[1] ?? '1', ctx));
      if (b === 0) throw new Error('#DIV/0!');
      return a % b;
    }
    case 'ARRED':
    case 'ROUND': {
      const num = toNum(evalExpr(args[0] ?? '0', ctx));
      const digits = Math.trunc(toNum(evalExpr(args[1] ?? '0', ctx)));
      const factor = Math.pow(10, digits);
      return Math.round(num * factor) / factor;
    }
    case 'CONCAT':
    case 'CONCATENAR':
      return args.map((a) => String(evalExpr(a, ctx))).join('');
    case 'MAIUSCULA':
    case 'UPPER':
      return String(evalExpr(args[0] ?? '""', ctx)).toUpperCase();
    case 'MINUSCULA':
    case 'LOWER':
      return String(evalExpr(args[0] ?? '""', ctx)).toLowerCase();
    case 'NUM.CARACT':
    case 'LEN':
      return String(evalExpr(args[0] ?? '""', ctx)).length;
    case 'ARRUMAR':
    case 'TRIM':
      return String(evalExpr(args[0] ?? '""', ctx))
        .replace(/\s+/g, ' ')
        .trim();
    default:
      throw new Error('#NOME?');
  }
}

function evalExpr(input: string, ctx: EvalContext): FormulaVal {
  let pos = 0;
  const len = input.length;

  const skipSpaces = () => {
    while (pos < len && /\s/.test(input[pos])) pos++;
  };

  const parseComparison = (): FormulaVal => {
    let left = parseConcat();
    while (true) {
      skipSpaces();
      const two = input.slice(pos, pos + 2);
      if (two === '>=' || two === '<=' || two === '<>' || two === '!=') {
        pos += 2;
        const right = parseConcat();
        if (two === '>=') left = toNum(left) >= toNum(right);
        else if (two === '<=') left = toNum(left) <= toNum(right);
        else left = String(left).toLowerCase() !== String(right).toLowerCase();
      } else if (
        pos < len &&
        (input[pos] === '=' || input[pos] === '>' || input[pos] === '<')
      ) {
        const op = input[pos++];
        const right = parseConcat();
        if (op === '=') {
          if (typeof left === 'number' && typeof right === 'number') {
            left = left === right;
          } else {
            left =
              String(left).trim().toLowerCase() ===
              String(right).trim().toLowerCase();
          }
        } else if (op === '>') {
          left = toNum(left) > toNum(right);
        } else {
          left = toNum(left) < toNum(right);
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseConcat = (): FormulaVal => {
    let left = parseAddSub();
    while (true) {
      skipSpaces();
      if (pos < len && input[pos] === '&') {
        pos++;
        const right = parseAddSub();
        left = `${String(left)}${String(right)}`;
      } else {
        break;
      }
    }
    return left;
  };

  const parseAddSub = (): FormulaVal => {
    let left = parseMulDiv();
    while (true) {
      skipSpaces();
      if (pos < len && (input[pos] === '+' || input[pos] === '-')) {
        const op = input[pos++];
        const right = parseMulDiv();
        left = op === '+' ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): FormulaVal => {
    let left = parsePower();
    while (true) {
      skipSpaces();
      if (pos < len && (input[pos] === '*' || input[pos] === '/')) {
        const op = input[pos++];
        const right = parsePower();
        if (op === '/') {
          const rNum = toNum(right);
          if (rNum === 0) throw new Error('#DIV/0!');
          left = toNum(left) / rNum;
        } else {
          left = toNum(left) * toNum(right);
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): FormulaVal => {
    let left = parseUnary();
    skipSpaces();
    if (pos < len && input[pos] === '^') {
      pos++;
      const right = parsePower();
      left = Math.pow(toNum(left), toNum(right));
    }
    return left;
  };

  const parseUnary = (): FormulaVal => {
    skipSpaces();
    if (pos < len && input[pos] === '+') {
      pos++;
      return toNum(parseUnary());
    }
    if (pos < len && input[pos] === '-') {
      pos++;
      return -toNum(parseUnary());
    }
    return parsePrimary();
  };

  const parsePrimary = (): FormulaVal => {
    skipSpaces();
    if (pos >= len) throw new Error('#ERRO!');

    // String literal "..."
    if (input[pos] === '"') {
      pos++;
      let str = '';
      while (pos < len) {
        if (input[pos] === '"') {
          if (input[pos + 1] === '"') {
            str += '"';
            pos += 2;
          } else {
            pos++;
            return str;
          }
        } else {
          str += input[pos++];
        }
      }
      throw new Error('#ERRO!');
    }

    if (input[pos] === '(') {
      pos++;
      const val = parseComparison();
      skipSpaces();
      if (input[pos] !== ')') throw new Error('#ERRO!');
      pos++;
      return val;
    }

    // Quoted cross-sheet reference: 'Minha Aba'!A1
    if (input[pos] === "'") {
      const m = /^'([^']+)'!\$?([A-Za-z]+)\$?(\d+)/.exec(input.slice(pos));
      if (!m) throw new Error('#REF!');
      pos += m[0].length;
      const targetIdx = resolveSheetIdxByName(m[1], ctx.sheets);
      if (targetIdx === -1) throw new Error('#REF!');
      return resolveCellValue(
        ctx,
        targetIdx,
        parseInt(m[3], 10) - 1,
        parseColumnIndex(m[2])
      );
    }

    // Number literal
    const numMatch = /^\d+(?:[.,]\d+)?/.exec(input.slice(pos));
    if (numMatch) {
      pos += numMatch[0].length;
      const n = Number(numMatch[0].replace(',', '.'));
      if (pos < len && input[pos] === '%') {
        pos++;
        return n / 100;
      }
      return n;
    }

    // Identifier: function, boolean, cross-sheet ref, or cell ref
    const idMatch = /^\$?[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9.$_]*(?:!\$?[A-Za-z]+\$?\d+)?/.exec(
      input.slice(pos)
    );
    if (idMatch) {
      const ident = idMatch[0];
      pos += ident.length;
      skipSpaces();
      if (pos < len && input[pos] === '(') {
        pos++;
        let depth = 1;
        let inQuotes = false;
        const start = pos;
        while (pos < len && depth > 0) {
          if (input[pos] === '"') inQuotes = !inQuotes;
          else if (!inQuotes) {
            if (input[pos] === '(') depth++;
            else if (input[pos] === ')') depth--;
          }
          if (depth > 0) pos++;
        }
        if (depth !== 0) throw new Error('#ERRO!');
        const argsStr = input.slice(start, pos);
        pos++;
        return evalFunction(ident, argsStr, ctx);
      }

      const upper = ident.toUpperCase();
      if (upper === 'VERDADEIRO' || upper === 'TRUE') return true;
      if (upper === 'FALSO' || upper === 'FALSE') return false;

      const qRef = parseQualifiedRef(ident, ctx);
      if (qRef && !qRef.end) {
        return resolveCellValue(ctx, qRef.sheetIdx, qRef.start.row, qRef.start.col);
      }
      throw new Error('#NOME?');
    }

    throw new Error('#ERRO!');
  };

  const result = parseComparison();
  skipSpaces();
  if (pos < len) throw new Error('#ERRO!');
  return result;
}

function evaluateFormulaCell(
  sheets: SheetData[],
  sheetIdx: number,
  rowIdx: number,
  colIdx: number,
  visited = new Set<string>()
): string {
  const raw = sheets[sheetIdx]?.rows[rowIdx]?.[colIdx] ?? '';
  if (!raw.startsWith('=')) return raw;

  const key = `${sheetIdx}:${rowIdx}:${colIdx}`;
  if (visited.has(key)) return '#CICLO!';
  const nextVisited = new Set(visited);
  nextVisited.add(key);

  const expr = raw.slice(1).trim();
  if (!expr) return '';

  try {
    const val = evalExpr(expr, { sheets, sheetIdx, visited: nextVisited });
    return formatFormulaResult(val);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('#')) {
      return err.message;
    }
    return '#ERRO!';
  }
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
  const minRows = Math.max(rawRows.length, 24);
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

function cloneSheets(list: SheetData[]): SheetData[] {
  return list.map((s) => ({ name: s.name, rows: s.rows.map((r) => [...r]) }));
}

export const SheetEditor = forwardRef<EditorHandle, BaseEditorProps>(
  function SheetEditor(
    { entry, onDirtyChange, onError, onSaveCompanionFile },
    ref
  ) {
    const [sheets, setSheets] = useState<SheetData[]>([]);
    const [activeSheetIdx, setActiveSheetIdx] = useState(0);
    const [selectedCell, setSelectedCell] = useState<CellCoord>({ row: 0, col: 0 });
    const [selectionRange, setSelectionRange] = useState<CellRange>({
      start: { row: 0, col: 0 },
      end: { row: 0, col: 0 },
    });
    const [editingCell, setEditingCell] = useState<CellCoord | null>(null);
    const [loading, setLoading] = useState(true);
    const [searchFilter, setSearchFilter] = useState('');
    const [freezeFirstRow, setFreezeFirstRow] = useState(true);
    const [csvDelimiter, setCsvDelimiter] = useState<',' | ';'>(',');
    const [colWidthsBySheet, setColWidthsBySheet] = useState<
      Record<number, Record<number, number>>
    >({});
    const [rowHeightsBySheet, setRowHeightsBySheet] = useState<
      Record<number, Record<number, number>>
    >({});
    const [manuallySizedColsBySheet, setManuallySizedColsBySheet] = useState<
      Record<number, Record<number, boolean>>
    >({});
    const [wrapTextGlobal, setWrapTextGlobal] = useState(false);
    const [wrapTextColsBySheet, setWrapTextColsBySheet] = useState<
      Record<number, Record<number, boolean>>
    >({});
    const [autoFitOnEdit, setAutoFitOnEdit] = useState(true);
    const [formulaBarExpanded, setFormulaBarExpanded] = useState(false);
    const [editDraft, setEditDraft] = useState<string>('');
    const editOriginalValRef = useRef<string>('');
    const editingCellRef = useRef<CellCoord | null>(null);
    editingCellRef.current = editingCell;
    const editInputRef = useRef<HTMLTextAreaElement>(null);
    const gridContainerRef = useRef<HTMLDivElement>(null);
    const sheetColHintsRef = useRef<Record<number, number[] | undefined>>({});
    const [resizingColIndicator, setResizingColIndicator] = useState<{
      colIdx: number;
      width: number;
    } | null>(null);
    const [pageIndex, setPageIndex] = useState(0);
    const [showGridlines, setShowGridlines] = useState(true);
    const [zoomPct, setZoomPct] = useState<75 | 90 | 100 | 125 | 150>(100);
    const [formulaBarFocused, setFormulaBarFocused] = useState(false);
    const [virtualScroll, setVirtualScroll] = useState({ scrollTop: 0, viewportHeight: 720 });
    const scrollRafRef = useRef<number | null>(null);
    const [fillDrag, setFillDrag] = useState<{
      source: { rMin: number; rMax: number; cMin: number; cMax: number };
      targetRow: number;
      targetCol: number;
    } | null>(null);
    const fillDragRef = useRef<{
      source: { rMin: number; rMax: number; cMin: number; cMax: number };
      targetRow: number;
      targetCol: number;
    } | null>(null);
    fillDragRef.current = fillDrag;

    // Undo / Redo history
    const [historyPast, setHistoryPast] = useState<SheetData[][]>([]);
    const [historyFuture, setHistoryFuture] = useState<SheetData[][]>([]);

    // Pro menus & chart drawer
    const [activeMenu, setActiveMenu] = useState<null | 'autosum' | 'export' | 'condfmt'>(null);
    const [showChart, setShowChart] = useState(false);
    // Phones: action toolbar collapsed behind a toggle; the menu bar reaches everything.
    const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);
    const [chartType, setChartType] = useState<'bar' | 'line' | 'area' | 'pie'>('bar');
    const sheetRootRef = useRef<HTMLDivElement>(null);
    const chartBoxRef = useRef<HTMLDivElement>(null);
    const [exportingChartPng, setExportingChartPng] = useState(false);
    const [showDataConverter, setShowDataConverter] = useState(false);
    const [convTargetFmt, setConvTargetFmt] = useState<'json' | 'csv' | 'markdown' | 'sql' | 'xlsx'>('json');
    const [convSqlTable, setConvSqlTable] = useState('registros');
    const [convImportText, setConvImportText] = useState('');
    const [convCopied, setConvCopied] = useState(false);
    const [renamingTabIdx, setRenamingTabIdx] = useState<number | null>(null);
    const [renameDraft, setRenameDraft] = useState('');

    // Per-column filters & conditional formatting
    const [columnFilters, setColumnFilters] = useState<Record<number, string[]>>({});
    const [openColMenu, setOpenColMenu] = useState<number | null>(null);
    const [colFilterQuery, setColFilterQuery] = useState('');
    const [colFilterDraft, setColFilterDraft] = useState<Set<string> | null>(null);
    const [condRules, setCondRules] = useState<CondFmtRule[]>([]);
    const [newRuleCol, setNewRuleCol] = useState(0);
    const [newRuleOp, setNewRuleOp] = useState<CondFmtRule['op']>('>');
    const [newRuleVal, setNewRuleVal] = useState('0');
    const [newRuleTone, setNewRuleTone] = useState<CondFmtRule['tone']>('green');

    const isDraggingRangeRef = useRef(false);
    const didDragRangeRef = useRef(false);
    const resizingRef = useRef<{
      colIdx: number;
      startX: number;
      startWidth: number;
    } | null>(null);
    const rowResizingRef = useRef<{
      rowIdx: number;
      startY: number;
      startHeight: number;
    } | null>(null);
    const loadAbortRef = useRef<AbortController | null>(null);
    const [loadProgress, setLoadProgress] = useState<{
      percent: number;
      label: string;
    }>({ percent: 0, label: 'Lendo arquivo do disco...' });
    const [csvEncoding, setCsvEncoding] = useState<SupportedTextEncoding>('utf-8');
    const [csvDetectedEncoding, setCsvDetectedEncoding] =
      useState<SupportedTextEncoding>('utf-8');
    const [csvEncodingOverride, setCsvEncodingOverride] = useState<
      SupportedTextEncoding | undefined
    >(undefined);
    const [csvTruncated, setCsvTruncated] = useState(false);
    const [forceFullCsv, setForceFullCsv] = useState(false);

    const isCsv = entry.extension.toLowerCase() === 'csv';

    useEffect(() => {
      setCsvEncodingOverride(undefined);
      setForceFullCsv(false);
    }, [entry.path]);

    useEffect(() => {
      let cancelled = false;
      const ac = new AbortController();
      loadAbortRef.current = ac;

      async function loadSpreadsheet() {
        setLoading(true);
        setLoadProgress({ percent: 5, label: 'Lendo arquivo do disco...' });
        try {
          let loadedSheets: SheetData[];
          const hintsMap: Record<number, number[] | undefined> = {};

          if (isCsv) {
            const file = await readEntryFile(entry);
            const buffer = await file.arrayBuffer();
            if (cancelled) return;
            const maxRows =
              !forceFullCsv && file.size > 8 * 1024 * 1024 ? 50000 : undefined;
            const res = await parseCsvInWorker(buffer, {
              encodingOverride: csvEncodingOverride,
              maxRows,
              signal: ac.signal,
              onProgress: (p) => {
                if (!cancelled) setLoadProgress(p);
              },
            });
            if (cancelled) return;
            setCsvDelimiter(res.delimiter);
            setCsvEncoding(res.encoding);
            setCsvDetectedEncoding(res.detectedEncoding);
            setCsvTruncated(res.truncated);
            loadedSheets = [{ name: 'CSV', rows: res.rows }];
          } else {
            const buffer = await readEntryAsArrayBuffer(entry);
            if (cancelled) return;
            const parsedSheets = await parseXlsxInWorker(buffer, {
              signal: ac.signal,
              onProgress: (p) => {
                if (!cancelled) setLoadProgress(p);
              },
            });
            if (cancelled) return;
            setCsvTruncated(false);
            if (parsedSheets.length > 0) {
              loadedSheets = parsedSheets.map((ps, idx) => {
                if (ps.colWidthsPx && ps.colWidthsPx.length > 0) {
                  hintsMap[idx] = ps.colWidthsPx;
                }
                return { name: ps.name, rows: ps.rows };
              });
            } else {
              loadedSheets = [{ name: 'Planilha1', rows: normalizeGrid([]) }];
            }
          }

          sheetColHintsRef.current = hintsMap;
          const firstSheet = loadedSheets[0];
          const firstEval = firstSheet
            ? firstSheet.rows.map((row, rIdx) =>
                row.map((cell, cIdx) =>
                  cell.startsWith('=')
                    ? evaluateFormulaCell(loadedSheets, 0, rIdx, cIdx)
                    : cell
                )
              )
            : [];
          const firstColCount = firstSheet?.rows[0]?.length ?? 0;
          const initialWidths = computeAllColumnWidthsPx(
            firstEval,
            firstColCount,
            getColumnLabel,
            hintsMap[0]
          );

          setSheets(loadedSheets);
          setColWidthsBySheet({ 0: initialWidths });
          setRowHeightsBySheet({});
          setManuallySizedColsBySheet({});
          setWrapTextColsBySheet({});
          setActiveSheetIdx(0);
          setSelectedCell({ row: 0, col: 0 });
          setSelectionRange({ start: { row: 0, col: 0 }, end: { row: 0, col: 0 } });
          setEditingCell(null);
          setHistoryPast([]);
          setHistoryFuture([]);
          setPageIndex(0);
          setColumnFilters({});
          setOpenColMenu(null);
          setColFilterQuery('');
          setColFilterDraft(null);
          onDirtyChange(false);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            if (!cancelled) {
              onError('Carregamento da planilha cancelado pelo usuário.');
            }
            return;
          }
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
        ac.abort();
      };
    }, [
      csvEncodingOverride,
      entry,
      forceFullCsv,
      isCsv,
      onDirtyChange,
      onError,
    ]);

    // Column width & row height resizing + drag-selection pointerup
    useEffect(() => {
      const handleMove = (e: PointerEvent) => {
        if (resizingRef.current) {
          const { colIdx, startX, startWidth } = resizingRef.current;
          const nextWidth = Math.max(
            SHEET_MIN_COL_WIDTH,
            Math.min(SHEET_MAX_MANUAL_COL_WIDTH, Math.round(startWidth + (e.clientX - startX)))
          );
          setColWidthsBySheet((prev) => ({
            ...prev,
            [activeSheetIdx]: {
              ...(prev[activeSheetIdx] ?? {}),
              [colIdx]: nextWidth,
            },
          }));
          setManuallySizedColsBySheet((prev) => ({
            ...prev,
            [activeSheetIdx]: {
              ...(prev[activeSheetIdx] ?? {}),
              [colIdx]: true,
            },
          }));
          setResizingColIndicator({ colIdx, width: nextWidth });
          return;
        }
        if (rowResizingRef.current) {
          const { rowIdx, startY, startHeight } = rowResizingRef.current;
          const nextHeight = Math.max(28, Math.min(440, Math.round(startHeight + (e.clientY - startY))));
          setRowHeightsBySheet((prev) => ({
            ...prev,
            [activeSheetIdx]: {
              ...(prev[activeSheetIdx] ?? {}),
              [rowIdx]: nextHeight,
            },
          }));
        }
      };
      const handleUp = () => {
        resizingRef.current = null;
        rowResizingRef.current = null;
        setResizingColIndicator(null);
        isDraggingRangeRef.current = false;
      };
      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      return () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };
    }, [activeSheetIdx]);

    const activeSheet = sheets[activeSheetIdx] ?? null;
    const colWidths = useMemo(
      () => colWidthsBySheet[activeSheetIdx] ?? {},
      [activeSheetIdx, colWidthsBySheet]
    );
    const rowHeights = useMemo(
      () => rowHeightsBySheet[activeSheetIdx] ?? {},
      [activeSheetIdx, rowHeightsBySheet]
    );
    const wrapTextCols = useMemo(
      () => wrapTextColsBySheet[activeSheetIdx] ?? {},
      [activeSheetIdx, wrapTextColsBySheet]
    );

    const commitSheets = useCallback(
      (updater: (prev: SheetData[]) => SheetData[]) => {
        setSheets((prev) => {
          setHistoryPast((past) => [...past.slice(-39), cloneSheets(prev)]);
          setHistoryFuture([]);
          return updater(prev);
        });
        onDirtyChange(true);
      },
      [onDirtyChange]
    );

    const commitFillHandle = useCallback(() => {
      const drag = fillDragRef.current;
      if (!drag) return;
      setFillDrag(null);
      const { source, targetRow, targetCol } = drag;
      const downExtra = targetRow - source.rMax;
      const rightExtra = targetCol - source.cMax;
      if (downExtra <= 0 && rightExtra <= 0) return;

      const fillDown = downExtra >= rightExtra;
      commitSheets((prev) =>
        prev.map((sheet, sIdx) => {
          if (sIdx !== activeSheetIdx) return sheet;
          const nextRows = sheet.rows.map((r) => [...r]);
          if (fillDown) {
            for (let c = source.cMin; c <= source.cMax; c++) {
              const srcVals: string[] = [];
              for (let r = source.rMin; r <= source.rMax; r++) {
                srcVals.push(nextRows[r]?.[c] ?? '');
              }
              const generated = generateAutoFillValues(srcVals, downExtra, 'down');
              for (let i = 0; i < generated.length; i++) {
                const destRow = source.rMax + 1 + i;
                if (nextRows[destRow] && c < nextRows[destRow].length) {
                  nextRows[destRow][c] = generated[i];
                }
              }
            }
          } else {
            for (let r = source.rMin; r <= source.rMax; r++) {
              const srcVals: string[] = [];
              for (let c = source.cMin; c <= source.cMax; c++) {
                srcVals.push(nextRows[r]?.[c] ?? '');
              }
              const generated = generateAutoFillValues(srcVals, rightExtra, 'right');
              for (let i = 0; i < generated.length; i++) {
                const destCol = source.cMax + 1 + i;
                if (nextRows[r] && destCol < nextRows[r].length) {
                  nextRows[r][destCol] = generated[i];
                }
              }
            }
          }
          return { ...sheet, rows: nextRows };
        })
      );

      setSelectionRange({
        start: { row: source.rMin, col: source.cMin },
        end: {
          row: fillDown ? targetRow : source.rMax,
          col: fillDown ? source.cMax : targetCol,
        },
      });
    }, [activeSheetIdx, commitSheets]);

    useEffect(() => {
      if (!fillDrag) return;
      const onUp = () => commitFillHandle();
      window.addEventListener('pointerup', onUp);
      return () => window.removeEventListener('pointerup', onUp);
    }, [commitFillHandle, fillDrag]);

    const handleUndo = useCallback(() => {
      setHistoryPast((past) => {
        if (past.length === 0) return past;
        const previous = past[past.length - 1];
        setSheets((curr) => {
          setHistoryFuture((f) => [cloneSheets(curr), ...f.slice(0, 39)]);
          return previous;
        });
        onDirtyChange(true);
        return past.slice(0, -1);
      });
    }, [onDirtyChange]);

    const handleRedo = useCallback(() => {
      setHistoryFuture((future) => {
        if (future.length === 0) return future;
        const next = future[0];
        setSheets((curr) => {
          setHistoryPast((p) => [...p.slice(-39), cloneSheets(curr)]);
          return next;
        });
        onDirtyChange(true);
        return future.slice(1);
      });
    }, [onDirtyChange]);

    // Precompute evaluated display values for the active sheet (supports cross-sheet refs!)
    const evaluatedGrid = useMemo<string[][]>(() => {
      if (!activeSheet) return [];
      return activeSheet.rows.map((row, rIdx) =>
        row.map((cell, cIdx) =>
          cell.startsWith('=')
            ? evaluateFormulaCell(sheets, activeSheetIdx, rIdx, cIdx)
            : cell
        )
      );
    }, [activeSheet, activeSheetIdx, sheets]);

    const normRange = useMemo(() => {
      return {
        rMin: Math.min(selectionRange.start.row, selectionRange.end.row),
        rMax: Math.max(selectionRange.start.row, selectionRange.end.row),
        cMin: Math.min(selectionRange.start.col, selectionRange.end.col),
        cMax: Math.max(selectionRange.start.col, selectionRange.end.col),
      };
    }, [selectionRange]);

    // Live Excel Status Bar aggregates for selected range
    const rangeStats = useMemo(() => {
      if (!activeSheet) return null;
      let totalCells = 0;
      let nonEmpty = 0;
      const nums: number[] = [];
      for (let r = normRange.rMin; r <= normRange.rMax; r++) {
        for (let c = normRange.cMin; c <= normRange.cMax; c++) {
          totalCells++;
          const v = (evaluatedGrid[r]?.[c] ?? '').trim();
          if (!v) continue;
          nonEmpty++;
          const n = parseNumericValue(v);
          if (n !== null) nums.push(n);
        }
      }
      if (totalCells <= 1 && nums.length === 0) return null;
      const sum = nums.reduce((a, b) => a + b, 0);
      return {
        nonEmpty,
        numCount: nums.length,
        sum,
        avg: nums.length > 0 ? sum / nums.length : 0,
        min: nums.length > 0 ? Math.min(...nums) : 0,
        max: nums.length > 0 ? Math.max(...nums) : 0,
      };
    }, [activeSheet, evaluatedGrid, normRange]);

    const maybeExpandColumnForValue = useCallback(
      (colIdx: number, rawOrEvaluatedVal: string) => {
        if (!autoFitOnEdit) return;
        const colWrapped = wrapTextGlobal || Boolean(wrapTextCols[colIdx]);
        if (colWrapped) return;
        if (manuallySizedColsBySheet[activeSheetIdx]?.[colIdx]) return;
        const currentW = colWidthsBySheet[activeSheetIdx]?.[colIdx] ?? SHEET_DEFAULT_COL_WIDTH;
        const neededW = computeColumnAutoWidthPx(
          [[rawOrEvaluatedVal]],
          0,
          getColumnLabel(colIdx),
          { minWidth: SHEET_MIN_COL_WIDTH, maxWidth: 960, maxScanRows: 1, boldFirstRow: false }
        );
        if (neededW > currentW) {
          setColWidthsBySheet((prev) => ({
            ...prev,
            [activeSheetIdx]: {
              ...(prev[activeSheetIdx] ?? {}),
              [colIdx]: neededW,
            },
          }));
        }
      },
      [
        activeSheetIdx,
        autoFitOnEdit,
        colWidthsBySheet,
        manuallySizedColsBySheet,
        wrapTextCols,
        wrapTextGlobal,
      ]
    );

    const updateCell = useCallback(
      (rowIdx: number, colIdx: number, value: string, recordHistory = false) => {
        const apply = (prev: SheetData[]) =>
          prev.map((sheet, idx) => {
            if (idx !== activeSheetIdx) return sheet;
            const nextRows = sheet.rows.map((r, rI) =>
              rI === rowIdx
                ? r.map((cell, cI) => (cI === colIdx ? value : cell))
                : r
            );
            return { ...sheet, rows: nextRows };
          });
        if (recordHistory) {
          commitSheets(apply);
        } else {
          setSheets(apply);
          onDirtyChange(true);
        }
        if (recordHistory && !value.startsWith('=')) {
          maybeExpandColumnForValue(colIdx, value);
        }
      },
      [activeSheetIdx, commitSheets, maybeExpandColumnForValue, onDirtyChange]
    );

    const selectSingleCell = useCallback((row: number, col: number) => {
      setSelectedCell({ row, col });
      setSelectionRange({ start: { row, col }, end: { row, col } });
    }, []);

    const startEditingCell = useCallback(
      (row: number, col: number, initialDraft?: string) => {
        const existing = activeSheet?.rows[row]?.[col] ?? '';
        editOriginalValRef.current = existing;
        setSelectedCell({ row, col });
        setSelectionRange({ start: { row, col }, end: { row, col } });
        setEditDraft(initialDraft !== undefined ? initialDraft : existing);
        setEditingCell({ row, col });
        window.requestAnimationFrame(() => {
          const el = editInputRef.current;
          if (!el) return;
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        });
      },
      [activeSheet]
    );

    const commitActiveEdit = useCallback(
      (cancel = false) => {
        const target = editingCellRef.current;
        if (!target) return;
        const { row, col } = target;
        setEditingCell(null);
        if (cancel) {
          return;
        }
        const orig = editOriginalValRef.current;
        if (editDraft !== orig) {
          updateCell(row, col, editDraft, true);
          const resolved = editDraft.startsWith('=')
            ? evaluateFormulaCell(
                sheets.map((s, idx) =>
                  idx === activeSheetIdx
                    ? {
                        ...s,
                        rows: s.rows.map((r, rI) =>
                          rI === row ? r.map((c, cI) => (cI === col ? editDraft : c)) : r
                        ),
                      }
                    : s
                ),
                activeSheetIdx,
                row,
                col
              )
            : editDraft;
          maybeExpandColumnForValue(col, resolved);
        }
      },
      [activeSheetIdx, editDraft, maybeExpandColumnForValue, sheets, updateCell]
    );

    // Auto-compute initial column widths when switching to an unmeasured tab
    useEffect(() => {
      if (!activeSheet || loading) return;
      if (colWidthsBySheet[activeSheetIdx]) return;
      const cc = activeSheet.rows[0]?.length ?? 0;
      const computed = computeAllColumnWidthsPx(
        evaluatedGrid,
        cc,
        getColumnLabel,
        sheetColHintsRef.current[activeSheetIdx]
      );
      setColWidthsBySheet((prev) =>
        prev[activeSheetIdx] ? prev : { ...prev, [activeSheetIdx]: computed }
      );
    }, [activeSheet, activeSheetIdx, colWidthsBySheet, evaluatedGrid, loading]);

    // Keep active keyboard-selected cell visible inside the scrollable grid
    useEffect(() => {
      if (editingCell) return;
      const cellEl = gridContainerRef.current?.querySelector<HTMLElement>(
        `td[data-cell-coord="${selectedCell.row}:${selectedCell.col}"]`
      );
      cellEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [editingCell, selectedCell.col, selectedCell.row]);

    // Global keyboard shortcuts for Copy / Paste / Undo / Redo / Clear Range / Grid Navigation
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (!isEventInActiveEditorPane(sheetRootRef.current, e.target)) return;
        const target = e.target as HTMLElement | null;
        const isTypingInExternalInput =
          target &&
          (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) &&
          !target.dataset.gridCell &&
          target !== gridContainerRef.current;

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !editingCell && !isTypingInExternalInput) {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !editingCell && !isTypingInExternalInput) {
          e.preventDefault();
          handleRedo();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !editingCell && !isTypingInExternalInput && activeSheet) {
          const lines: string[] = [];
          for (let r = normRange.rMin; r <= normRange.rMax; r++) {
            const cols: string[] = [];
            for (let c = normRange.cMin; c <= normRange.cMax; c++) {
              cols.push(evaluatedGrid[r]?.[c] ?? '');
            }
            lines.push(cols.join('\t'));
          }
          void navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
          return;
        }
        if ((e.key === 'Delete' || e.key === 'Backspace') && !editingCell && !isTypingInExternalInput && activeSheet) {
          e.preventDefault();
          commitSheets((prev) =>
            prev.map((sheet, idx) => {
              if (idx !== activeSheetIdx) return sheet;
              return {
                ...sheet,
                rows: sheet.rows.map((row, rI) =>
                  rI >= normRange.rMin && rI <= normRange.rMax
                    ? row.map((cell, cI) =>
                        cI >= normRange.cMin && cI <= normRange.cMax ? '' : cell
                      )
                    : row
                ),
              };
            })
          );
          return;
        }
      };

      const onPaste = (e: ClipboardEvent) => {
        if (!isEventInActiveEditorPane(sheetRootRef.current, e.target)) return;
        if (editingCell) return;
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) &&
          !target.dataset.gridCell &&
          target !== gridContainerRef.current
        ) {
          return;
        }
        const text = e.clipboardData?.getData('text/plain');
        if (!text) return;
        e.preventDefault();

        const pastedRows = text
          .replace(/\r\n/g, '\n')
          .replace(/\r/g, '\n')
          .replace(/\n$/, '')
          .split('\n')
          .map((line) => line.split('\t'));

        commitSheets((prev) =>
          prev.map((sheet, idx) => {
            if (idx !== activeSheetIdx) return sheet;
            const needRows = Math.max(
              sheet.rows.length,
              selectedCell.row + pastedRows.length
            );
            const maxPastedCols = Math.max(...pastedRows.map((r) => r.length), 0);
            const needCols = Math.max(
              sheet.rows[0]?.length ?? 8,
              selectedCell.col + maxPastedCols
            );
            const nextRows = Array.from({ length: needRows }, (_, r) => {
              const existing = sheet.rows[r] ?? [];
              return Array.from({ length: needCols }, (_, c) => existing[c] ?? '');
            });
            pastedRows.forEach((pRow, pr) => {
              pRow.forEach((val, pc) => {
                nextRows[selectedCell.row + pr][selectedCell.col + pc] = val;
              });
            });
            return { ...sheet, rows: nextRows };
          })
        );

        // Expand columns cleanly for pasted data when autoFitOnEdit is active
        if (autoFitOnEdit) {
          const maxPastedCols = Math.max(...pastedRows.map((r) => r.length), 0);
          for (let pc = 0; pc < maxPastedCols; pc++) {
            const cIdx = selectedCell.col + pc;
            let widest = '';
            for (const pRow of pastedRows) {
              const v = pRow[pc] ?? '';
              if (v.length > widest.length) widest = v;
            }
            if (widest) {
              maybeExpandColumnForValue(cIdx, widest);
            }
          }
        }
      };

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('paste', onPaste);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('paste', onPaste);
      };
    }, [
      activeSheet,
      activeSheetIdx,
      autoFitOnEdit,
      commitSheets,
      editingCell,
      evaluatedGrid,
      handleRedo,
      handleUndo,
      maybeExpandColumnForValue,
      normRange,
      selectedCell.col,
      selectedCell.row,
    ]);

    const addRow = () => {
      commitSheets((prev) =>
        prev.map((sheet, idx) => {
          if (idx !== activeSheetIdx) return sheet;
          const colCount = sheet.rows[0]?.length ?? 8;
          return {
            ...sheet,
            rows: [...sheet.rows, Array(colCount).fill('')],
          };
        })
      );
    };

    const removeSelectedRow = () => {
      if (!activeSheet || activeSheet.rows.length <= 1) return;
      commitSheets((prev) =>
        prev.map((sheet, idx) => {
          if (idx !== activeSheetIdx) return sheet;
          return {
            ...sheet,
            rows: sheet.rows.filter((_, rI) => rI !== selectedCell.row),
          };
        })
      );
      selectSingleCell(Math.max(0, selectedCell.row - 1), selectedCell.col);
    };

    const addColumn = () => {
      commitSheets((prev) =>
        prev.map((sheet, idx) => {
          if (idx !== activeSheetIdx) return sheet;
          return {
            ...sheet,
            rows: sheet.rows.map((r) => [...r, '']),
          };
        })
      );
    };

    const removeSelectedColumn = () => {
      if (!activeSheet || (activeSheet.rows[0]?.length ?? 0) <= 1) return;
      commitSheets((prev) =>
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
      selectSingleCell(selectedCell.row, Math.max(0, selectedCell.col - 1));
    };

    const sortByColumn = useCallback(
      (col: number, direction: 'asc' | 'desc') => {
        if (!activeSheet) return;
        commitSheets((prev) =>
          prev.map((sheet, idx) => {
            if (idx !== activeSheetIdx) return sheet;
            const startIdx = freezeFirstRow ? 1 : 0;
            const header = sheet.rows.slice(0, startIdx);
            const body = sheet.rows.slice(startIdx);
            const nonEmpty = body.filter((r) => r.some((c) => c.trim() !== ''));
            const empty = body.filter((r) => !r.some((c) => c.trim() !== ''));
            nonEmpty.sort((a, b) => {
              const av = (a[col] ?? '').trim();
              const bv = (b[col] ?? '').trim();
              const an = parseNumericValue(av);
              const bn = parseNumericValue(bv);
              let cmp = 0;
              if (an !== null && bn !== null) {
                cmp = an - bn;
              } else {
                cmp = av.localeCompare(bv, 'pt-BR', { numeric: true, sensitivity: 'base' });
              }
              return direction === 'asc' ? cmp : -cmp;
            });
            return { ...sheet, rows: [...header, ...nonEmpty, ...empty] };
          })
        );
      },
      [activeSheet, activeSheetIdx, commitSheets, freezeFirstRow]
    );

    const sortByActiveColumn = (direction: 'asc' | 'desc') => {
      sortByColumn(selectedCell.col, direction);
    };

    const autoFitColumn = useCallback(
      (colIdx: number) => {
        const fitted = computeColumnAutoWidthPx(
          evaluatedGrid,
          colIdx,
          getColumnLabel(colIdx),
          {
            minWidth: SHEET_MIN_COL_WIDTH,
            maxWidth: SHEET_MAX_EXPLICIT_FIT_WIDTH,
          }
        );
        setColWidthsBySheet((prev) => ({
          ...prev,
          [activeSheetIdx]: {
            ...(prev[activeSheetIdx] ?? {}),
            [colIdx]: fitted,
          },
        }));
        setManuallySizedColsBySheet((prev) => {
          const sheetManual = { ...(prev[activeSheetIdx] ?? {}) };
          delete sheetManual[colIdx];
          return { ...prev, [activeSheetIdx]: sheetManual };
        });
      },
      [activeSheetIdx, evaluatedGrid]
    );

    const autoFitAllColumns = useCallback(() => {
      if (!activeSheet) return;
      const cc = activeSheet.rows[0]?.length ?? 0;
      const fittedAll = computeAllColumnWidthsPx(
        evaluatedGrid,
        cc,
        getColumnLabel,
        undefined,
        {
          minWidth: SHEET_MIN_COL_WIDTH,
          maxWidth: SHEET_MAX_EXPLICIT_FIT_WIDTH,
        }
      );
      setColWidthsBySheet((prev) => ({
        ...prev,
        [activeSheetIdx]: fittedAll,
      }));
      setManuallySizedColsBySheet((prev) => ({
        ...prev,
        [activeSheetIdx]: {},
      }));
    }, [activeSheet, activeSheetIdx, evaluatedGrid]);

    const insertAutoFormula = (fnName: string) => {
      setActiveMenu(null);
      if (!activeSheet) return;
      const { row, col } = selectedCell;
      // Detect contiguous numeric block above active cell
      let startRow = row - 1;
      while (startRow >= 0) {
        const val = (evaluatedGrid[startRow]?.[col] ?? '').trim();
        if (parseNumericValue(val) !== null) {
          startRow--;
        } else {
          break;
        }
      }
      startRow++;
      const colLetter = getColumnLabel(col);
      let refExpr = '';
      if (startRow < row) {
        refExpr = `${colLetter}${startRow + 1}:${colLetter}${row}`;
      } else {
        // Fallback: check cells to the left on same row
        let startCol = col - 1;
        while (startCol >= 0) {
          const val = (evaluatedGrid[row]?.[startCol] ?? '').trim();
          if (parseNumericValue(val) !== null) startCol--;
          else break;
        }
        startCol++;
        if (startCol < col) {
          refExpr = `${getColumnLabel(startCol)}${row + 1}:${getColumnLabel(col - 1)}${row + 1}`;
        } else {
          refExpr = `${colLetter}1:${colLetter}${Math.max(1, row)}`;
        }
      }
      updateCell(row, col, `=${fnName}(${refExpr})`, true);
    };

    const addNewTab = () => {
      if (isCsv) return;
      const name = `Planilha${sheets.length + 1}`;
      commitSheets((prev) => [...prev, { name, rows: normalizeGrid([]) }]);
      setActiveSheetIdx(sheets.length);
      selectSingleCell(0, 0);
      setPageIndex(0);
    };

    const duplicateActiveTab = () => {
      if (isCsv || !activeSheet) return;
      const copyName = `${activeSheet.name.slice(0, 24)} (Cópia)`;
      commitSheets((prev) => [
        ...prev,
        { name: copyName, rows: activeSheet.rows.map((r) => [...r]) },
      ]);
      setActiveSheetIdx(sheets.length);
      setPageIndex(0);
    };

    const commitTabRename = (idx: number) => {
      const nextName = renameDraft.trim().slice(0, 31);
      setRenamingTabIdx(null);
      if (!nextName || nextName === sheets[idx]?.name) return;
      commitSheets((prev) =>
        prev.map((s, i) => (i === idx ? { ...s, name: nextName } : s))
      );
    };

    const deleteTab = (idxToRemove: number) => {
      if (isCsv || sheets.length <= 1) return;
      commitSheets((prev) => prev.filter((_, i) => i !== idxToRemove));
      setActiveSheetIdx((curr) =>
        curr >= idxToRemove ? Math.max(0, curr - 1) : curr
      );
      setPageIndex(0);
    };

    const buildXlsxBytes = useCallback(
      (bookType: XLSX.BookType = 'xlsx'): Uint8Array => {
        const wb = XLSX.utils.book_new();
        for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
          const sheet = sheets[sIdx];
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
                const computed = evaluateFormulaCell(sheets, sIdx, r, c);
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
          const sheetWidths = colWidthsBySheet[sIdx];
          ws['!cols'] = Array.from({ length: colCount }, (_, cIdx) => {
            const px =
              sheetWidths?.[cIdx] ??
              computeColumnAutoWidthPx(trimmed, cIdx, getColumnLabel(cIdx));
            return { wch: pxToXlsxWch(px) };
          });
          XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
        }
        const out = XLSX.write(wb, { bookType, type: 'array' });
        return new Uint8Array(out);
      },
      [colWidthsBySheet, sheets]
    );

    const handleQuickExport = async (format: 'xlsx' | 'csv-comma' | 'csv-semi' | 'json') => {
      setActiveMenu(null);
      const base = entry.name.replace(/\.(xlsx|xls|ods|csv)$/i, '');
      try {
        if (format === 'xlsx') {
          const bytes = buildXlsxBytes('xlsx');
          const name = `${base}.xlsx`;
          if (onSaveCompanionFile) {
            await onSaveCompanionFile(
              name,
              bytes,
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            );
          } else {
            downloadBlobAsFile(
              bytes,
              name,
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            );
          }
        } else if (format === 'csv-comma' || format === 'csv-semi') {
          const delim = format === 'csv-semi' ? ';' : ',';
          const trimmed = trimEmptyEdges(activeSheet?.rows ?? [['']]);
          const evalRows = trimmed.map((row, rI) =>
            row.map((val, cI) =>
              val.startsWith('=')
                ? evaluateFormulaCell(sheets, activeSheetIdx, rI, cI)
                : val
            )
          );
          const csvText = serializeCsvWithDelimiter(evalRows, delim);
          const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
          const name = `${base}_${activeSheet?.name || 'aba'}.csv`;
          if (onSaveCompanionFile) {
            await onSaveCompanionFile(name, blob, 'text/csv;charset=utf-8');
          } else {
            downloadBlobAsFile(blob, name, 'text/csv;charset=utf-8');
          }
        } else {
          const trimmed = trimEmptyEdges(evaluatedGrid);
          const headers = (trimmed[0] ?? []).map(
            (h, i) => h.trim() || `Coluna_${getColumnLabel(i)}`
          );
          const records = trimmed.slice(1).map((row) => {
            const obj: Record<string, string | number> = {};
            headers.forEach((h, i) => {
              const raw = row[i] ?? '';
              const n = parseNumericValue(raw);
              obj[h] = n !== null && raw.trim() !== '' ? n : raw;
            });
            return obj;
          });
          const blob = new Blob([JSON.stringify(records, null, 2)], {
            type: 'application/json;charset=utf-8',
          });
          const name = `${base}.json`;
          if (onSaveCompanionFile) {
            await onSaveCompanionFile(name, blob, 'application/json;charset=utf-8');
          } else {
            downloadBlobAsFile(blob, name, 'application/json;charset=utf-8');
          }
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao exportar planilha: ${err.message}`
            : 'Falha ao exportar planilha.'
        );
      }
    };

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          if (isCsv) {
            const trimmed = trimEmptyEdges(sheets[0]?.rows ?? [['']]);
            const evalRows = trimmed.map((row, rI) =>
              row.map((val, cI) =>
                val.startsWith('=')
                  ? evaluateFormulaCell(sheets, 0, rI, cI)
                  : val
              )
            );
            return serializeCsvWithDelimiter(evalRows, csvDelimiter);
          }

          const ext = entry.extension.toLowerCase();
          const bookType: XLSX.BookType = ext === 'xls' ? 'biff8' : 'xlsx';
          return buildXlsxBytes(bookType);
        },
      }),
      [buildXlsxBytes, csvDelimiter, entry.extension, isCsv, sheets]
    );

    const activeCellRaw =
      activeSheet?.rows[selectedCell.row]?.[selectedCell.col] ?? '';
    const activeCellEvaluated =
      evaluatedGrid[selectedCell.row]?.[selectedCell.col] ?? '';
    const activeCellAddress = `${getColumnLabel(selectedCell.col)}${selectedCell.row + 1}`;
    const colCount = activeSheet?.rows[0]?.length ?? 0;

    const activeFilterCols = useMemo(
      () => Object.entries(columnFilters).filter(([, vals]) => vals.length >= 0),
      [columnFilters]
    );

    const visibleRowIndices = useMemo(() => {
      if (!activeSheet) return [];
      const q = searchFilter.trim().toLowerCase();
      const filterEntries = Object.entries(columnFilters);
      if (!q && filterEntries.length === 0) {
        return activeSheet.rows.map((_, idx) => idx);
      }
      return activeSheet.rows
        .map((row, idx) => ({ row, idx }))
        .filter(({ row, idx }) => {
          if (freezeFirstRow && idx === 0) return true;
          if (q) {
            const matchesSearch =
              row.some((cell) => cell.toLowerCase().includes(q)) ||
              (evaluatedGrid[idx] ?? []).some((cell) =>
                cell.toLowerCase().includes(q)
              );
            if (!matchesSearch) return false;
          }
          for (const [colKey, allowed] of filterEntries) {
            const c = Number(colKey);
            const val = (evaluatedGrid[idx]?.[c] ?? '').trim();
            if (!allowed.includes(val)) return false;
          }
          return true;
        })
        .map(({ idx }) => idx);
    }, [activeSheet, columnFilters, evaluatedGrid, freezeFirstRow, searchFilter]);

    const openColumnFilterMenu = useCallback(
      (cIdx: number) => {
        if (openColMenu === cIdx) {
          setOpenColMenu(null);
          return;
        }
        const startR = freezeFirstRow ? 1 : 0;
        const uniqueVals = new Set<string>();
        for (let r = startR; r < evaluatedGrid.length; r++) {
          uniqueVals.add((evaluatedGrid[r]?.[cIdx] ?? '').trim());
        }
        const existing = columnFilters[cIdx];
        setColFilterDraft(new Set(existing ?? Array.from(uniqueVals)));
        setColFilterQuery('');
        setOpenColMenu(cIdx);
      },
      [columnFilters, evaluatedGrid, freezeFirstRow, openColMenu]
    );

    const evaluateCondFmt = useCallback(
      (cIdx: number, displayVal: string): string => {
        const trimmed = displayVal.trim();
        for (const rule of condRules) {
          if (rule.col !== cIdx) continue;
          let matched = false;
          if (rule.op === 'contains') {
            matched =
              rule.value.trim() !== '' &&
              trimmed.toLowerCase().includes(rule.value.trim().toLowerCase());
          } else if (rule.op === '=') {
            const nCell = parseNumericValue(trimmed);
            const nTarget = parseNumericValue(rule.value);
            if (nCell !== null && nTarget !== null) {
              matched = nCell === nTarget;
            } else {
              matched = trimmed.toLowerCase() === rule.value.trim().toLowerCase();
            }
          } else {
            const nCell = parseNumericValue(trimmed);
            const nTarget = parseNumericValue(rule.value);
            if (nCell !== null && nTarget !== null) {
              matched = rule.op === '>' ? nCell > nTarget : nCell < nTarget;
            }
          }
          if (matched) {
            if (rule.tone === 'green') return 'bg-emerald-50/90 dark:bg-emerald-950/40';
            if (rule.tone === 'amber') return 'bg-amber-50/90 dark:bg-amber-950/40';
            return 'bg-red-50/90 dark:bg-red-950/40';
          }
        }
        return '';
      },
      [condRules]
    );

    // Smooth continuous row virtualization (Google Sheets style: scroll thousands of rows at 60fps without pagination jumps)
    const VIRTUAL_ROW_HEIGHT = 34;
    const VIRTUAL_OVERSCAN = 14;
    const totalPages = 1;
    const safePageIdx = Math.min(pageIndex, 0);

    const virtualWindow = useMemo(() => {
      const hasFrozenHeader = freezeFirstRow && visibleRowIndices[0] === 0;
      const bodyRows = hasFrozenHeader
        ? visibleRowIndices.slice(1)
        : visibleRowIndices;

      if (bodyRows.length <= 90) {
        return {
          frozenRowIdx: hasFrozenHeader ? 0 : null,
          rows: bodyRows,
          topSpacerPx: 0,
          bottomSpacerPx: 0,
        };
      }

      const scale = zoomPct / 100;
      const effectiveScrollTop = Math.max(0, virtualScroll.scrollTop / scale);
      const effectiveViewportH = Math.max(360, virtualScroll.viewportHeight / scale);

      const startIdx = Math.max(
        0,
        Math.floor(effectiveScrollTop / VIRTUAL_ROW_HEIGHT) - VIRTUAL_OVERSCAN
      );
      const visibleCount =
        Math.ceil(effectiveViewportH / VIRTUAL_ROW_HEIGHT) + VIRTUAL_OVERSCAN * 2;
      const endIdx = Math.min(bodyRows.length, startIdx + visibleCount);

      return {
        frozenRowIdx: hasFrozenHeader ? 0 : null,
        rows: bodyRows.slice(startIdx, endIdx),
        topSpacerPx: startIdx * VIRTUAL_ROW_HEIGHT,
        bottomSpacerPx: Math.max(0, (bodyRows.length - endIdx) * VIRTUAL_ROW_HEIGHT),
      };
    }, [freezeFirstRow, virtualScroll.scrollTop, virtualScroll.viewportHeight, visibleRowIndices, zoomPct]);

    const pagedRowIndices = useMemo(() => {
      return virtualWindow.frozenRowIdx !== null
        ? [virtualWindow.frozenRowIdx, ...virtualWindow.rows]
        : virtualWindow.rows;
    }, [virtualWindow]);

    // Formula autocomplete suggestions matching current '=...' prefix
    const formulaSuggestions = useMemo(() => {
      if (!formulaBarFocused) return [];
      const activeRaw = activeSheet?.rows[selectedCell.row]?.[selectedCell.col] ?? '';
      const match = /^=([A-ZÀ-Úa-zà-ú.]{1,14})$/.exec(activeRaw.trim());
      if (!match) return [];
      const token = match[1].toUpperCase();
      return SHEET_FORMULA_SUGGESTIONS.filter((item) =>
        item.name.startsWith(token)
      ).slice(0, 6);
    }, [activeSheet, formulaBarFocused, selectedCell.col, selectedCell.row]);

    // Quick Chart auto-series extraction
    const chartModel = useMemo(() => {
      if (!showChart || evaluatedGrid.length < 2) return null;
      const headerRow = evaluatedGrid[0] ?? [];
      const dataRows = evaluatedGrid
        .slice(1, 51)
        .filter((r) => r.some((c) => c.trim() !== ''));
      if (dataRows.length === 0) return null;

      // Identify numeric columns (excluding col 0 which is typically the label)
      const numericCols: { idx: number; label: string }[] = [];
      for (let c = 0; c < Math.min(colCount, 20); c++) {
        let numHits = 0;
        for (const r of dataRows.slice(0, 12)) {
          if (parseNumericValue(r[c] ?? '') !== null) numHits++;
        }
        if (numHits >= Math.max(1, Math.ceil(Math.min(dataRows.length, 12) * 0.5))) {
          numericCols.push({
            idx: c,
            label: (headerRow[c] ?? '').trim() || `Col ${getColumnLabel(c)}`,
          });
        }
      }
      const labelCol =
        numericCols.some((nc) => nc.idx === 0) && numericCols.length > 1
          ? -1
          : 0;
      const series = numericCols
        .filter((nc) => nc.idx !== labelCol)
        .slice(0, 4);
      if (series.length === 0) return null;

      const data = dataRows.map((row, idx) => {
        const entryObj: Record<string, string | number> = {
          name:
            labelCol >= 0 && (row[labelCol] ?? '').trim()
              ? (row[labelCol] ?? '').trim().slice(0, 22)
              : `Linha ${idx + 2}`,
        };
        for (const s of series) {
          entryObj[s.label] = parseNumericValue(row[s.idx] ?? '') ?? 0;
        }
        return entryObj;
      });
      return { data, series };
    }, [colCount, evaluatedGrid, showChart]);

    const handleExportChartPng = useCallback(async () => {
      if (!chartBoxRef.current || exportingChartPng) return;
      const svgEl = chartBoxRef.current.querySelector('svg');
      if (!svgEl) {
        onError('Nenhum gráfico renderizado para exportar.');
        return;
      }
      setExportingChartPng(true);
      try {
        const rect = svgEl.getBoundingClientRect();
        const w = Math.max(480, Math.round(rect.width || 720));
        const h = Math.max(240, Math.round(rect.height || 320));
        const cloned = svgEl.cloneNode(true) as SVGSVGElement;
        cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        cloned.setAttribute('width', String(w));
        cloned.setAttribute('height', String(h));
        const xml = new XMLSerializer().serializeToString(cloned);
        const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(svgBlob);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Falha ao rasterizar gráfico SVG.'));
            el.src = url;
          });
          const canvas = document.createElement('canvas');
          canvas.width = w * 2;
          canvas.height = h * 2;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Contexto 2D indisponível.');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(2, 2);
          ctx.drawImage(img, 0, 0, w, h);
          const pngBlob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('Falha ao gerar PNG.'))),
              'image/png'
            );
          });
          const base = entry.name.replace(/\.[^.]+$/, '');
          const fileName = `${base}_grafico.png`;
          if (onSaveCompanionFile) {
            await onSaveCompanionFile(fileName, pngBlob, 'image/png');
          } else {
            downloadBlobAsFile(pngBlob, fileName, 'image/png');
          }
        } finally {
          URL.revokeObjectURL(url);
        }
      } catch (err) {
        onError(
          err instanceof Error ? err.message : 'Erro ao exportar gráfico PNG.'
        );
      } finally {
        setExportingChartPng(false);
      }
    }, [entry.name, exportingChartPng, onError, onSaveCompanionFile]);

    const convertedPreviewText = useMemo(() => {
      if (!showDataConverter) return '';
      const trimmed = trimEmptyEdges(evaluatedGrid.length > 0 ? evaluatedGrid : [['']]);
      if (trimmed.length === 0) return '';
      const headers = (trimmed[0] ?? []).map(
        (h, i) => h.trim() || `Coluna_${getColumnLabel(i)}`
      );
      const dataRows = trimmed.slice(1).filter((r) => r.some((c) => c.trim() !== ''));

      if (convTargetFmt === 'csv') {
        return serializeCsvWithDelimiter(trimmed, csvDelimiter);
      }
      if (convTargetFmt === 'json') {
        const objs = dataRows.map((row) => {
          const obj: Record<string, string | number> = {};
          headers.forEach((h, i) => {
            const raw = row[i] ?? '';
            const n = parseNumericValue(raw);
            obj[h] = n !== null && raw.trim() !== '' ? n : raw;
          });
          return obj;
        });
        return JSON.stringify(objs, null, 2);
      }
      if (convTargetFmt === 'markdown') {
        const escapeMd = (v: string) => v.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
        const hdrLine = `| ${headers.map(escapeMd).join(' | ')} |`;
        const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
        const bodyLines = dataRows.map(
          (row) => `| ${headers.map((_, i) => escapeMd(row[i] ?? '')).join(' | ')} |`
        );
        return [hdrLine, sepLine, ...bodyLines].join('\n');
      }
      if (convTargetFmt === 'sql') {
        const safeIdent = (raw: string, fallback: string) => {
          const clean = raw
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9_]/g, '_')
            .replace(/^_+|_+$/g, '');
          return clean ? (/^[0-9]/.test(clean) ? `t_${clean}` : clean) : fallback;
        };
        const tableIdent = safeIdent(convSqlTable, 'registros');
        const colIdents = headers.map((h, i) => safeIdent(h, `col_${i + 1}`));
        const lines = dataRows.slice(0, 500).map((row) => {
          const vals = colIdents.map((_, i) => {
            const raw = (row[i] ?? '').trim();
            if (!raw) return 'NULL';
            const n = parseNumericValue(raw);
            if (n !== null && /^-?\d+([.,]\d+)?$/.test(raw)) {
              return String(n);
            }
            return `'${raw.replace(/'/g, "''")}'`;
          });
          return `INSERT INTO ${tableIdent} (${colIdents.join(', ')}) VALUES (${vals.join(', ')});`;
        });
        return lines.join('\n') || `-- Sem linhas de dados para ${tableIdent}`;
      }
      return `Planilha Excel (.xlsx) pronta para exportação: ${trimmed.length} linhas × ${headers.length} colunas.`;
    }, [convSqlTable, convTargetFmt, csvDelimiter, evaluatedGrid, showDataConverter]);

    const handleSaveConvertedOutput = useCallback(async () => {
      const base = entry.name.replace(/\.[^.]+$/, '');
      if (convTargetFmt === 'xlsx') {
        await handleQuickExport('xlsx');
        return;
      }
      const extMap = {
        json: { ext: 'json', mime: 'application/json;charset=utf-8' },
        csv: { ext: 'csv', mime: 'text/csv;charset=utf-8' },
        markdown: { ext: 'md', mime: 'text/markdown;charset=utf-8' },
        sql: { ext: 'sql', mime: 'text/plain;charset=utf-8' },
      } as const;
      const meta = extMap[convTargetFmt];
      const fileName = `${base}.${meta.ext}`;
      const blob = new Blob([convertedPreviewText], { type: meta.mime });
      if (onSaveCompanionFile) {
        await onSaveCompanionFile(fileName, blob, meta.mime);
      } else {
        downloadBlobAsFile(blob, fileName, meta.mime);
      }
    }, [convTargetFmt, convertedPreviewText, entry.name, handleQuickExport, onSaveCompanionFile]);

    const handleImportStructuredTextToTab = useCallback(() => {
      const raw = convImportText.trim();
      if (!raw) return;
      try {
        let importedRows: string[][] = [];
        if (raw.startsWith('[') || raw.startsWith('{')) {
          const parsed = JSON.parse(raw);
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          const keySet = new Set<string>();
          arr.forEach((item) => {
            if (item && typeof item === 'object') {
              Object.keys(item as Record<string, unknown>).forEach((k) => keySet.add(k));
            }
          });
          const keys = Array.from(keySet);
          if (keys.length === 0) throw new Error('JSON sem colunas reconhecíveis.');
          importedRows.push(keys);
          arr.forEach((item) => {
            const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
            importedRows.push(
              keys.map((k) =>
                rec[k] === undefined || rec[k] === null ? '' : String(rec[k])
              )
            );
          });
        } else if (raw.split(/\r?\n/).some((line) => line.trim().startsWith('|'))) {
          const lines = raw
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.startsWith('|'));
          importedRows = lines
            .filter((l) => !/^\|[\s:|-]+\|$/.test(l))
            .map((l) =>
              l
                .replace(/^\|/, '')
                .replace(/\|$/, '')
                .split('|')
                .map((cell) => cell.trim())
            );
        } else {
          const delim = detectCsvDelimiter(raw);
          importedRows = parseCsvWithDelimiter(raw, delim);
        }

        if (importedRows.length === 0) {
          throw new Error('Nenhuma linha válida encontrada.');
        }

        if (isCsv) {
          commitSheets(() => [{ name: 'CSV', rows: normalizeGrid(importedRows) }]);
          setActiveSheetIdx(0);
        } else {
          const tabName = `Import_${sheets.length + 1}`;
          commitSheets((prev) => [
            ...prev,
            { name: tabName, rows: normalizeGrid(importedRows) },
          ]);
          setActiveSheetIdx(sheets.length);
        }
        setConvImportText('');
        setShowDataConverter(false);
      } catch (err) {
        onError(
          err instanceof Error ? err.message : 'Não foi possível importar os dados.'
        );
      }
    }, [commitSheets, convImportText, isCsv, onError, sheets.length]);

    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-3 bg-white dark:bg-slate-900 text-sm text-slate-600 dark:text-slate-300 px-6">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
          <div className="text-center space-y-1.5 max-w-sm w-full">
            <p className="text-xs font-medium">{loadProgress.label}</p>
            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all duration-150"
                style={{ width: `${Math.max(8, loadProgress.percent)}%` }}
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => loadAbortRef.current?.abort()}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancelar carregamento
          </button>
        </div>
      );
    }

    const autoFns = [
      { fn: 'SOMA', label: 'SOMA' },
      { fn: 'MÉDIA', label: 'MÉDIA' },
      { fn: 'MEDIANA', label: 'MEDIANA' },
      { fn: 'MÍN', label: 'MÍN' },
      { fn: 'MÁX', label: 'MÁX' },
      { fn: 'CONT.NÚM', label: 'CONT.NÚM' },
    ];
    const sheetMenus: MenuBarMenu[] = [
      {
        label: 'Arquivo',
        items: [
          { label: 'Baixar como Excel (.xlsx)', onSelect: () => void handleQuickExport('xlsx') },
          { label: 'Baixar como CSV (ponto e vírgula)', onSelect: () => void handleQuickExport('csv-semi') },
          { label: 'Baixar como CSV (vírgula)', onSelect: () => void handleQuickExport('csv-comma') },
          { label: 'Baixar como JSON', onSelect: () => void handleQuickExport('json') },
        ],
      },
      {
        label: 'Editar',
        items: [
          { label: 'Desfazer', shortcut: 'Ctrl+Z', onSelect: handleUndo },
          { label: 'Refazer', shortcut: 'Ctrl+Y', onSelect: handleRedo },
          'separator',
          { label: 'Excluir linha selecionada', onSelect: removeSelectedRow },
          { label: 'Excluir coluna selecionada', onSelect: removeSelectedColumn },
        ],
      },
      {
        label: 'Ver',
        items: [
          { label: 'Congelar a primeira linha', checked: freezeFirstRow, onSelect: () => setFreezeFirstRow((v) => !v) },
          { label: 'Mostrar linhas de grade', checked: showGridlines, onSelect: () => setShowGridlines((v) => !v) },
          { label: 'Quebrar texto nas células', checked: wrapTextGlobal, onSelect: () => setWrapTextGlobal((v) => !v) },
          { label: 'Autoajustar todas as colunas ao texto', onSelect: autoFitAllColumns },
          'separator',
          ...([75, 90, 100, 125, 150] as const).map((z) => ({
            label: `Zoom ${z}%`,
            checked: zoomPct === z,
            onSelect: () => setZoomPct(z),
          })),
          'separator',
          { label: 'Gráfico', checked: showChart, onSelect: () => setShowChart((v) => !v) },
        ],
      },
      {
        label: 'Inserir',
        items: [
          { label: 'Linha abaixo', onSelect: addRow },
          { label: 'Coluna à direita', onSelect: addColumn },
          'separator',
          { label: 'Nova aba', onSelect: addNewTab },
          { label: 'Duplicar esta aba', onSelect: duplicateActiveTab },
          'separator',
          ...autoFns.map((f) => ({ label: `Função ${f.label}`, onSelect: () => insertAutoFormula(f.fn) })),
        ],
      },
      {
        label: 'Formatar',
        items: [
          { label: 'Autoajustar coluna selecionada', onSelect: () => autoFitColumn(selectedCell.col) },
          { label: 'Autoajustar todas as colunas', onSelect: autoFitAllColumns },
          { label: 'Quebrar texto automaticamente', checked: wrapTextGlobal, onSelect: () => setWrapTextGlobal((v) => !v) },
          { label: 'Autoajustar largura ao digitar/colar', checked: autoFitOnEdit, onSelect: () => setAutoFitOnEdit((v) => !v) },
          'separator',
          { label: 'Formatação condicional…', onSelect: () => { setMobileToolbarOpen(true); setActiveMenu('condfmt'); } },
        ],
      },
      {
        label: 'Dados',
        items: [
          { label: 'Classificar coluna de A a Z', onSelect: () => sortByActiveColumn('asc') },
          { label: 'Classificar coluna de Z a A', onSelect: () => sortByActiveColumn('desc') },
          'separator',
          {
            label: 'Remover todos os filtros',
            disabled: Object.keys(columnFilters).length === 0,
            onSelect: () => {
              setColumnFilters({});
              setPageIndex(0);
            },
          },
        ],
      },
      {
        label: 'Ferramentas',
        items: [{ label: 'Converter dados (CSV, JSON, Markdown, SQL)…', onSelect: () => setShowDataConverter(true) }],
      },
    ];

    return (
      <div ref={sheetRootRef} className="flex flex-col h-full bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2 px-3 pt-1 bg-slate-50/70 dark:bg-slate-900/80 shrink-0">
          <MenuBar
            menus={sheetMenus}
            ariaLabel="Menu da planilha"
            trailing={
              <button
                type="button"
                onClick={() => setMobileToolbarOpen((v) => !v)}
                aria-expanded={mobileToolbarOpen}
                aria-label={mobileToolbarOpen ? 'Ocultar barra de ferramentas' : 'Mostrar barra de ferramentas'}
                className={`md:hidden ml-auto shrink-0 w-9 h-8 rounded-md text-[13px] font-semibold border ${mobileToolbarOpen ? 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/60 dark:text-blue-200 dark:border-blue-800' : 'text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'}`}
              >
                Σ
              </button>
            }
          />
        </div>
        {/* Sheet Action Toolbar */}
        <div className={`${mobileToolbarOpen ? 'flex' : 'hidden'} md:flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 shrink-0`}>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyPast.length === 0}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
              title="Desfazer (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyFuture.length === 0}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
              title="Refazer (Ctrl+Y)"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

            <button
              type="button"
              onClick={addRow}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Rows3 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>+ Linha</span>
            </button>
            <button
              type="button"
              onClick={addColumn}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Columns3 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>+ Coluna</span>
            </button>
            <button
              type="button"
              onClick={removeSelectedRow}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 whitespace-nowrap"
              title={`Remover linha ${selectedCell.row + 1}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>L{selectedCell.row + 1}</span>
            </button>
            <button
              type="button"
              onClick={removeSelectedColumn}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 whitespace-nowrap"
              title={`Remover coluna ${getColumnLabel(selectedCell.col)}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{getColumnLabel(selectedCell.col)}</span>
            </button>

            <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

            {/* AutoSum Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setActiveMenu((m) => (m === 'autosum' ? null : 'autosum'))
                }
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                title="Inserir fórmula rápida na célula ativa"
              >
                <Sigma className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>AutoSoma</span>
              </button>
              {activeMenu === 'autosum' && (
                <div className="absolute left-0 top-full mt-1 z-30 w-44 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg text-xs">
                  {[
                    { fn: 'SOMA', label: 'Soma (=SOMA)' },
                    { fn: 'MÉDIA', label: 'Média (=MÉDIA)' },
                    { fn: 'MEDIANA', label: 'Mediana (=MEDIANA)' },
                    { fn: 'MÍN', label: 'Mínimo (=MÍN)' },
                    { fn: 'MÁX', label: 'Máximo (=MÁX)' },
                    { fn: 'CONT.NÚM', label: 'Contar números' },
                  ].map((item) => (
                    <button
                      key={item.fn}
                      type="button"
                      onClick={() => insertAutoFormula(item.fn)}
                      className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => sortByActiveColumn('asc')}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
              title={`Ordenar coluna ${getColumnLabel(selectedCell.col)} (A → Z / Menor → Maior)`}
            >
              <ArrowUpAZ className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => sortByActiveColumn('desc')}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
              title={`Ordenar coluna ${getColumnLabel(selectedCell.col)} (Z → A / Maior → Menor)`}
            >
              <ArrowDownZA className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setFreezeFirstRow((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                freezeFirstRow
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
              title="Congelar primeira linha ao rolar"
            >
              <Pin className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Congelar 1ª</span>
            </button>

            <button
              type="button"
              onClick={() => setWrapTextGlobal((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                wrapTextGlobal
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
              title="Quebrar texto longo em múltiplas linhas nas células"
            >
              <WrapText className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Quebrar texto</span>
            </button>

            <button
              type="button"
              onClick={autoFitAllColumns}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              title="Ajustar largura de todas as colunas automaticamente ao conteúdo de texto"
            >
              <MoveHorizontal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden xl:inline">Autoajustar</span>
            </button>

            <button
              type="button"
              onClick={() => setShowChart((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                showChart
                  ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
              title="Gerar gráfico rápido a partir da planilha"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Gráfico</span>
            </button>

            {/* Conditional Formatting Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNewRuleCol(selectedCell.col);
                  setActiveMenu((m) => (m === 'condfmt' ? null : 'condfmt'));
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  condRules.length > 0 || activeMenu === 'condfmt'
                    ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
                title="Regras de formatação condicional por coluna"
              >
                <Highlighter className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Formatação</span>
                {condRules.length > 0 && (
                  <span className="px-1 rounded bg-amber-200/80 dark:bg-amber-900 text-[11px] tabular-nums">
                    {condRules.length}
                  </span>
                )}
              </button>
              {activeMenu === 'condfmt' && (
                <div className="absolute left-0 top-full mt-1 z-30 w-80 p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl text-xs space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      Formatação condicional
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveMenu(null)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={newRuleCol}
                      onChange={(e) => setNewRuleCol(Number(e.target.value))}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                    >
                      {Array.from({ length: colCount }).map((_, idx) => (
                        <option key={idx} value={idx}>
                          Coluna {getColumnLabel(idx)}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newRuleOp}
                      onChange={(e) => setNewRuleOp(e.target.value as CondFmtRule['op'])}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                    >
                      <option value=">">Maior que (&gt;)</option>
                      <option value="<">Menor que (&lt;)</option>
                      <option value="=">Igual a (=)</option>
                      <option value="contains">Contém</option>
                    </select>
                    <input
                      type="text"
                      value={newRuleVal}
                      onChange={(e) => setNewRuleVal(e.target.value)}
                      placeholder="Valor..."
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                    />
                    <select
                      value={newRuleTone}
                      onChange={(e) => setNewRuleTone(e.target.value as CondFmtRule['tone'])}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                    >
                      <option value="green">Verde</option>
                      <option value="amber">Âmbar</option>
                      <option value="red">Vermelho</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setCondRules((prev) => [
                        ...prev,
                        {
                          id: `cf-${Date.now()}`,
                          col: newRuleCol,
                          op: newRuleOp,
                          value: newRuleVal,
                          tone: newRuleTone,
                        },
                      ]);
                    }}
                    className="w-full py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium"
                  >
                    + Adicionar regra
                  </button>

                  {condRules.length > 0 && (
                    <div className="max-h-36 overflow-y-auto space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                      {condRules.map((rule) => (
                        <div
                          key={rule.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-50 dark:bg-slate-800/80"
                        >
                          <span className="truncate text-slate-700 dark:text-slate-200">
                            Col {getColumnLabel(rule.col)}{' '}
                            <strong>{rule.op === 'contains' ? 'contém' : rule.op}</strong>{' '}
                            {rule.value || '""'} ({rule.tone === 'green' ? 'Verde' : rule.tone === 'amber' ? 'Âmbar' : 'Vermelho'})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setCondRules((prev) => prev.filter((r) => r.id !== rule.id))
                            }
                            className="text-slate-400 hover:text-red-600 shrink-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {activeFilterCols.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setColumnFilters({});
                  setOpenColMenu(null);
                  setPageIndex(0);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 whitespace-nowrap"
                title="Remover todos os filtros de coluna"
              >
                <Filter className="w-3 h-3" />
                <span>Limpar filtros ({activeFilterCols.length})</span>
                <X className="w-3 h-3" />
              </button>
            )}

            {/* Quick Export Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setActiveMenu((m) => (m === 'export' ? null : 'export'))
                }
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar</span>
              </button>
              {activeMenu === 'export' && (
                <div className="absolute left-0 top-full mt-1 z-30 w-44 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg text-xs">
                  <button
                    type="button"
                    onClick={() => void handleQuickExport('xlsx')}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickExport('csv-semi')}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    CSV BR (separador ;)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickExport('csv-comma')}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    CSV Padrão (separador ,)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickExport('json')}
                    className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    Dados JSON (.json)
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setActiveMenu(null);
                setShowDataConverter(true);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              title="Conversor estruturado CSV ↔ JSON ↔ XLSX ↔ Markdown ↔ SQL"
            >
              <ArrowRightLeft className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden lg:inline">Converter dados</span>
            </button>

            {isCsv && (
              <div className="inline-flex items-center gap-1.5 ml-1 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setCsvDelimiter(',');
                      onDirtyChange(true);
                    }}
                    className={`px-2 py-0.5 font-mono text-xs ${
                      csvDelimiter === ','
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                    title="Separador vírgula"
                  >
                    ,
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCsvDelimiter(';');
                      onDirtyChange(true);
                    }}
                    className={`px-2 py-0.5 font-mono text-xs ${
                      csvDelimiter === ';'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                    title="Separador ponto e vírgula"
                  >
                    ;
                  </button>
                </div>
                <select
                  value={csvEncoding}
                  onChange={(e) =>
                    setCsvEncodingOverride(e.target.value as SupportedTextEncoding)
                  }
                  aria-label="Codificação do CSV"
                  title="Alterar codificação do CSV"
                  className="px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] text-slate-700 dark:text-slate-200 focus:outline-none"
                >
                  {(Object.keys(ENCODING_LABELS) as SupportedTextEncoding[]).map(
                    (enc) => (
                      <option key={enc} value={enc}>
                        {ENCODING_LABELS[enc]}
                        {enc === csvDetectedEncoding && !csvEncodingOverride
                          ? ' (auto)'
                          : ''}
                      </option>
                    )
                  )}
                </select>
              </div>
            )}
          </div>

          <div className="relative w-48">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => {
                setSearchFilter(e.target.value);
                setPageIndex(0);
              }}
              placeholder="Filtrar linhas..."
              className="w-full pl-8 pr-7 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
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

        {csvTruncated && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 shrink-0">
            <span>
              CSV grande — exibindo as primeiras 50.000 linhas em leitura rápida.
            </span>
            <button
              type="button"
              onClick={() => setForceFullCsv(true)}
              className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium"
            >
              Carregar todas as linhas
            </button>
          </div>
        )}

        {/* Formula Bar */}
        <div className="relative flex items-start gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
          <div className="min-w-16 px-2 text-center text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 py-1 rounded border border-slate-200 dark:border-slate-700 tabular-nums shrink-0">
            {normRange.rMin !== normRange.rMax || normRange.cMin !== normRange.cMax
              ? `${getColumnLabel(normRange.cMin)}${normRange.rMin + 1}:${getColumnLabel(normRange.cMax)}${normRange.rMax + 1}`
              : activeCellAddress}
          </div>
          <span className="text-xs font-mono text-slate-400 select-none shrink-0 py-1">
            fx
          </span>
          {formulaBarExpanded || activeCellRaw.includes('\n') || activeCellRaw.length > 110 ? (
            <textarea
              value={activeCellRaw}
              rows={formulaBarExpanded ? 3 : 2}
              onFocus={() => setFormulaBarFocused(true)}
              onChange={(e) => {
                updateCell(selectedCell.row, selectedCell.col, e.target.value);
                if (
                  editingCell &&
                  editingCell.row === selectedCell.row &&
                  editingCell.col === selectedCell.col
                ) {
                  setEditDraft(e.target.value);
                }
              }}
              onBlur={() => {
                setFormulaBarFocused(false);
                if (!activeCellRaw.startsWith('=')) {
                  maybeExpandColumnForValue(selectedCell.col, activeCellRaw);
                } else {
                  maybeExpandColumnForValue(selectedCell.col, activeCellEvaluated);
                }
              }}
              placeholder="Valor ou fórmula (=SOMA, =MÉDIA, =SE, =SOMASE, =CONT.SE, =ARRED, =CONCAT, aba!A1)..."
              className="flex-1 px-2.5 py-1 text-xs font-mono bg-slate-50/60 dark:bg-slate-800/40 text-slate-900 dark:text-slate-100 focus:outline-none focus:bg-slate-50 dark:focus:bg-slate-800/70 rounded resize-y min-h-[28px]"
            />
          ) : (
            <input
              type="text"
              value={activeCellRaw}
              onFocus={() => setFormulaBarFocused(true)}
              onChange={(e) => {
                updateCell(selectedCell.row, selectedCell.col, e.target.value);
                if (
                  editingCell &&
                  editingCell.row === selectedCell.row &&
                  editingCell.col === selectedCell.col
                ) {
                  setEditDraft(e.target.value);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Tab' && formulaSuggestions.length > 0) {
                  e.preventDefault();
                  const chosen = `=${formulaSuggestions[0].name}(`;
                  updateCell(selectedCell.row, selectedCell.col, chosen);
                  return;
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setFormulaBarFocused(false);
                  maybeExpandColumnForValue(
                    selectedCell.col,
                    activeCellRaw.startsWith('=') ? activeCellEvaluated : activeCellRaw
                  );
                  gridContainerRef.current?.focus();
                }
              }}
              onBlur={() => {
                setFormulaBarFocused(false);
                maybeExpandColumnForValue(
                  selectedCell.col,
                  activeCellRaw.startsWith('=') ? activeCellEvaluated : activeCellRaw
                );
              }}
              placeholder="Valor ou fórmula (=SOMA, =MÉDIA, =SE, =SOMASE, =CONT.SE, =ARRED, =CONCAT, aba!A1)..."
              className="flex-1 px-2.5 py-1 text-xs font-mono bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none focus:bg-slate-50 dark:focus:bg-slate-800/60 rounded"
            />
          )}
          {activeCellRaw.startsWith('=') && (
            <span className="text-xs text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap shrink-0 py-1">
              = {activeCellEvaluated}
            </span>
          )}
          <button
            type="button"
            onClick={() => setFormulaBarExpanded((v) => !v)}
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            title={formulaBarExpanded ? 'Recolher barra de fórmula' : 'Expandir barra de fórmula para textos longos'}
            aria-label={formulaBarExpanded ? 'Recolher barra de fórmula' : 'Expandir barra de fórmula'}
          >
            {formulaBarExpanded ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          {formulaSuggestions.length > 0 && (
            <div
              role="listbox"
              aria-label="Sugestões de fórmulas"
              className="absolute left-24 top-full mt-1 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1 overflow-hidden"
            >
              {formulaSuggestions.map((s) => (
                <button
                  key={s.name}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    updateCell(selectedCell.row, selectedCell.col, `=${s.name}(`);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-blue-700 dark:text-blue-300">
                      {s.name}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 truncate">
                      {s.syntax}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {s.desc}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Quick Chart Drawer */}
        {showChart && (
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 shrink-0">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Visualização Rápida ({activeSheet?.name})
                </span>
                <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                  <button
                    type="button"
                    onClick={() => setChartType('bar')}
                    className={`px-2 py-0.5 ${
                      chartType === 'bar'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Barras
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartType('line')}
                    className={`px-2 py-0.5 ${
                      chartType === 'line'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Linhas
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartType('area')}
                    className={`px-2 py-0.5 ${
                      chartType === 'area'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Área
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartType('pie')}
                    className={`px-2 py-0.5 ${
                      chartType === 'pie'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Pizza
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {chartModel && (
                  <button
                    type="button"
                    disabled={exportingChartPng}
                    onClick={() => void handleExportChartPng()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                    title="Exportar gráfico como imagem PNG"
                  >
                    {exportingChartPng ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ImageDown className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    )}
                    <span>Exportar PNG</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowChart(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            {chartModel ? (
              <div ref={chartBoxRef} className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {chartType === 'bar' ? (
                    <BarChart data={chartModel.data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.4} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      {chartModel.series.map((s, idx) => (
                        <Bar
                          key={s.label}
                          dataKey={s.label}
                          fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          radius={[3, 3, 0, 0]}
                        />
                      ))}
                    </BarChart>
                  ) : chartType === 'line' ? (
                    <LineChart data={chartModel.data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.4} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      {chartModel.series.map((s, idx) => (
                        <Line
                          key={s.label}
                          type="monotone"
                          dataKey={s.label}
                          stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                          strokeWidth={2}
                          dot={{ r: 3 }}
                        />
                      ))}
                    </LineChart>
                  ) : chartType === 'area' ? (
                    <AreaChart data={chartModel.data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.4} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      {chartModel.series.map((s, idx) => (
                        <Area
                          key={s.label}
                          type="monotone"
                          dataKey={s.label}
                          stroke={CHART_COLORS[idx % CHART_COLORS.length]}
                          fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          fillOpacity={0.22}
                          strokeWidth={2}
                        />
                      ))}
                    </AreaChart>
                  ) : (
                    <PieChart>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Pie
                        data={chartModel.data
                          .map((row) => ({
                            name: String(row.name),
                            value: Math.abs(Number(row[chartModel.series[0].label] ?? 0)),
                          }))
                          .filter((d) => d.value > 0)}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        outerRadius={76}
                      >
                        {chartModel.data.map((_, idx) => (
                          <Cell
                            key={`cell-${idx}`}
                            fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          />
                        ))}
                      </Pie>
                    </PieChart>
                  )}
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-4 text-center">
                Adicione cabeçalhos na linha 1 e pelo menos uma coluna numérica para gerar o gráfico automaticamente.
              </p>
            )}
          </div>
        )}

        {/* Spreadsheet Grid */}
        <div
          ref={gridContainerRef}
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (scrollRafRef.current !== null) return;
            scrollRafRef.current = window.requestAnimationFrame(() => {
              scrollRafRef.current = null;
              setVirtualScroll((prev) =>
                Math.abs(prev.scrollTop - el.scrollTop) < 8 &&
                Math.abs(prev.viewportHeight - el.clientHeight) < 8
                  ? prev
                  : {
                      scrollTop: el.scrollTop,
                      viewportHeight: el.clientHeight || 720,
                    }
              );
            });
          }}
          onKeyDown={(e) => {
            if (!activeSheet || editingCell) return;
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
              return;
            }
            if (e.key === 'F2' || e.key === 'Enter') {
              e.preventDefault();
              startEditingCell(selectedCell.row, selectedCell.col);
              return;
            }
            if (e.key === 'Tab') {
              e.preventDefault();
              const nextCol = e.shiftKey
                ? Math.max(0, selectedCell.col - 1)
                : Math.min(colCount - 1, selectedCell.col + 1);
              selectSingleCell(selectedCell.row, nextCol);
              return;
            }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              const dRow = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
              const dCol = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
              const nextRow = Math.max(0, Math.min(activeSheet.rows.length - 1, selectedCell.row + dRow));
              const nextCol = Math.max(0, Math.min(colCount - 1, selectedCell.col + dCol));
              if (e.shiftKey) {
                setSelectionRange((prev) => ({
                  start: prev.start,
                  end: { row: nextRow, col: nextCol },
                }));
                setSelectedCell({ row: nextRow, col: nextCol });
              } else {
                selectSingleCell(nextRow, nextCol);
              }
              return;
            }
            if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
              e.preventDefault();
              startEditingCell(selectedCell.row, selectedCell.col, e.key);
            }
          }}
          className="flex-1 overflow-auto relative select-none focus:outline-none"
        >
          {(() => {
            const totalTableWidth =
              48 +
              Array.from({ length: colCount }).reduce<number>(
                (sum, _, idx) => sum + (colWidths[idx] ?? SHEET_DEFAULT_COL_WIDTH),
                0
              );
            return (
              <table
                className="border-collapse table-fixed"
                style={{
                  width: `${totalTableWidth}px`,
                  minWidth: `${totalTableWidth}px`,
                  ...(zoomPct !== 100 ? { zoom: zoomPct / 100 } : {}),
                }}
              >
                <colgroup>
                  <col style={{ width: '48px', minWidth: '48px' }} />
                  {Array.from({ length: colCount }).map((_, idx) => {
                    const w = colWidths[idx] ?? SHEET_DEFAULT_COL_WIDTH;
                    return <col key={idx} style={{ width: `${w}px`, minWidth: `${w}px` }} />;
                  })}
                </colgroup>
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th className="w-12 h-8 bg-slate-100 dark:bg-slate-800 border-b border-r border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-400 select-none sticky left-0 z-30" />
                    {Array.from({ length: colCount }).map((_, cIdx) => {
                      const width = colWidths[cIdx] ?? SHEET_DEFAULT_COL_WIDTH;
                      const inSelectedCols =
                        cIdx >= normRange.cMin && cIdx <= normRange.cMax;
                      const hasColFilter = Boolean(columnFilters[cIdx]);
                      const isColWrapped = Boolean(wrapTextCols[cIdx]);
                      const isMenuOpen = openColMenu === cIdx;
                      const uniqueValues = isMenuOpen
                        ? Array.from(
                            new Set(
                              evaluatedGrid
                                .slice(freezeFirstRow ? 1 : 0)
                                .map((r) => (r[cIdx] ?? '').trim())
                            )
                          )
                            .filter((v) =>
                              colFilterQuery.trim()
                                ? (v || '(Vazio)')
                                    .toLowerCase()
                                    .includes(colFilterQuery.trim().toLowerCase())
                                : true
                            )
                            .slice(0, 120)
                        : [];
                      return (
                        <th
                          key={cIdx}
                          style={{ width: `${width}px`, minWidth: `${width}px` }}
                          className={`relative h-8 px-2 text-xs font-mono font-semibold border-b border-r border-slate-200 dark:border-slate-700 select-none ${
                            inSelectedCols
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-center gap-1 pr-1.5">
                            <span>{getColumnLabel(cIdx)}</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openColumnFilterMenu(cIdx);
                              }}
                              className={`p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 ${
                                hasColFilter
                                  ? 'text-blue-600 dark:text-blue-400'
                                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                              }`}
                              title={`Opções e filtro da coluna ${getColumnLabel(cIdx)}`}
                            >
                              {hasColFilter ? (
                                <Filter className="w-3 h-3" />
                              ) : (
                                <ChevronDown className="w-3 h-3" />
                              )}
                            </button>
                          </div>

                          {resizingColIndicator?.colIdx === cIdx && (
                            <div className="absolute right-0 -bottom-6 z-50 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[11px] font-mono tabular-nums whitespace-nowrap pointer-events-none shadow-md">
                              {resizingColIndicator.width} px
                            </div>
                          )}

                          {isMenuOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`absolute top-full mt-0.5 ${
                                cIdx >= Math.max(1, colCount - 2) ? 'right-0' : 'left-0'
                              } z-40 w-56 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl text-left font-sans font-normal text-xs space-y-1.5`}
                            >
                              <div className="flex items-center justify-between pb-1 border-b border-slate-100 dark:border-slate-800">
                                <span className="font-semibold text-slate-800 dark:text-slate-100">
                                  Coluna {getColumnLabel(cIdx)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setOpenColMenu(null)}
                                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  sortByColumn(cIdx, 'asc');
                                  setOpenColMenu(null);
                                }}
                                className="w-full text-left px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                              >
                                Ordenar A → Z
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  sortByColumn(cIdx, 'desc');
                                  setOpenColMenu(null);
                                }}
                                className="w-full text-left px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                              >
                                Ordenar Z → A
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  autoFitColumn(cIdx);
                                  setOpenColMenu(null);
                                }}
                                className="w-full text-left px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                              >
                                Autoajustar largura ao texto
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setWrapTextColsBySheet((prev) => ({
                                    ...prev,
                                    [activeSheetIdx]: {
                                      ...(prev[activeSheetIdx] ?? {}),
                                      [cIdx]: !isColWrapped,
                                    },
                                  }));
                                  setOpenColMenu(null);
                                }}
                                className="w-full flex items-center justify-between text-left px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                              >
                                <span>Quebrar texto nesta coluna</span>
                                {(isColWrapped || wrapTextGlobal) && (
                                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                                )}
                              </button>

                              <div className="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                                <input
                                  type="text"
                                  value={colFilterQuery}
                                  onChange={(e) => setColFilterQuery(e.target.value)}
                                  placeholder="Buscar valor..."
                                  className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                                />
                                <div className="max-h-36 overflow-y-auto space-y-0.5 pr-1">
                                  {uniqueValues.map((val) => {
                                    const checked = colFilterDraft?.has(val) ?? true;
                                    return (
                                      <label
                                        key={val || '__empty__'}
                                        className="flex items-center gap-1.5 px-1 py-0.5 rounded hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer text-slate-700 dark:text-slate-200"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => {
                                            setColFilterDraft((prev) => {
                                              const next = new Set(prev ?? []);
                                              if (next.has(val)) next.delete(val);
                                              else next.add(val);
                                              return next;
                                            });
                                          }}
                                          className="rounded border-slate-300"
                                        />
                                        <span className="truncate">
                                          {val || '(Vazio)'}
                                        </span>
                                      </label>
                                    );
                                  })}
                                </div>
                                <div className="flex items-center gap-1.5 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const selected = Array.from(colFilterDraft ?? []);
                                      setColumnFilters((prev) => ({
                                        ...prev,
                                        [cIdx]: selected,
                                      }));
                                      setPageIndex(0);
                                      setOpenColMenu(null);
                                    }}
                                    className="flex-1 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium"
                                  >
                                    Aplicar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setColumnFilters((prev) => {
                                        const next = { ...prev };
                                        delete next[cIdx];
                                        return next;
                                      });
                                      setPageIndex(0);
                                      setOpenColMenu(null);
                                    }}
                                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    Limpar
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}

                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              resizingRef.current = {
                                colIdx: cIdx,
                                startX: e.clientX,
                                startWidth: width,
                              };
                              setResizingColIndicator({ colIdx: cIdx, width });
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              autoFitColumn(cIdx);
                            }}
                            className="absolute top-0 right-0 w-2 h-full cursor-col-resize hover:bg-blue-500/60"
                            title="Arraste para redimensionar ou duplo clique para ajustar largura ao texto"
                          />
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {pagedRowIndices.map((rIdx, mapPos) => {
                    const row = activeSheet!.rows[rIdx];
                    const isFrozenRow = freezeFirstRow && rIdx === 0;
                    const showTopSpacerBefore =
                      virtualWindow.topSpacerPx > 0 &&
                      ((virtualWindow.frozenRowIdx !== null && mapPos === 1) ||
                        (virtualWindow.frozenRowIdx === null && mapPos === 0));
                    const inSelectedRows =
                      rIdx >= normRange.rMin && rIdx <= normRange.rMax;
                    const customRowHeight = rowHeights[rIdx];

                    const rowEl = (
                      <tr
                        key={rIdx}
                        style={customRowHeight ? { height: `${customRowHeight}px` } : undefined}
                        className={
                          isFrozenRow ? 'sticky top-8 z-10 shadow-xs' : undefined
                        }
                      >
                        <td
                          className={`relative w-12 min-h-8 text-center text-xs font-mono tabular-nums border-b border-r border-slate-200 dark:border-slate-700 select-none sticky left-0 z-10 align-middle ${
                            inSelectedRows
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                              : isFrozenRow
                                ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold'
                                : 'bg-slate-50 dark:bg-slate-900 text-slate-400'
                          }`}
                        >
                          <span>{rIdx + 1}</span>
                          <div
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              const trEl = e.currentTarget.closest('tr');
                              rowResizingRef.current = {
                                rowIdx: rIdx,
                                startY: e.clientY,
                                startHeight: customRowHeight ?? (trEl?.getBoundingClientRect().height || 34),
                              };
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setRowHeightsBySheet((prev) => {
                                const sheetRows = { ...(prev[activeSheetIdx] ?? {}) };
                                delete sheetRows[rIdx];
                                return { ...prev, [activeSheetIdx]: sheetRows };
                              });
                            }}
                            className="absolute left-0 bottom-0 w-full h-1.5 cursor-row-resize hover:bg-blue-500/60"
                            title="Arraste para ajustar altura da linha ou duplo clique para automático"
                          />
                        </td>
                        {row.map((cellVal, cIdx) => {
                          const isPrimarySelected =
                            selectedCell.row === rIdx && selectedCell.col === cIdx;
                          const isInRange =
                            rIdx >= normRange.rMin &&
                            rIdx <= normRange.rMax &&
                            cIdx >= normRange.cMin &&
                            cIdx <= normRange.cMax;
                          const isRangeBottomRight =
                            rIdx === normRange.rMax && cIdx === normRange.cMax;
                          const isInFillPreview = Boolean(
                            fillDrag &&
                              (() => {
                                const downExtra = fillDrag.targetRow - fillDrag.source.rMax;
                                const rightExtra = fillDrag.targetCol - fillDrag.source.cMax;
                                if (downExtra <= 0 && rightExtra <= 0) return false;
                                if (downExtra >= rightExtra) {
                                  return (
                                    rIdx > fillDrag.source.rMax &&
                                    rIdx <= fillDrag.targetRow &&
                                    cIdx >= fillDrag.source.cMin &&
                                    cIdx <= fillDrag.source.cMax
                                  );
                                }
                                return (
                                  cIdx > fillDrag.source.cMax &&
                                  cIdx <= fillDrag.targetCol &&
                                  rIdx >= fillDrag.source.rMin &&
                                  rIdx <= fillDrag.source.rMax
                                );
                              })()
                          );
                          const isEditing =
                            editingCell?.row === rIdx && editingCell?.col === cIdx;
                          const displayVal =
                            isEditing
                              ? editDraft
                              : !cellVal.startsWith('=')
                                ? cellVal
                                : (evaluatedGrid[rIdx]?.[cIdx] ?? cellVal);
                          const isFormulaError =
                            !isEditing &&
                            cellVal.startsWith('=') &&
                            displayVal.startsWith('#');
                          const isNumericDisplay =
                            !isEditing &&
                            displayVal.trim() !== '' &&
                            parseNumericValue(displayVal) !== null;
                          const width = colWidths[cIdx] ?? SHEET_DEFAULT_COL_WIDTH;
                          const shouldWrap =
                            wrapTextGlobal ||
                            Boolean(wrapTextCols[cIdx]) ||
                            displayVal.includes('\n');
                          const condFmtClass =
                            !isFrozenRow && !isPrimarySelected && !isInRange
                              ? evaluateCondFmt(cIdx, displayVal)
                              : '';

                          return (
                            <td
                              key={cIdx}
                              data-cell-coord={`${rIdx}:${cIdx}`}
                              style={{
                                width: `${width}px`,
                                minWidth: `${width}px`,
                                height: customRowHeight ? `${customRowHeight}px` : undefined,
                              }}
                              onMouseDown={(e) => {
                                if (isEditing) return;
                                if (
                                  editingCell &&
                                  (editingCell.row !== rIdx || editingCell.col !== cIdx)
                                ) {
                                  commitActiveEdit(false);
                                }
                                didDragRangeRef.current = false;
                                if (e.shiftKey) {
                                  setSelectionRange((prev) => ({
                                    start: prev.start,
                                    end: { row: rIdx, col: cIdx },
                                  }));
                                  setSelectedCell({ row: rIdx, col: cIdx });
                                } else {
                                  isDraggingRangeRef.current = true;
                                  selectSingleCell(rIdx, cIdx);
                                }
                                gridContainerRef.current?.focus({ preventScroll: true });
                              }}
                              onMouseEnter={() => {
                                if (fillDragRef.current) {
                                  setFillDrag((prev) =>
                                    prev ? { ...prev, targetRow: rIdx, targetCol: cIdx } : null
                                  );
                                  return;
                                }
                                if (isDraggingRangeRef.current) {
                                  didDragRangeRef.current = true;
                                  setSelectionRange((prev) => ({
                                    start: prev.start,
                                    end: { row: rIdx, col: cIdx },
                                  }));
                                }
                              }}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                startEditingCell(rIdx, cIdx);
                              }}
                              className={`p-0 align-top ${
                                showGridlines
                                  ? 'border-b border-r border-slate-200 dark:border-slate-800'
                                  : 'border-b border-r border-transparent'
                              } ${
                                isPrimarySelected
                                  ? 'ring-2 ring-inset ring-blue-500 z-10 relative'
                                  : isInFillPreview
                                    ? 'bg-blue-50/85 dark:bg-blue-950/50 outline outline-1 outline-dashed outline-blue-500 -outline-offset-1'
                                    : isInRange
                                      ? 'bg-blue-50/70 dark:bg-blue-950/40 relative'
                                      : isFrozenRow
                                        ? 'bg-slate-50 dark:bg-slate-900/95'
                                        : condFmtClass || 'bg-white dark:bg-slate-950'
                              }`}
                            >
                              {isEditing ? (
                                <textarea
                                  ref={editInputRef}
                                  data-grid-cell="true"
                                  aria-label={`Célula ${getColumnLabel(cIdx)}${rIdx + 1}`}
                                  value={editDraft}
                                  rows={Math.max(1, Math.min(6, editDraft.split('\n').length))}
                                  onChange={(e) => {
                                    setEditDraft(e.target.value);
                                    updateCell(rIdx, cIdx, e.target.value, false);
                                  }}
                                  onBlur={() => commitActiveEdit(false)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && e.altKey) {
                                      e.preventDefault();
                                      const el = e.currentTarget;
                                      const pos = el.selectionStart ?? editDraft.length;
                                      const next =
                                        editDraft.slice(0, pos) + '\n' + editDraft.slice(pos);
                                      setEditDraft(next);
                                      updateCell(rIdx, cIdx, next, false);
                                      window.requestAnimationFrame(() => {
                                        el.setSelectionRange(pos + 1, pos + 1);
                                      });
                                      return;
                                    }
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitActiveEdit(false);
                                      const nextRow = e.shiftKey
                                        ? Math.max(0, rIdx - 1)
                                        : Math.min(activeSheet!.rows.length - 1, rIdx + 1);
                                      selectSingleCell(nextRow, cIdx);
                                      gridContainerRef.current?.focus({ preventScroll: true });
                                    } else if (e.key === 'Tab') {
                                      e.preventDefault();
                                      commitActiveEdit(false);
                                      const nextCol = e.shiftKey
                                        ? Math.max(0, cIdx - 1)
                                        : Math.min(colCount - 1, cIdx + 1);
                                      selectSingleCell(rIdx, nextCol);
                                      gridContainerRef.current?.focus({ preventScroll: true });
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      const orig = editOriginalValRef.current;
                                      updateCell(rIdx, cIdx, orig, false);
                                      commitActiveEdit(true);
                                      gridContainerRef.current?.focus({ preventScroll: true });
                                    }
                                  }}
                                  className="w-full min-h-8 px-2 py-1.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none tabular-nums resize-none leading-snug"
                                />
                              ) : (
                                <div
                                  title={displayVal || undefined}
                                  className={`w-full min-h-8 px-2 py-1.5 text-xs tabular-nums leading-snug ${
                                    shouldWrap
                                      ? 'whitespace-pre-wrap break-words'
                                      : 'whitespace-nowrap overflow-hidden text-ellipsis'
                                  } ${
                                    isNumericDisplay ? 'text-right' : 'text-left'
                                  } ${
                                    isFormulaError
                                      ? 'text-red-600 dark:text-red-400 font-semibold'
                                      : isFrozenRow
                                        ? 'font-semibold text-slate-900 dark:text-slate-100'
                                        : 'text-slate-900 dark:text-slate-100'
                                  }`}
                                >
                                  {displayVal || '\u00A0'}
                                </div>
                              )}
                              {/* Google Sheets Fill Handle (bottom-right blue square) */}
                              {isRangeBottomRight && !isEditing && (
                                <div
                                  role="presentation"
                                  title="Arraste para autopreencher séries, datas ou fórmulas"
                                  onMouseDown={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    setFillDrag({
                                      source: { ...normRange },
                                      targetRow: rIdx,
                                      targetCol: cIdx,
                                    });
                                  }}
                                  className="absolute -right-[4px] -bottom-[4px] w-2.5 h-2.5 bg-blue-600 border border-white dark:border-slate-900 rounded-[1px] cursor-crosshair z-20 hover:scale-125 transition-transform"
                                />
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );

                    if (!showTopSpacerBefore) return rowEl;
                    return (
                      <Fragment key={`vwrap-${rIdx}`}>
                        <tr aria-hidden="true">
                          <td
                            colSpan={colCount + 1}
                            style={{ height: `${virtualWindow.topSpacerPx}px`, padding: 0, border: 0 }}
                          />
                        </tr>
                        {rowEl}
                      </Fragment>
                    );
                  })}
                  {virtualWindow.bottomSpacerPx > 0 && (
                    <tr aria-hidden="true">
                      <td
                        colSpan={colCount + 1}
                        style={{ height: `${virtualWindow.bottomSpacerPx}px`, padding: 0, border: 0 }}
                      />
                    </tr>
                  )}
                </tbody>
              </table>
            );
          })()}
        </div>

        {/* Bottom Sheet Tabs + Live Excel Status Bar + Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shrink-0">
          <div className="flex items-center gap-1 overflow-x-auto">
            {sheets.map((sheet, idx) => {
              const active = idx === activeSheetIdx;
              const isRenaming = renamingTabIdx === idx;
              return (
                <div
                  key={`${sheet.name}-${idx}`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 border border-slate-200 dark:border-slate-700 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800/60'
                  }`}
                  onClick={() => {
                    setActiveSheetIdx(idx);
                    selectSingleCell(0, 0);
                    setEditingCell(null);
                    setPageIndex(0);
                    setColumnFilters({});
                    setOpenColMenu(null);
                  }}
                  onDoubleClick={() => {
                    if (isCsv) return;
                    setRenamingTabIdx(idx);
                    setRenameDraft(sheet.name);
                  }}
                  title={isCsv ? sheet.name : 'Duplo clique para renomear aba'}
                >
                  {isRenaming ? (
                    <input
                      type="text"
                      value={renameDraft}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => commitTabRename(idx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitTabRename(idx);
                        if (e.key === 'Escape') setRenamingTabIdx(null);
                      }}
                      className="w-24 px-1 py-0 text-xs rounded border border-blue-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  ) : (
                    <span>{sheet.name}</span>
                  )}
                  {!isCsv && sheets.length > 1 && !isRenaming && (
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
              <>
                <button
                  type="button"
                  onClick={addNewTab}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 rounded-md whitespace-nowrap"
                  title="Adicionar nova aba"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nova aba</span>
                </button>
                <button
                  type="button"
                  onClick={duplicateActiveTab}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 rounded-md whitespace-nowrap"
                  title="Duplicar aba atual"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums ml-auto">
            {rangeStats && (
              <div className="hidden lg:flex items-center gap-2 text-slate-600 dark:text-slate-300 tabular-nums">
                <span>Contagem: <strong className="text-slate-800 dark:text-slate-100">{rangeStats.nonEmpty}</strong></span>
                {rangeStats.numCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Soma: <strong className="text-slate-800 dark:text-slate-100">{Math.round(rangeStats.sum * 100) / 100}</strong></span>
                    <span aria-hidden="true">·</span>
                    <span>Média: <strong className="text-slate-800 dark:text-slate-100">{Math.round(rangeStats.avg * 100) / 100}</strong></span>
                    <span aria-hidden="true">·</span>
                    <span>Mín: <strong className="text-slate-800 dark:text-slate-100">{Math.round(rangeStats.min * 100) / 100}</strong></span>
                    <span aria-hidden="true">·</span>
                    <span>Máx: <strong className="text-slate-800 dark:text-slate-100">{Math.round(rangeStats.max * 100) / 100}</strong></span>
                  </>
                )}
              </div>
            )}

            {totalPages > 1 && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePageIdx === 0}
                  onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                  className="p-0.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span>
                  Pág. {safePageIdx + 1}/{totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePageIdx >= totalPages - 1}
                  onClick={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
                  className="p-0.5 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <span className="whitespace-nowrap hidden sm:inline">
              {activeSheet?.rows.length ?? 0} linhas · {colCount} cols
            </span>
          </div>
        </div>

        {/* Structured Data Converter Modal (CSV <-> JSON <-> XLSX <-> Markdown <-> SQL) */}
        {showDataConverter && (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/55 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Conversor de dados estruturados"
          >
            <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Conversor Estruturado ({activeSheet?.name})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Converta entre CSV, JSON, XLSX, tabela Markdown e SQL INSERT ou importe dados para uma nova aba
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDataConverter(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ['json', 'JSON'],
                          ['csv', 'CSV'],
                          ['xlsx', 'Excel (.xlsx)'],
                          ['markdown', 'Tabela Markdown'],
                          ['sql', 'SQL INSERT'],
                        ] as const
                      ).map(([fmt, label]) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setConvTargetFmt(fmt)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                            convTargetFmt === fmt
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {convTargetFmt === 'sql' && (
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <span>Tabela:</span>
                        <input
                          type="text"
                          value={convSqlTable}
                          onChange={(e) => setConvSqlTable(e.target.value)}
                          className="h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs w-32"
                        />
                      </label>
                    )}
                  </div>

                  <textarea
                    readOnly
                    value={convertedPreviewText}
                    rows={9}
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200 resize-none focus:outline-none"
                  />

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {convTargetFmt !== 'xlsx' && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(convertedPreviewText)
                            .then(() => {
                              setConvCopied(true);
                              setTimeout(() => setConvCopied(false), 1800);
                            });
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                      >
                        {convCopied ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{convCopied ? 'Copiado' : 'Copiar saída'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSaveConvertedOutput()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {onSaveCompanionFile ? 'Salvar na pasta' : 'Baixar arquivo'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Importar JSON, CSV ou Tabela Markdown para {isCsv ? 'esta planilha' : 'nova aba'}
                    </span>
                    <button
                      type="button"
                      disabled={!convImportText.trim()}
                      onClick={handleImportStructuredTextToTab}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-medium"
                    >
                      Aplicar na planilha
                    </button>
                  </div>
                  <textarea
                    value={convImportText}
                    onChange={(e) => setConvImportText(e.target.value)}
                    rows={5}
                    placeholder='Cole aqui um array JSON ([{"nome":"Ana","valor":10}]), CSV ou tabela Markdown...'
                    className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);
