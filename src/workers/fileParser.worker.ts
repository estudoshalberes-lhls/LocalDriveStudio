import * as XLSX from 'xlsx';
import {
  decodeBytesWithEncoding,
  type SupportedTextEncoding,
} from '../utils/encoding';
import { parseJsonOrYamlTree, type TreeNodeData } from '../utils/structuredTree';

export interface WorkerSheetPayload {
  name: string;
  rows: string[][];
  colWidthsPx?: number[];
}

export type FileParserWorkerRequest =
  | {
      id: number;
      type: 'parse-xlsx';
      buffer: ArrayBuffer;
    }
  | {
      id: number;
      type: 'parse-csv';
      buffer: ArrayBuffer;
      encodingOverride?: SupportedTextEncoding;
      maxRows?: number;
    }
  | {
      id: number;
      type: 'parse-structured-tree';
      ext: string;
      text: string;
    };

export type FileParserWorkerResponse =
  | {
      id: number;
      type: 'progress';
      percent: number;
      label: string;
    }
  | {
      id: number;
      type: 'xlsx-result';
      sheets: WorkerSheetPayload[];
    }
  | {
      id: number;
      type: 'csv-result';
      rows: string[][];
      delimiter: ',' | ';';
      encoding: SupportedTextEncoding;
      detectedEncoding: SupportedTextEncoding;
      hasBom: boolean;
      truncated: boolean;
      totalParsedRows: number;
    }
  | {
      id: number;
      type: 'structured-tree-result';
      root: TreeNodeData | null;
      error: string | null;
    }
  | {
      id: number;
      type: 'error';
      message: string;
    };

function normalizeRows(rawRows: unknown[][]): string[][] {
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
      targetRow.push(val === undefined || val === null ? '' : String(val));
    }
    normalized.push(targetRow);
  }
  return normalized;
}

function detectCsvDelimiter(text: string): ',' | ';' {
  const firstLines = text.split(/\r?\n/).slice(0, 5).join('\n');
  const semicolons = (firstLines.match(/;/g) || []).length;
  const commas = (firstLines.match(/,/g) || []).length;
  return semicolons > commas ? ';' : ',';
}

function parseCsvWithLimit(
  text: string,
  delimiter: ',' | ';',
  maxRows?: number
): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let truncated = false;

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
      if (maxRows && rows.length >= maxRows) {
        truncated = i < text.length - 1;
        break;
      }
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (maxRows && rows.length >= maxRows) {
        truncated = i < text.length - 1;
        break;
      }
    } else {
      field += ch;
    }
  }
  if (!truncated && (field.length > 0 || row.length > 0)) {
    row.push(field);
    rows.push(row);
  }
  return { rows, truncated };
}

self.onmessage = (event: MessageEvent<FileParserWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'parse-xlsx') {
      self.postMessage({
        id: req.id,
        type: 'progress',
        percent: 15,
        label: 'Lendo estrutura da pasta de trabalho...',
      } satisfies FileParserWorkerResponse);

      const workbook = XLSX.read(req.buffer, {
        type: 'array',
        cellHTML: false,
      });

      const sheetNames = workbook.SheetNames;
      const parsedSheets: WorkerSheetPayload[] = sheetNames.map((name, idx) => {
        self.postMessage({
          id: req.id,
          type: 'progress',
          percent: Math.round(25 + ((idx + 1) / Math.max(1, sheetNames.length)) * 70),
          label: `Processando aba "${name}" (${idx + 1}/${sheetNames.length})...`,
        } satisfies FileParserWorkerResponse);

        const sheet = workbook.Sheets[name];
        const rawCols = Array.isArray(sheet['!cols']) ? sheet['!cols'] : undefined;
        const colWidthsPx = rawCols?.map((c) => {
          if (!c) return 0;
          if (typeof c.wpx === 'number' && Number.isFinite(c.wpx) && c.wpx > 0) {
            return Math.round(c.wpx);
          }
          if (typeof c.wch === 'number' && Number.isFinite(c.wch) && c.wch > 0) {
            return Math.round(c.wch * 7.6 + 18);
          }
          if (typeof c.width === 'number' && Number.isFinite(c.width) && c.width > 0) {
            return Math.round(c.width * 7.6 + 18);
          }
          return 0;
        });
        const rangeRef = sheet['!ref'];
        if (!rangeRef) {
          return { name, rows: normalizeRows([]), colWidthsPx };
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
        return { name, rows: normalizeRows(rawRows), colWidthsPx };
      });

      if (parsedSheets.length === 0) {
        parsedSheets.push({ name: 'Planilha1', rows: normalizeRows([]) });
      }

      self.postMessage({
        id: req.id,
        type: 'xlsx-result',
        sheets: parsedSheets,
      } satisfies FileParserWorkerResponse);
      return;
    }

    if (req.type === 'parse-csv') {
      self.postMessage({
        id: req.id,
        type: 'progress',
        percent: 25,
        label: 'Detectando codificação e delimitador...',
      } satisfies FileParserWorkerResponse);

      const bytes = new Uint8Array(req.buffer);
      const decoded = decodeBytesWithEncoding(bytes, req.encodingOverride);
      const delimiter = detectCsvDelimiter(decoded.text);

      self.postMessage({
        id: req.id,
        type: 'progress',
        percent: 60,
        label: 'Convertendo linhas CSV em segundo plano...',
      } satisfies FileParserWorkerResponse);

      const { rows: rawRows, truncated } = parseCsvWithLimit(
        decoded.text,
        delimiter,
        req.maxRows
      );
      const normalized = normalizeRows(rawRows);

      self.postMessage({
        id: req.id,
        type: 'csv-result',
        rows: normalized,
        delimiter,
        encoding: decoded.encoding,
        detectedEncoding: decoded.detectedEncoding,
        hasBom: decoded.hasBom,
        truncated,
        totalParsedRows: rawRows.length,
      } satisfies FileParserWorkerResponse);
      return;
    }

    if (req.type === 'parse-structured-tree') {
      const result = parseJsonOrYamlTree(req.ext, req.text);
      self.postMessage({
        id: req.id,
        type: 'structured-tree-result',
        root: result.root,
        error: result.error,
      } satisfies FileParserWorkerResponse);
    }
  } catch (err) {
    self.postMessage({
      id: req.id,
      type: 'error',
      message: err instanceof Error ? err.message : 'Erro ao processar arquivo.',
    } satisfies FileParserWorkerResponse);
  }
};
