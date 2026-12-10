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
