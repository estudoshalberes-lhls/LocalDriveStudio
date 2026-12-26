import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import initSqlJs from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import * as XLSX from 'xlsx';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileCode2,
  Loader2,
  X,
} from 'lucide-react';
import {
  readEntryAsArrayBuffer,
  readEntryFile,
  readEntryTextSlice,
} from '../services/fileSystem';
import { inspectArchiveBuffer } from '../services/archiveInspector';
import type { LocalEntry } from '../types/files';
import { ENCODING_LABELS } from '../utils/encoding';
import {
  DOCX_MAMMOTH_STYLE_MAP,
  formatBytes,
  formatDate,
  getCategoryLabel,
  isAudioExtension,
  isImageExtension,
  isVideoExtension,
  sanitizeDocxHtml,
} from '../utils/fileHelpers';
import { resolveRenderableImageBlob } from '../utils/heicHelper';
import { parseOdtToSafeHtml } from '../utils/odtParser';
import { parseRtfToSafeHtml } from '../utils/rtfParser';
import { FileTypeIcon } from './FileTypeIcon';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface QuickLookModalProps {
  entry: LocalEntry;
  siblings: LocalEntry[];
  onClose: () => void;
  onNavigate: (entry: LocalEntry) => void;
  onOpenEditor: (entry: LocalEntry) => void;
  onDownload: (entry: LocalEntry) => void;
}

type QuickLookPreviewState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | {
      kind: 'text';
      text: string;
      encodingLabel: string;
      truncated: boolean;
    }
  | { kind: 'image'; url: string; convertedFromHeic: boolean }
  | { kind: 'audio'; url: string }
  | { kind: 'video'; url: string }
  | { kind: 'pdf'; pageCount: number; width: number; height: number }
  | { kind: 'html'; html: string; subtitle: string }
  | {
      kind: 'sheet';
      sheetNames: string[];
      rows: string[][];
      truncated: boolean;
    }
  | {
      kind: 'zip';
      formatLabel: string;
      notice?: string;
      items: { name: string; size: number; dir: boolean }[];
      totalCount: number;
    }
  | {
      kind: 'sqlite';
      tables: { name: string; rowCount: number }[];
    }
  | { kind: 'metadata-only' };

