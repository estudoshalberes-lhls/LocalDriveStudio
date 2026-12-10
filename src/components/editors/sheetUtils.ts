export interface XlsxColHint {
  wpx?: number;
  wch?: number;
  width?: number;
}

export const SHEET_MIN_COL_WIDTH = 76;
export const SHEET_DEFAULT_COL_WIDTH = 128;
export const SHEET_MAX_AUTO_COL_WIDTH = 760;
export const SHEET_MAX_EXPLICIT_FIT_WIDTH = 1400;
export const SHEET_MAX_MANUAL_COL_WIDTH = 1600;

let cachedCanvasCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (cachedCanvasCtx !== undefined) return cachedCanvasCtx;
  if (typeof document === 'undefined') {
    cachedCanvasCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    cachedCanvasCtx = canvas.getContext('2d');
  } catch {
    cachedCanvasCtx = null;
  }
  return cachedCanvasCtx;
}

/**
 * Estimates single-line text pixel width reliably in both browser Canvas 2D
 * and headless Node unit-test environments.
 */
export function measureTextLinePx(
  line: string,
  font = '13px "DM Sans", system-ui, sans-serif'
): number {
  if (!line) return 0;
  const ctx = getMeasureContext();
  if (ctx) {
    ctx.font = font;
    return ctx.measureText(line).width;
  }
  // Proportional heuristic for headless Node tests (avg ~7.4px per char at 13px)
  let total = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if ('ilIj.,:;|!\'"` '.includes(ch)) total += 4.2;
    else if ('mwMW@#%&QGO'.includes(ch)) total += 10.2;
    else if (ch >= 'A' && ch <= 'Z') total += 8.6;
    else if (ch >= '0' && ch <= '9') total += 7.6;
    else total += 7.4;
  }
  return total;
}

export function measureSheetTextWidthPx(
  text: string,
  font = '13px "DM Sans", system-ui, sans-serif'
): number {
  if (!text) return 0;
  if (!text.includes('\n') && !text.includes('\r')) {
    return measureTextLinePx(text, font);
  }
  let widest = 0;
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const w = measureTextLinePx(line, font);
    if (w > widest) widest = w;
  }
  return widest;
}

export function xlsxColInfoToPx(col?: XlsxColHint | null): number | undefined {
  if (!col) return undefined;
  if (typeof col.wpx === 'number' && Number.isFinite(col.wpx) && col.wpx > 0) {
    return Math.round(col.wpx);
  }
  if (typeof col.wch === 'number' && Number.isFinite(col.wch) && col.wch > 0) {
    return Math.round(col.wch * 7.6 + 18);
  }
  if (typeof col.width === 'number' && Number.isFinite(col.width) && col.width > 0) {
    return Math.round(col.width * 7.6 + 18);
  }
  return undefined;
}

export function pxToXlsxWch(px: number): number {
  const safePx = Math.max(40, px);
  return Math.max(8, Math.round(((safePx - 18) / 7.6) * 10) / 10);
}

export interface AutoColWidthOptions {
  minWidth?: number;
  maxWidth?: number;
  hintWidthPx?: number;
  maxScanRows?: number;
  boldFirstRow?: boolean;
}

export function computeColumnAutoWidthPx(
  evaluatedGrid: string[][],
  colIdx: number,
  headerLabel: string,
  options?: AutoColWidthOptions
): number {
  const minWidth = options?.minWidth ?? SHEET_MIN_COL_WIDTH;
  const maxWidth = options?.maxWidth ?? SHEET_MAX_AUTO_COL_WIDTH;
  const maxScanRows = options?.maxScanRows ?? 1500;
  const boldFirstRow = options?.boldFirstRow ?? true;

  // Header cell includes letter + dropdown/filter icon button
  const headerTextW = measureTextLinePx(
    headerLabel,
    '600 12px "JetBrains Mono", ui-monospace, monospace'
  );
  let maxTextPx = headerTextW + 34;

  const limit = Math.min(evaluatedGrid.length, maxScanRows);
  for (let r = 0; r < limit; r++) {
    const raw = evaluatedGrid[r]?.[colIdx] ?? '';
    if (!raw) continue;
    const font =
      boldFirstRow && r === 0
        ? '600 13px "DM Sans", system-ui, sans-serif'
        : '13px "DM Sans", system-ui, sans-serif';
    const textW = measureSheetTextWidthPx(raw, font);
    if (textW > maxTextPx) {
      maxTextPx = textW;
    }
  }

  // Add comfortable cell horizontal padding (16px) + border/caret breathing room (12px)
  const measured = Math.ceil(maxTextPx + 28);
  const hint =
    typeof options?.hintWidthPx === 'number' && Number.isFinite(options.hintWidthPx)
      ? options.hintWidthPx
      : 0;
  const target = Math.max(minWidth, measured, hint);
  return Math.min(maxWidth, target);
}

