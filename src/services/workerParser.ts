import {
  decodeBytesWithEncoding,
  type SupportedTextEncoding,
} from '../utils/encoding';
import { parseJsonOrYamlTree, type TreeNodeData } from '../utils/structuredTree';
import type {
  FileParserWorkerRequest,
  FileParserWorkerResponse,
  WorkerSheetPayload,
} from '../workers/fileParser.worker';

export interface WorkerParseProgress {
  percent: number;
  label: string;
}

export interface CsvParseOutput {
  rows: string[][];
  delimiter: ',' | ';';
  encoding: SupportedTextEncoding;
  detectedEncoding: SupportedTextEncoding;
  hasBom: boolean;
  truncated: boolean;
  totalParsedRows: number;
}

function runWorkerRequest<T extends FileParserWorkerResponse>(
  createRequest: (id: number) => {
    payload: FileParserWorkerRequest;
    transfer?: Transferable[];
  },
  expectedType: T['type'],
  onProgress?: (p: WorkerParseProgress) => void,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Carregamento cancelado.', 'AbortError'));
      return;
    }
    const worker = new Worker(
      new URL('../workers/fileParser.worker.ts', import.meta.url),
      { type: 'module' }
    );
    const id = Date.now() + Math.floor(Math.random() * 10000);
    const { payload, transfer } = createRequest(id);

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const onAbort = () => {
      cleanup();
      reject(new DOMException('Carregamento cancelado pelo usuário.', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<FileParserWorkerResponse>) => {
      const msg = event.data;
      if (msg.id !== id) return;
      if (msg.type === 'progress') {
        onProgress?.({ percent: msg.percent, label: msg.label });
        return;
      }
      if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
        return;
      }
      if (msg.type === expectedType) {
        cleanup();
        resolve(msg as T);
      }
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || 'Erro no Web Worker de leitura.'));
    };

    worker.postMessage(payload, transfer ?? []);
  });
}

export async function parseXlsxInWorker(
  buffer: ArrayBuffer,
  options?: {
    onProgress?: (p: WorkerParseProgress) => void;
    signal?: AbortSignal;
  }
): Promise<WorkerSheetPayload[]> {
  if (typeof Worker !== 'undefined') {
    // Copy buffer only if caller might retain it; worker gets ownership for zero-copy transfer
    const copy = buffer.slice(0);
    const res = await runWorkerRequest<
      Extract<FileParserWorkerResponse, { type: 'xlsx-result' }>
    >(
      (id) => ({
        payload: { id, type: 'parse-xlsx', buffer: copy },
        transfer: [copy],
      }),
      'xlsx-result',
      options?.onProgress,
      options?.signal
    );
    return res.sheets;
  }

  // Fallback for non-Worker environments
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(buffer, { type: 'array', cellHTML: false });
  return workbook.SheetNames.map((name) => {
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
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
    });
    return {
      name,
      rows: rawRows.map((r) =>
        Array.isArray(r) ? r.map((v) => (v == null ? '' : String(v))) : []
      ),
      colWidthsPx,
    };
  });
}

export async function parseCsvInWorker(
  buffer: ArrayBuffer,
  options?: {
    encodingOverride?: SupportedTextEncoding;
    maxRows?: number;
    onProgress?: (p: WorkerParseProgress) => void;
    signal?: AbortSignal;
  }
): Promise<CsvParseOutput> {
  if (typeof Worker !== 'undefined') {
    const copy = buffer.slice(0);
    const res = await runWorkerRequest<
      Extract<FileParserWorkerResponse, { type: 'csv-result' }>
    >(
      (id) => ({
        payload: {
          id,
          type: 'parse-csv',
          buffer: copy,
          encodingOverride: options?.encodingOverride,
          maxRows: options?.maxRows,
        },
        transfer: [copy],
      }),
      'csv-result',
      options?.onProgress,
      options?.signal
    );
    return {
      rows: res.rows,
      delimiter: res.delimiter,
      encoding: res.encoding,
      detectedEncoding: res.detectedEncoding,
      hasBom: res.hasBom,
      truncated: res.truncated,
      totalParsedRows: res.totalParsedRows,
    };
  }

  const decoded = decodeBytesWithEncoding(
    new Uint8Array(buffer),
    options?.encodingOverride
  );
  const firstLines = decoded.text.split(/\r?\n/).slice(0, 5).join('\n');
  const delimiter: ',' | ';' =
    (firstLines.match(/;/g) || []).length >
    (firstLines.match(/,/g) || []).length
      ? ';'
      : ',';
  const rows = decoded.text
    .split(/\r?\n/)
    .map((line) => line.split(delimiter));
  return {
    rows,
    delimiter,
    encoding: decoded.encoding,
    detectedEncoding: decoded.detectedEncoding,
    hasBom: decoded.hasBom,
    truncated: false,
    totalParsedRows: rows.length,
  };
}

export async function parseStructuredTreeInWorker(
  ext: string,
  text: string,
  signal?: AbortSignal
): Promise<{ root: TreeNodeData | null; error: string | null }> {
  if (typeof Worker !== 'undefined' && text.length > 32 * 1024) {
    const res = await runWorkerRequest<
      Extract<FileParserWorkerResponse, { type: 'structured-tree-result' }>
    >(
      (id) => ({
        payload: { id, type: 'parse-structured-tree', ext, text },
      }),
      'structured-tree-result',
      undefined,
      signal
    );
    return { root: res.root, error: res.error };
  }
  return parseJsonOrYamlTree(ext, text);
}