export function QuickLookModal({
  entry,
  siblings,
  onClose,
  onNavigate,
  onOpenEditor,
  onDownload,
}: QuickLookModalProps) {
  const [preview, setPreview] = useState<QuickLookPreviewState>({ kind: 'loading' });
  const [pdfPageNum, setPdfPageNum] = useState(1);
  const [pdfRenderingPage, setPdfRenderingPage] = useState(false);
  const pdfCanvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const pdfRenderTokenRef = useRef(0);

  const fileSiblings = useMemo(
    () => siblings.filter((s) => s.kind === 'file'),
    [siblings]
  );
  const currentIdx = useMemo(
    () => fileSiblings.findIndex((s) => s.path === entry.path),
    [entry.path, fileSiblings]
  );
  const prevEntry = currentIdx > 0 ? fileSiblings[currentIdx - 1] : null;
  const nextEntry =
    currentIdx >= 0 && currentIdx < fileSiblings.length - 1
      ? fileSiblings[currentIdx + 1]
      : null;

  const renderPdfPage = useCallback(async (pageNumber: number) => {
    const pdfDoc = pdfDocRef.current;
    if (!pdfDoc) return;
    const clamped = Math.max(1, Math.min(pdfDoc.numPages, pageNumber));
    const token = ++pdfRenderTokenRef.current;
    setPdfPageNum(clamped);
    setPdfRenderingPage(true);
    try {
      const page = await pdfDoc.getPage(clamped);
      if (token !== pdfRenderTokenRef.current) return;
      const viewport = page.getViewport({ scale: 1.35 });
      setPreview({
        kind: 'pdf',
        pageCount: pdfDoc.numPages,
        width: viewport.width,
        height: viewport.height,
      });
      window.requestAnimationFrame(async () => {
        const canvas = pdfCanvasRef.current;
        if (!canvas || token !== pdfRenderTokenRef.current) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        await page.render({
          canvasContext: ctx,
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        }).promise;
      });
    } finally {
      if (token === pdfRenderTokenRef.current) {
        setPdfRenderingPage(false);
      }
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onOpenEditor(entry);
      } else if (e.key === 'PageDown' && preview.kind === 'pdf' && pdfPageNum < preview.pageCount) {
        e.preventDefault();
        void renderPdfPage(pdfPageNum + 1);
      } else if (e.key === 'PageUp' && preview.kind === 'pdf' && pdfPageNum > 1) {
        e.preventDefault();
        void renderPdfPage(pdfPageNum - 1);
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowUp') && prevEntry) {
        e.preventDefault();
        onNavigate(prevEntry);
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowDown') && nextEntry) {
        e.preventDefault();
        onNavigate(nextEntry);
      } else if (e.key === 'Home' && fileSiblings.length > 0 && currentIdx > 0) {
        e.preventDefault();
        onNavigate(fileSiblings[0]);
      } else if (
        e.key === 'End' &&
        fileSiblings.length > 0 &&
        currentIdx < fileSiblings.length - 1
      ) {
        e.preventDefault();
        onNavigate(fileSiblings[fileSiblings.length - 1]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentIdx,
    entry,
    fileSiblings,
    nextEntry,
    onClose,
    onNavigate,
    onOpenEditor,
    pdfPageNum,
    prevEntry,
    preview,
    renderPdfPage,
  ]);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    async function loadQuickPreview() {
      setPreview({ kind: 'loading' });
      try {
        const ext = entry.extension.toLowerCase();

        // 1. Text / Code / Logs: read only first 64 KB with encoding auto-detection
        if (entry.editorKind === 'text') {
          const slice = await readEntryTextSlice(entry, 64 * 1024);
          if (cancelled) return;
          setPreview({
            kind: 'text',
            text: slice.text,
            encodingLabel: ENCODING_LABELS[slice.encoding],
            truncated: slice.truncated,
          });
          return;
        }

        // 2. Media (Images + HEIC, Audio, Video)
        if (entry.editorKind === 'media') {
          if (isImageExtension(ext) || entry.mimeType.startsWith('image/')) {
            const { blob, convertedFromHeic } =
              await resolveRenderableImageBlob(entry);
            if (cancelled) return;
            objectUrl = URL.createObjectURL(blob);
            setPreview({
              kind: 'image',
              url: objectUrl,
              convertedFromHeic,
            });
            return;
          }
          const file = await readEntryFile(entry);
          if (cancelled) return;
          objectUrl = URL.createObjectURL(file);
          if (isAudioExtension(ext) || entry.mimeType.startsWith('audio/')) {
            setPreview({ kind: 'audio', url: objectUrl });
            return;
          }
          if (isVideoExtension(ext) || entry.mimeType.startsWith('video/')) {
            setPreview({ kind: 'video', url: objectUrl });
            return;
          }
        }

        // 3. PDF: stream via object URL and render interactive page stepper starting at page 1
        if (entry.editorKind === 'pdf') {
          setPdfPageNum(1);
          const file = await readEntryFile(entry);
          if (cancelled) return;
          objectUrl = URL.createObjectURL(file);
          const task = pdfjsLib.getDocument({
            url: objectUrl,
            rangeChunkSize: 65536,
          });
          const pdfDoc = await task.promise;
          if (cancelled) {
            await pdfDoc.cleanup();
            return;
          }
          pdfDocRef.current = pdfDoc;
          await renderPdfPage(1);
          return;
        }

        // 4. Word .docx quick preview
        if (entry.editorKind === 'docx') {
          const buf = await readEntryAsArrayBuffer(entry);
          const res = await mammoth.convertToHtml(
            { arrayBuffer: buf },
            { styleMap: DOCX_MAMMOTH_STYLE_MAP }
          );
          if (cancelled) return;
          setPreview({
            kind: 'html',
            html: sanitizeDocxHtml(res.value || '<p>Documento vazio.</p>'),
            subtitle: 'Prévia rápida de documento Word (.docx)',
          });
          return;
        }

        // 5. RTF / ODT quick preview
        if (entry.editorKind === 'rich-read') {
          if (ext === 'odt') {
            const buf = await readEntryAsArrayBuffer(entry);
            const res = await parseOdtToSafeHtml(buf);
            if (cancelled) return;
            setPreview({
              kind: 'html',
              html: res.html,
              subtitle: 'Documento OpenDocument (.odt)',
            });
          } else {
            const slice = await readEntryTextSlice(entry, 256 * 1024, 'windows-1252');
            const res = parseRtfToSafeHtml(slice.text);
            if (cancelled) return;
            setPreview({
              kind: 'html',
              html: res.html,
              subtitle: 'Documento RTF',
            });
          }
          return;
        }

        // 6. Spreadsheets / CSV: preview first 30 rows
        if (entry.editorKind === 'spreadsheet') {
          if (ext === 'csv') {
            const slice = await readEntryTextSlice(entry, 128 * 1024);
            if (cancelled) return;
            const lines = slice.text.split(/\r?\n/).filter(Boolean).slice(0, 30);
            const sep =
              (lines[0]?.match(/;/g)?.length ?? 0) >
              (lines[0]?.match(/,/g)?.length ?? 0)
                ? ';'
                : ',';
            const rows = lines.map((l) => l.split(sep).slice(0, 12));
            setPreview({
              kind: 'sheet',
              sheetNames: ['CSV'],
              rows,
              truncated: slice.truncated || lines.length >= 30,
            });
            return;
          }
          const buf = await readEntryAsArrayBuffer(entry);
          if (cancelled) return;
          const wb = XLSX.read(buf, { type: 'array', sheetRows: 30 });
          const first = wb.SheetNames[0];
          const rawRows = first
            ? XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[first], {
                header: 1,
                defval: '',
              })
            : [];
          setPreview({
            kind: 'sheet',
            sheetNames: wb.SheetNames,
            rows: rawRows.slice(0, 30).map((r) =>
              Array.isArray(r) ? r.slice(0, 12).map((v) => String(v ?? '')) : []
            ),
            truncated: rawRows.length >= 30,
          });
          return;
        }

        // 7. Archive contents preview (ZIP, RAR4/5, TAR, TAR.GZ, GZIP, 7Z)
        if (entry.editorKind === 'zip') {
          const buf = await readEntryAsArrayBuffer(entry);
          const inspected = await inspectArchiveBuffer(buf, entry.name);
          if (cancelled) return;
          setPreview({
            kind: 'zip',
            formatLabel: inspected.formatLabel,
            notice: inspected.notice,
            totalCount: inspected.entries.length,
            items: inspected.entries.slice(0, 50).map((f) => ({
              name: f.path,
              size: f.size,
              dir: f.dir,
            })),
          });
          return;
        }

        // 8. SQLite schema summary
        if (entry.editorKind === 'sqlite') {
          const [SQL, buf] = await Promise.all([
            initSqlJs({ locateFile: () => sqlWasmUrl }),
            readEntryAsArrayBuffer(entry),
          ]);
          if (cancelled) return;
          const db = new SQL.Database(new Uint8Array(buf));
          const tables: { name: string; rowCount: number }[] = [];
          try {
            const res = db.exec(
              `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;`
            );
            for (const row of res[0]?.values ?? []) {
              const tName = String(row[0] ?? '');
              let count = 0;
              try {
                const cRes = db.exec(
                  `SELECT COUNT(*) FROM "${tName.replace(/"/g, '""')}";`
                );
                count = Number(cRes[0]?.values[0]?.[0] ?? 0);
              } catch {
                count = 0;
              }
              tables.push({ name: tName, rowCount: count });
            }
          } finally {
            db.close();
          }
          setPreview({ kind: 'sqlite', tables });
          return;
        }

        setPreview({ kind: 'metadata-only' });
      } catch (err) {
        if (!cancelled) {
          setPreview({
            kind: 'error',
            message:
              err instanceof Error
                ? err.message
                : 'Não foi possível gerar pré-visualização rápida.',
          });
        }
      }
    }

    void loadQuickPreview();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      if (pdfDocRef.current) {
        pdfRenderTokenRef.current += 1;
        void pdfDocRef.current.cleanup().catch(() => {});
        pdfDocRef.current = null;
      }
    };
  }, [entry, renderPdfPage]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4 sm:p-8"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Quick Look: ${entry.name}`}
    >
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileTypeIcon
              category={entry.category}
              extension={entry.extension}
              className="w-5 h-5"
            />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {entry.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {getCategoryLabel(entry.category, entry.extension)} ·{' '}
                {formatBytes(entry.size)} · {formatDate(entry.lastModified)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!prevEntry}
              onClick={() => prevEntry && onNavigate(prevEntry)}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
              title="Anterior (Seta esquerda)"
              aria-label="Arquivo anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!nextEntry}
              onClick={() => nextEntry && onNavigate(nextEntry)}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
              title="Próximo (Seta direita)"
              aria-label="Próximo arquivo"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onDownload(entry)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Baixar
            </button>

            <button
              type="button"
              onClick={() => onOpenEditor(entry)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Abrir no editor
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Fechar (Espaço ou Esc)"
              aria-label="Fechar pré-visualização"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Preview Body */}
        <div className="flex-1 overflow-auto bg-slate-50 dark:bg-slate-950 p-4 sm:p-6 flex items-center justify-center min-h-[320px]">
          {preview.kind === 'loading' && (
            <div className="flex flex-col items-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
              <span className="text-xs">Carregando prévia instantânea...</span>
            </div>
          )}

          {preview.kind === 'error' && (
            <div className="text-center max-w-md space-y-2">
              <p className="text-sm font-medium text-red-600 dark:text-red-400">
                {preview.message}
              </p>
              <button
                type="button"
                onClick={() => onOpenEditor(entry)}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white"
              >
                Abrir no editor completo
              </button>
            </div>
          )}

          {preview.kind === 'text' && (
            <div className="w-full h-full flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden self-stretch">
              <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Codificação: {preview.encodingLabel}</span>
                {preview.truncated && (
                  <span>Exibindo primeiros 64 KB para leitura instantânea</span>
                )}
              </div>
              <pre className="flex-1 overflow-auto p-4 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                {preview.text || '(Arquivo vazio)'}
              </pre>
            </div>
          )}

          {preview.kind === 'image' && (
            <div className="flex flex-col items-center gap-2 max-h-full">
              <img
                src={preview.url}
                alt={entry.name}
                className="max-w-full max-h-[68vh] object-contain rounded-lg shadow-sm"
              />
              {preview.convertedFromHeic && (
                <p className="text-[11px] text-slate-500">
                  Convertida localmente de HEIC para pré-visualização
                </p>
              )}
            </div>
          )}

          {preview.kind === 'audio' && (
            <div className="w-full max-w-md p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 text-center">
              <FileTypeIcon
                category={entry.category}
                extension={entry.extension}
                className="w-12 h-12 mx-auto"
              />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">
                {entry.name}
              </p>
              <audio src={preview.url} controls autoPlay className="w-full" />
            </div>
          )}

          {preview.kind === 'video' && (
            <video
              src={preview.url}
              controls
              autoPlay
              className="max-w-full max-h-[68vh] rounded-lg bg-black shadow-md"
            />
          )}

          {preview.kind === 'pdf' && (
            <div className="flex flex-col items-center gap-2.5">
              <canvas
                ref={pdfCanvasRef}
                style={{
                  width: Math.min(preview.width, 720),
                  height: 'auto',
                }}
                className="rounded shadow-md bg-white border border-slate-200 dark:border-slate-800"
              />
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                {preview.pageCount > 1 && (
                  <button
                    type="button"
                    disabled={pdfPageNum <= 1 || pdfRenderingPage}
                    onClick={() => void renderPdfPage(pdfPageNum - 1)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                    title="Página anterior (PageUp)"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Anterior</span>
                  </button>
                )}
                <span>
                  Página {pdfPageNum} de {preview.pageCount}
                </span>
                {preview.pageCount > 1 && (
                  <button
                    type="button"
                    disabled={pdfPageNum >= preview.pageCount || pdfRenderingPage}
                    onClick={() => void renderPdfPage(pdfPageNum + 1)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                    title="Próxima página (PageDown)"
                  >
                    <span>Próxima</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {preview.kind === 'html' && (
            <div className="w-full self-stretch flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                {preview.subtitle}
              </div>
              <div
                className="flex-1 overflow-auto p-6 prose prose-sm dark:prose-invert max-w-none"
                dangerouslySetInnerHTML={{ __html: preview.html }}
              />
            </div>
          )}

          {preview.kind === 'sheet' && (
            <div className="w-full self-stretch flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 flex items-center justify-between">
                <span>Abas: {preview.sheetNames.join(', ')}</span>
                {preview.truncated && <span>Primeiras 30 linhas</span>}
              </div>
              <div className="flex-1 overflow-auto">
                <table className="w-full border-collapse text-xs">
                  <tbody>
                    {preview.rows.map((r, rIdx) => (
                      <tr
                        key={rIdx}
                        className={
                          rIdx === 0
                            ? 'bg-slate-100 dark:bg-slate-800 font-semibold'
                            : 'border-t border-slate-200 dark:border-slate-800'
                        }
                      >
                        {r.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="px-2.5 py-1.5 border-r border-slate-200 dark:border-slate-800 max-w-[180px] truncate text-slate-800 dark:text-slate-200"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {preview.kind === 'zip' && (
            <div className="w-full self-stretch flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 font-bold text-[10px]">
                    {preview.formatLabel}
                  </span>
                  <span>
                    {preview.totalCount} item(ns) no arquivo compactado
                  </span>
                </div>
                {preview.totalCount > preview.items.length && (
                  <span>Exibindo primeiros {preview.items.length}</span>
                )}
              </div>
              {preview.notice && (
                <div className="px-4 py-2 bg-amber-50/80 dark:bg-amber-950/30 border-b border-amber-200/70 dark:border-amber-900/50 text-[11px] text-amber-800 dark:text-amber-200">
                  {preview.notice}
                </div>
              )}
              <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
                {preview.items.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-500">
                    Abra o visualizador completo para extrair este arquivo {preview.formatLabel}.
                  </div>
                ) : (
                  preview.items.map((item) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between px-4 py-2 text-xs"
                    >
                      <span className="font-mono text-slate-800 dark:text-slate-200 truncate">
                        {item.name}
                      </span>
                      <span className="text-slate-400 tabular-nums shrink-0 ml-4">
                        {item.dir ? 'Pasta' : item.size > 0 ? formatBytes(item.size) : '—'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {preview.kind === 'sqlite' && (
            <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200">
                Banco SQLite · {preview.tables.length} tabela(s)
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {preview.tables.map((t) => (
                  <div
                    key={t.name}
                    className="flex items-center justify-between px-4 py-2 text-xs"
                  >
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {t.name}
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      {t.rowCount} registro(s)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {preview.kind === 'metadata-only' && (
            <div className="text-center space-y-2 max-w-sm">
              <FileCode2 className="w-10 h-10 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                Prévia rápida indisponível para este formato
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tamanho: {formatBytes(entry.size)} · Modificado em{' '}
                {formatDate(entry.lastModified)}
              </p>
            </div>
          )}
        </div>

        {/* Footer keyboard hint */}
        <footer className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
          <span>
            Espaço / Esc fechar · Setas / Home / End navegar · PgUp / PgDn páginas PDF · Enter abrir
          </span>
          {fileSiblings.length > 0 && currentIdx >= 0 && (
            <span className="tabular-nums">
              {currentIdx + 1} de {fileSiblings.length}
            </span>
          )}
        </footer>
      </div>
    </div>
  );
}