export function computeAllColumnWidthsPx(
  evaluatedGrid: string[][],
  colCount: number,
  getHeaderLabel: (idx: number) => string,
  colHintsPx?: Array<number | undefined>,
  options?: Omit<AutoColWidthOptions, 'hintWidthPx'>
): Record<number, number> {
  const widths: Record<number, number> = {};
  for (let c = 0; c < colCount; c++) {
    widths[c] = computeColumnAutoWidthPx(evaluatedGrid, c, getHeaderLabel(c), {
      ...options,
      hintWidthPx: colHintsPx?.[c],
    });
  }
  return widths;
}

// ---------------------------------------------------------------------------
// Google Sheets-style Auto-Fill & Relative Formula Reference Shifting
// ---------------------------------------------------------------------------

function colLettersToIndex(letters: string): number {
  let col = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    col = col * 26 + (upper.charCodeAt(i) - 64);
  }
  return col - 1;
}

function indexToColLetters(idx: number): string {
  let n = Math.max(0, idx);
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

/**
 * Shifts relative A1-style cell references inside a spreadsheet formula
 * by `(rowDelta, colDelta)`, respecting `$` absolute locks (e.g. `$A$1`, `$A1`, `A$1`).
 */
export function shiftFormulaReferences(
  formula: string,
  rowDelta: number,
  colDelta: number
): string {
  if (!formula.startsWith('=') || (rowDelta === 0 && colDelta === 0)) {
    return formula;
  }
  return formula.replace(
    /(\$?)([A-Z]{1,3})(\$?)(\d+)(?!\s*\()/gi,
    (_match, colAbs: string, colStr: string, rowAbs: string, rowStr: string) => {
      const nextCol = colAbs
        ? colStr.toUpperCase()
        : indexToColLetters(Math.max(0, colLettersToIndex(colStr) + colDelta));
      const nextRow = rowAbs
        ? rowStr
        : String(Math.max(1, Number(rowStr) + rowDelta));
      return `${colAbs}${nextCol}${rowAbs}${nextRow}`;
    }
  );
}

const PT_MONTHS_SHORT = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez',
];
const PT_MONTHS_LONG = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const PT_WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const PT_WEEKDAYS_LONG = [
  'Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado',
];

function matchCyclicList(
  value: string
): { list: string[]; idx: number } | null {
  const lower = value.trim().toLowerCase();
  for (const list of [
    PT_MONTHS_SHORT,
    PT_MONTHS_LONG,
    PT_WEEKDAYS_SHORT,
    PT_WEEKDAYS_LONG,
  ]) {
    const idx = list.findIndex((item) => item.toLowerCase() === lower);
    if (idx >= 0) return { list, idx };
  }
  return null;
}

function parseBrOrIsoDate(raw: string): { date: Date; format: 'br' | 'iso' } | null {
  const s = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    if (!Number.isNaN(d.getTime())) return { date: d, format: 'iso' };
  }
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (br) {
    const d = new Date(Number(br[3]), Number(br[2]) - 1, Number(br[1]));
    if (!Number.isNaN(d.getTime())) return { date: d, format: 'br' };
  }
  return null;
}

function formatDateLike(d: Date, format: 'br' | 'iso'): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return format === 'iso' ? `${yyyy}-${mm}-${dd}` : `${dd}/${mm}/${yyyy}`;
}

/**
 * Generates `count` auto-filled values following `sourceValues` (like Google Sheets Fill Handle).
 * Supports formulas (shifting references), numeric progressions, dates, numbered labels ("Item 1"),
 * and Portuguese months/weekdays.
 */
export function generateAutoFillValues(
  sourceValues: string[],
  count: number,
  direction: 'down' | 'right'
): string[] {
  if (sourceValues.length === 0 || count <= 0) return [];
  const srcLen = sourceValues.length;

  // 1) All formulas → shift relative cell references per step
  if (sourceValues.every((v) => v.trim().startsWith('='))) {
    const out: string[] = [];
    for (let i = 0; i < count; i++) {
      const baseIdx = i % srcLen;
      const stepOffset = srcLen + i - baseIdx;
      const rowDelta = direction === 'down' ? stepOffset : 0;
      const colDelta = direction === 'right' ? stepOffset : 0;
      out.push(shiftFormulaReferences(sourceValues[baseIdx], rowDelta, colDelta));
    }
    return out;
  }

  // 2) Numeric progression when 2+ pure numbers are selected (e.g. 1, 2 -> 3, 4, 5)
  const numericVals = sourceValues.map((v) => {
    const clean = v.trim().replace(',', '.');
    return clean !== '' && /^-?\d+(\.\d+)?$/.test(clean) ? Number(clean) : null;
  });
  if (srcLen >= 2 && numericVals.every((n): n is number => n !== null)) {
    const step = numericVals[srcLen - 1] - numericVals[srcLen - 2];
    const useComma = sourceValues.some((v) => v.includes(','));
    const out: string[] = [];
    let cur = numericVals[srcLen - 1];
    for (let i = 0; i < count; i++) {
      cur = Math.round((cur + step) * 1e9) / 1e9;
      const str = String(cur);
      out.push(useComma ? str.replace('.', ',') : str);
    }
    return out;
  }

  // 3) Date progression (single date increments by +1 day; 2+ dates keep detected day step)
  const parsedDates = sourceValues.map((v) => parseBrOrIsoDate(v));
  if (parsedDates.every((d): d is { date: Date; format: 'br' | 'iso' } => d !== null)) {
    const dayStep =
      srcLen >= 2
        ? Math.round(
            (parsedDates[srcLen - 1].date.getTime() -
              parsedDates[srcLen - 2].date.getTime()) /
              86400000
          ) || 1
        : 1;
    const fmt = parsedDates[0].format;
    const out: string[] = [];
    const last = parsedDates[srcLen - 1].date;
    for (let i = 1; i <= count; i++) {
      const next = new Date(
        last.getFullYear(),
        last.getMonth(),
        last.getDate() + dayStep * i
      );
      out.push(formatDateLike(next, fmt));
    }
    return out;
  }

  // 4) Cyclic Portuguese months / weekdays ("Jan" -> "Fev", "Mar"...)
  if (srcLen === 1) {
    const cyc = matchCyclicList(sourceValues[0]);
    if (cyc) {
      return Array.from({ length: count }, (_, i) => {
        return cyc.list[(cyc.idx + i + 1) % cyc.list.length];
      });
    }
    // Single text ending with number ("Aula 01" -> "Aula 02", "Aula 03")
    const numSuffix = /^(.*?)(\d+)$/.exec(sourceValues[0].trim());
    if (numSuffix && numSuffix[1].trim().length > 0) {
      const prefix = numSuffix[1];
      const digits = numSuffix[2];
      const baseNum = Number(digits);
      const pad = digits.length > 1 && digits.startsWith('0') ? digits.length : 1;
      return Array.from({ length: count }, (_, i) => {
        return `${prefix}${String(baseNum + i + 1).padStart(pad, '0')}`;
      });
    }
  }

  // 5) Default: repeat pattern cyclically
  return Array.from({ length: count }, (_, i) => sourceValues[i % srcLen]);
}

export interface SheetFormulaSuggestion {
  name: string;
  syntax: string;
  desc: string;
}

export const SHEET_FORMULA_SUGGESTIONS: SheetFormulaSuggestion[] = [
  { name: 'SOMA', syntax: '=SOMA(A1:A10)', desc: 'Soma todos os números do intervalo' },
  { name: 'SUM', syntax: '=SUM(A1:A10)', desc: 'Soma valores numéricos no intervalo' },
  { name: 'MÉDIA', syntax: '=MÉDIA(A1:A10)', desc: 'Calcula a média aritmética' },
  { name: 'AVERAGE', syntax: '=AVERAGE(A1:A10)', desc: 'Calcula a média do intervalo' },
  { name: 'MÍNIMO', syntax: '=MÍNIMO(A1:A10)', desc: 'Menor valor numérico do intervalo' },
  { name: 'MIN', syntax: '=MIN(A1:A10)', desc: 'Menor valor do intervalo' },
  { name: 'MÁXIMO', syntax: '=MÁXIMO(A1:A10)', desc: 'Maior valor numérico do intervalo' },
  { name: 'MAX', syntax: '=MAX(A1:A10)', desc: 'Maior valor do intervalo' },
  { name: 'CONT.NÚM', syntax: '=CONT.NÚM(A1:A10)', desc: 'Conta células com números' },
  { name: 'COUNT', syntax: '=COUNT(A1:A10)', desc: 'Conta células numéricas' },
  { name: 'COUNTA', syntax: '=COUNTA(A1:A10)', desc: 'Conta células não vazias' },
  { name: 'SE', syntax: '=SE(A1>10; "Sim"; "Não")', desc: 'Retorna valor conforme condição' },
  { name: 'IF', syntax: '=IF(A1>10, "Sim", "Não")', desc: 'Teste lógico condicional' },
  { name: 'SOMASE', syntax: '=SOMASE(A1:A10; ">0")', desc: 'Soma células que atendem a um critério' },
  { name: 'CONT.SE', syntax: '=CONT.SE(A1:A10; "Pago")', desc: 'Conta células que atendem a um critério' },
  { name: 'ARRED', syntax: '=ARRED(A1; 2)', desc: 'Arredonda número para N casas decimais' },
  { name: 'CONCAT', syntax: '=CONCAT(A1; " "; B1)', desc: 'Junta textos de várias células' },
  { name: 'HOJE', syntax: '=HOJE()', desc: 'Retorna a data atual' },
];

