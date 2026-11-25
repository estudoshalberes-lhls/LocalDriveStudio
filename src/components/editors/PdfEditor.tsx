import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  FilePlus,
  FilePlus2,
  FileText,
  FolderArchive,
  Hash,
  Highlighter,
  ImageDown,
  Loader2,
  Maximize2,
  MousePointer2,
  PenTool,
  Redo2,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  Square,
  Stamp,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
} from '../../services/fileSystem';
import type { BaseEditorProps, EditorHandle } from './types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ToolMode = 'select' | 'text' | 'highlight' | 'redact' | 'rect' | 'draw';

interface PdfAnnotation {
  id: string;
  kind: 'text' | 'highlight' | 'redact' | 'rect';
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  text: string;
  color: string;
  fontSize: number;
}

interface PdfStroke {
  id: string;
  points: { xPct: number; yPct: number }[];
  color: string;
  width: number;
}

interface LogicalPdfPage {
  id: string;
  sourceIdx: number;
  sourcePageIndex: number; // 0-based
  rotationDelta: number; // multiples of 90
  annotations: PdfAnnotation[];
  strokes: PdfStroke[];
}

interface WatermarkConfig {
  enabled: boolean;
  text: string;
  color: string;
  opacity: number;
}

interface SearchBox {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
}

function foldSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function hexToPdfRgb(hex: string) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(
    Number.isFinite(r) ? r : 0.1,
    Number.isFinite(g) ? g : 0.1,
    Number.isFinite(b) ? b : 0.1
  );
}

function toWinAnsiSafe(text: string): string {
  return text.replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function describePaperSize(ptW: number, ptH: number): string {
  const mmW = Math.round((ptW / 72) * 25.4);
  const mmH = Math.round((ptH / 72) * 25.4);
  const minD = Math.min(mmW, mmH);
  const maxD = Math.max(mmW, mmH);
  let label = '';
  if (Math.abs(minD - 210) <= 4 && Math.abs(maxD - 297) <= 4) label = ' · A4';
  else if (Math.abs(minD - 216) <= 4 && Math.abs(maxD - 279) <= 4) label = ' · Carta';
  else if (Math.abs(minD - 148) <= 4 && Math.abs(maxD - 210) <= 4) label = ' · A5';
  else if (Math.abs(minD - 297) <= 4 && Math.abs(maxD - 420) <= 4) label = ' · A3';
  return `${mmW} × ${mmH} mm${label}`;
}

function parsePageRangeInput(input: string, maxPages: number): number[] {
  const indices: number[] = [];
  const seen = new Set<number>();
  const tokens = input.split(/[,;\s]+/).filter(Boolean);

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      const start = Math.max(1, Math.min(maxPages, Number(rangeMatch[1])));
      const end = Math.max(1, Math.min(maxPages, Number(rangeMatch[2])));
      const step = start <= end ? 1 : -1;
      for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
        const idx = p - 1;
        if (!seen.has(idx)) {
          seen.add(idx);
          indices.push(idx);
        }
      }
    } else if (/^\d+$/.test(token)) {
      const num = Number(token);
      if (num >= 1 && num <= maxPages) {
        const idx = num - 1;
        if (!seen.has(idx)) {
          seen.add(idx);
          indices.push(idx);
        }
      }
    }
  }
  return indices;
}

function clonePages(list: LogicalPdfPage[]): LogicalPdfPage[] {
  return list.map((p) => ({
    ...p,
    annotations: p.annotations.map((a) => ({ ...a })),
    strokes: p.strokes.map((s) => ({
      ...s,
      points: s.points.map((pt) => ({ ...pt })),
    })),
  }));
}

interface PdfPageThumbnailProps {
  proxy: pdfjsLib.PDFDocumentProxy | undefined;
  sourcePageIndex: number;
  rotationDelta: number;
}

function PdfPageThumbnail({
  proxy,
  sourcePageIndex,
  rotationDelta,
}: PdfPageThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: ReturnType<pdfjsLib.PDFPageProxy['render']> | null = null;

    async function drawThumb() {
      const canvas = canvasRef.current;
      if (!canvas || !proxy) return;
      try {
        const page = await proxy.getPage(sourcePageIndex + 1);
        if (cancelled) return;
        const baseViewport = page.getViewport({
          scale: 1,
          rotation: (page.rotate + rotationDelta) % 360,
        });
        const thumbScale = Math.min(
          112 / baseViewport.width,
          142 / baseViewport.height
        );
        const viewport = page.getViewport({
          scale: Math.max(0.15, thumbScale),
          rotation: (page.rotate + rotationDelta) % 360,
        });
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        renderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
      } catch {
        // Ignore cancelled thumbnail renders
      }
    }

    void drawThumb();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [proxy, rotationDelta, sourcePageIndex]);

  return (
    <canvas
      ref={canvasRef}
      className="mx-auto block rounded border border-slate-200 dark:border-slate-700 bg-white max-w-full"
    />
  );
}

export const PdfEditor = forwardRef<EditorHandle, BaseEditorProps>(
  function PdfEditor(
    { entry, onDirtyChange, onError, onSaveCompanionFile },
    ref
  ) {
    const [loading, setLoading] = useState(true);
    const [pages, setPages] = useState<LogicalPdfPage[]>([]);
    const [activePageIdx, setActivePageIdx] = useState(0);
    const [pageInput, setPageInput] = useState('1');
    const [zoom, setZoom] = useState(1.1);
    const [tool, setTool] = useState<ToolMode>('select');
    const [textColor, setTextColor] = useState('#1d4ed8');
    const [highlightColor, setHighlightColor] = useState('#facc15');
    const [rectColor, setRectColor] = useState('#dc2626');
    const [drawColor, setDrawColor] = useState('#0f172a');
    const [strokeWidth, setStrokeWidth] = useState(2.4);
    const [fontSize, setFontSize] = useState(14);
    const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
    const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
      width: 612,
      height: 792,
    });
    const [basePagePoints, setBasePagePoints] = useState<{
      width: number;
      height: number;
    }>({ width: 595, height: 842 });
    const [draftStroke, setDraftStroke] = useState<
      { xPct: number; yPct: number }[] | null
    >(null);
    const [proxyVersion, setProxyVersion] = useState(0);

    // Search + on-page match boxes
    const [searchTerm, setSearchTerm] = useState('');
    const [searchMatches, setSearchMatches] = useState<number[]>([]);
    const [activeMatchCursor, setActiveMatchCursor] = useState(0);
    const [searching, setSearching] = useState(false);
    const [searchHighlightBoxes, setSearchHighlightBoxes] = useState<SearchBox[]>([]);

    // Undo / Redo history
    const [historyPast, setHistoryPast] = useState<LogicalPdfPage[][]>([]);
    const [historyFuture, setHistoryFuture] = useState<LogicalPdfPage[][]>([]);

    // Text Extraction & Reading Drawer
    const [showTextDrawer, setShowTextDrawer] = useState(false);
    const [pageExtractedText, setPageExtractedText] = useState('');
    const [loadingText, setLoadingText] = useState(false);
    const [copiedText, setCopiedText] = useState(false);
    const [exportingFullText, setExportingFullText] = useState(false);

    // Watermark & Page Numbers
    const [showWatermarkPanel, setShowWatermarkPanel] = useState(false);
    const [watermark, setWatermark] = useState<WatermarkConfig>({
      enabled: false,
      text: 'CONFIDENCIAL',
      color: '#dc2626',
      opacity: 0.22,
    });
    const [addPageNumbers, setAddPageNumbers] = useState(false);

    // Extract / split & batch PNG export
    const [showExtractPanel, setShowExtractPanel] = useState(false);
    const [extractRange, setExtractRange] = useState('1');
    const [extracting, setExtracting] = useState(false);
    const [exportingPng, setExportingPng] = useState(false);
    const [exportingZipProgress, setExportingZipProgress] = useState<string | null>(
      null
    );

    // Drag-to-reorder thumbnail state
    const [draggedThumbIdx, setDraggedThumbIdx] = useState<number | null>(null);

    const sourcesRef = useRef<Uint8Array[]>([]);
    const pdfProxiesRef = useRef<pdfjsLib.PDFDocumentProxy[]>([]);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);
    const viewportScrollRef = useRef<HTMLDivElement>(null);
    const mergeInputRef = useRef<HTMLInputElement>(null);
    const renderTaskRef = useRef<ReturnType<
      pdfjsLib.PDFPageProxy['render']
    > | null>(null);
    const dragAnnRef = useRef<{
      mode: 'move' | 'resize';
      annId: string;
      startX: number;
      startY: number;
      origXPct: number;
      origYPct: number;
      origWPct: number;
      origHPct: number;
    } | null>(null);

    useEffect(() => {
      setPageInput(String(activePageIdx + 1));
    }, [activePageIdx]);

    useEffect(() => {
      let cancelled = false;

      async function loadPdf() {
        setLoading(true);
        try {
          const buffer = await readEntryAsArrayBuffer(entry);
          if (cancelled) return;
          const bytes = new Uint8Array(buffer);
          const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
          const proxy = await loadingTask.promise;
          if (cancelled) {
            await proxy.cleanup();
            return;
          }

          sourcesRef.current = [bytes];
          pdfProxiesRef.current = [proxy];
          setProxyVersion((v) => v + 1);

          const initialPages: LogicalPdfPage[] = Array.from(
            { length: proxy.numPages },
            (_, idx) => ({
              id: `p-0-${idx}-${Date.now()}`,
              sourceIdx: 0,
              sourcePageIndex: idx,
              rotationDelta: 0,
              annotations: [],
              strokes: [],
            })
          );
          setPages(initialPages);
          setActivePageIdx(0);
          setExtractRange(proxy.numPages > 1 ? `1-${proxy.numPages}` : '1');
          setSelectedAnnId(null);
          setHistoryPast([]);
          setHistoryFuture([]);
          setSearchMatches([]);
          setSearchHighlightBoxes([]);
          onDirtyChange(false);
        } catch (err) {
          if (!cancelled) {
            onError(
              err instanceof Error
                ? `Não foi possível carregar o PDF: ${err.message}`
                : 'Arquivo PDF corrompido ou protegido por senha.'
            );
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      void loadPdf();
      return () => {
        cancelled = true;
        renderTaskRef.current?.cancel();
        pdfProxiesRef.current.forEach((p) => {
          void p.cleanup();
        });
        pdfProxiesRef.current = [];
        sourcesRef.current = [];
      };
    }, [entry, onDirtyChange, onError]);

    const activePage = pages[activePageIdx] ?? null;

    const commitPages = useCallback(
      (updater: (prev: LogicalPdfPage[]) => LogicalPdfPage[]) => {
        setPages((prev) => {
          setHistoryPast((past) => [...past.slice(-29), clonePages(prev)]);
          setHistoryFuture([]);
          return updater(prev);
        });
        onDirtyChange(true);
      },
      [onDirtyChange]
    );

    const handleUndo = useCallback(() => {
      setHistoryPast((past) => {
        if (past.length === 0) return past;
        const previous = past[past.length - 1];
        setPages((curr) => {
          setHistoryFuture((f) => [clonePages(curr), ...f.slice(0, 29)]);
          return previous;
        });
        setActivePageIdx((idx) => Math.min(idx, Math.max(0, previous.length - 1)));
        onDirtyChange(true);
        return past.slice(0, -1);
      });
    }, [onDirtyChange]);

    const handleRedo = useCallback(() => {
      setHistoryFuture((future) => {
        if (future.length === 0) return future;
        const next = future[0];
        setPages((curr) => {
          setHistoryPast((p) => [...p.slice(-29), clonePages(curr)]);
          return next;
        });
        setActivePageIdx((idx) => Math.min(idx, Math.max(0, next.length - 1)));
        onDirtyChange(true);
        return future.slice(1);
      });
    }, [onDirtyChange]);

    // Keyboard shortcuts: Left/Right pages, Ctrl+Z / Ctrl+Y
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
          e.preventDefault();
          handleRedo();
        } else if (e.key === 'ArrowLeft') {
          setActivePageIdx((p) => Math.max(0, p - 1));
        } else if (e.key === 'ArrowRight') {
          setActivePageIdx((p) => Math.min(pages.length - 1, p + 1));
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [handleRedo, handleUndo, pages.length]);

    // Render active page + compute live search highlight overlays
    useEffect(() => {
      let cancelled = false;

      async function renderActivePage() {
        if (!activePage || !canvasRef.current) return;
        const proxy = pdfProxiesRef.current[activePage.sourceIdx];
        if (!proxy) return;

        renderTaskRef.current?.cancel();
        try {
          const pdfPage = await proxy.getPage(activePage.sourcePageIndex + 1);
          if (cancelled) return;
          const effectiveRotation =
            (pdfPage.rotate + activePage.rotationDelta) % 360;
          const baseVp = pdfPage.getViewport({
            scale: 1,
            rotation: effectiveRotation,
          });
          setBasePagePoints({ width: baseVp.width, height: baseVp.height });

          const viewport = pdfPage.getViewport({
            scale: zoom,
            rotation: effectiveRotation,
          });

          const canvas = canvasRef.current;
          if (!canvas) return;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;
          setPageDims({ width: viewport.width, height: viewport.height });

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const task = pdfPage.render({
            canvasContext: ctx,
            viewport,
            canvas,
          });
          renderTaskRef.current = task;
          await task.promise;

          // Compute live yellow highlight boxes if searchTerm is active
          const foldedQuery = foldSearch(searchTerm.trim());
          if (foldedQuery && !cancelled) {
            const content = await pdfPage.getTextContent();
            if (cancelled) return;
            const boxes: SearchBox[] = [];
            for (const rawItem of content.items) {
              if (!('str' in rawItem) || !rawItem.str) continue;
              if (!foldSearch(rawItem.str).includes(foldedQuery)) continue;
              const tx = pdfjsLib.Util.transform(
                viewport.transform,
                rawItem.transform
              );
              const fontH = Math.max(10, Math.hypot(tx[2], tx[3]));
              const itemW = Math.max(16, (rawItem.width || 24) * viewport.scale);
              const x = tx[4];
              const y = tx[5] - fontH;
              boxes.push({
                xPct: Math.max(0, Math.min(0.98, x / viewport.width)),
                yPct: Math.max(0, Math.min(0.98, y / viewport.height)),
                wPct: Math.min(1, itemW / viewport.width),
                hPct: Math.min(0.15, (fontH * 1.2) / viewport.height),
              });
            }
            setSearchHighlightBoxes(boxes);
          } else if (!cancelled) {
            setSearchHighlightBoxes([]);
          }
        } catch (err) {
          if (
            err instanceof Error &&
            err.name !== 'RenderingCancelledException'
          ) {
            // ignore transient cancellation
          }
        }
      }

      void renderActivePage();
      return () => {
        cancelled = true;
        renderTaskRef.current?.cancel();
      };
    }, [activePage, searchTerm, zoom]);

    // Extract text for current page whenever Text Drawer is open
    useEffect(() => {
      if (!showTextDrawer || !activePage) return;
      let cancelled = false;
      async function loadPageText() {
        setLoadingText(true);
        try {
          const proxy = pdfProxiesRef.current[activePage!.sourceIdx];
          if (!proxy) return;
          const pdfPage = await proxy.getPage(activePage!.sourcePageIndex + 1);
          const content = await pdfPage.getTextContent();
          if (cancelled) return;
          const lines: string[] = [];
          let currentLine = '';
          let lastY: number | null = null;
          for (const item of content.items) {
            if (!('str' in item)) continue;
            const y = Math.round(item.transform[5]);
            if (lastY !== null && Math.abs(y - lastY) > 6) {
              lines.push(currentLine.trim());
              currentLine = item.str;
            } else {
              currentLine += (currentLine && item.str && !currentLine.endsWith(' ') ? ' ' : '') + item.str;
            }
            lastY = y;
          }
          if (currentLine.trim()) lines.push(currentLine.trim());
          setPageExtractedText(
            lines.join('\n').trim() ||
              '(Nenhum texto selecionável encontrado nesta página — pode ser uma imagem digitalizada.)'
          );
        } finally {
          if (!cancelled) setLoadingText(false);
        }
      }
      void loadPageText();
      return () => {
        cancelled = true;
      };
    }, [activePage, showTextDrawer]);

    const mutateActivePage = useCallback(
      (updater: (page: LogicalPdfPage) => LogicalPdfPage, recordHistory = true) => {
        const apply = (prev: LogicalPdfPage[]) =>
          prev.map((p, idx) => (idx === activePageIdx ? updater(p) : p));
        if (recordHistory) {
          commitPages(apply);
        } else {
          setPages(apply);
          onDirtyChange(true);
        }
      },
      [activePageIdx, commitPages, onDirtyChange]
    );

    useEffect(() => {
      const handleMove = (e: PointerEvent) => {
        const drag = dragAnnRef.current;
        const overlay = overlayRef.current;
        if (!drag || !overlay) return;
        const rect = overlay.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const dxPct = (e.clientX - drag.startX) / rect.width;
        const dyPct = (e.clientY - drag.startY) / rect.height;

        mutateActivePage(
          (p) => ({
            ...p,
            annotations: p.annotations.map((ann) => {
              if (ann.id !== drag.annId) return ann;
              if (drag.mode === 'move') {
                return {
                  ...ann,
                  xPct: Math.max(0, Math.min(0.95, drag.origXPct + dxPct)),
                  yPct: Math.max(0, Math.min(0.95, drag.origYPct + dyPct)),
                };
              }
              return {
                ...ann,
                wPct: Math.max(
                  0.04,
                  Math.min(1 - ann.xPct, drag.origWPct + dxPct)
                ),
                hPct: Math.max(
                  0.02,
                  Math.min(1 - ann.yPct, drag.origHPct + dyPct)
                ),
              };
            }),
          }),
          false
        );
      };

      const handleUp = () => {
        dragAnnRef.current = null;
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      return () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };
    }, [mutateActivePage]);

    const buildPdfBytesForPages = useCallback(
      async (targetPages: LogicalPdfPage[]): Promise<Uint8Array> => {
        const outPdf = await PDFDocument.create();
        const font = await outPdf.embedFont(StandardFonts.Helvetica);
        const boldFont = await outPdf.embedFont(StandardFonts.HelveticaBold);

        const loadedSources: PDFDocument[] = [];
        for (const srcBytes of sourcesRef.current) {
          const doc = await PDFDocument.load(srcBytes, {
            ignoreEncryption: true,
          });
          loadedSources.push(doc);
        }

        for (let pIdx = 0; pIdx < targetPages.length; pIdx++) {
          const logical = targetPages[pIdx];
          const srcDoc = loadedSources[logical.sourceIdx];
          const [copiedPage] = await outPdf.copyPages(srcDoc, [
            logical.sourcePageIndex,
          ]);
          outPdf.addPage(copiedPage);

          if (logical.rotationDelta !== 0) {
            const currentAngle = copiedPage.getRotation().angle;
            copiedPage.setRotation(
              degrees((currentAngle + logical.rotationDelta) % 360)
            );
          }

          const { width, height } = copiedPage.getSize();

          for (const ann of logical.annotations) {
            const color = hexToPdfRgb(ann.color);
            const rectW = ann.wPct * width;
            const rectH = ann.hPct * height;
            const x = ann.xPct * width;
            const y = height - ann.yPct * height - rectH;

            if (ann.kind === 'highlight') {
              copiedPage.drawRectangle({
                x,
                y,
                width: rectW,
                height: rectH,
                color,
                opacity: 0.35,
              });
            } else if (ann.kind === 'redact') {
              copiedPage.drawRectangle({
                x,
                y,
                width: rectW,
                height: rectH,
                color: rgb(0.05, 0.05, 0.06),
                opacity: 1,
              });
            } else if (ann.kind === 'rect') {
              copiedPage.drawRectangle({
                x,
                y,
                width: rectW,
                height: rectH,
                borderColor: color,
                borderWidth: 2,
              });
            } else if (ann.kind === 'text' && ann.text.trim()) {
              const textY = height - ann.yPct * height - ann.fontSize;
              copiedPage.drawText(toWinAnsiSafe(ann.text), {
                x,
                y: Math.max(8, textY),
                size: ann.fontSize,
                font,
                color,
              });
            }
          }

          for (const stroke of logical.strokes) {
            if (stroke.points.length < 2) continue;
            const strokeColor = hexToPdfRgb(stroke.color);
            for (let i = 1; i < stroke.points.length; i++) {
              const p0 = stroke.points[i - 1];
              const p1 = stroke.points[i];
              copiedPage.drawLine({
                start: { x: p0.xPct * width, y: height - p0.yPct * height },
                end: { x: p1.xPct * width, y: height - p1.yPct * height },
                thickness: stroke.width,
                color: strokeColor,
              });
            }
          }

          if (watermark.enabled && watermark.text.trim()) {
            const safeWm = toWinAnsiSafe(watermark.text.trim());
            const wmSize = Math.max(
              22,
              Math.min(64, Math.floor(Math.min(width, height) * 0.085))
            );
            const wmWidth = boldFont.widthOfTextAtSize(safeWm, wmSize);
            const diagOffset = (wmWidth / 2) * Math.SQRT1_2;
            copiedPage.drawText(safeWm, {
              x: width / 2 - diagOffset,
              y: height / 2 - diagOffset,
              size: wmSize,
              font: boldFont,
              color: hexToPdfRgb(watermark.color),
              opacity: watermark.opacity,
              rotate: degrees(45),
            });
          }

          if (addPageNumbers) {
            const footerText = `Pagina ${pIdx + 1} de ${targetPages.length}`;
            const fw = font.widthOfTextAtSize(footerText, 9);
            copiedPage.drawText(footerText, {
              x: (width - fw) / 2,
              y: 20,
              size: 9,
              font,
              color: rgb(0.35, 0.4, 0.46),
            });
          }
        }

        return await outPdf.save();
      },
      [addPageNumbers, watermark]
    );

    useImperativeHandle(
      ref,
      () => ({
        async getPayload() {
          return await buildPdfBytesForPages(pages);
        },
      }),
      [buildPdfBytesForPages, pages]
    );

    const renderPageToPngBlob = useCallback(
      async (logical: LogicalPdfPage, pageNum: number, total: number): Promise<Blob> => {
        const proxy = pdfProxiesRef.current[logical.sourceIdx];
        if (!proxy) throw new Error('Fonte PDF indisponível.');
        const pdfPage = await proxy.getPage(logical.sourcePageIndex + 1);
        const effectiveRotation = (pdfPage.rotate + logical.rotationDelta) % 360;
        const scale = 2;
        const viewport = pdfPage.getViewport({
          scale,
          rotation: effectiveRotation,
        });

        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = Math.floor(viewport.width);
        exportCanvas.height = Math.floor(viewport.height);
        const ctx = exportCanvas.getContext('2d');
        if (!ctx) throw new Error('Contexto 2D indisponível.');

        await pdfPage.render({
          canvasContext: ctx,
          viewport,
          canvas: exportCanvas,
        }).promise;

        const w = exportCanvas.width;
        const h = exportCanvas.height;

        for (const ann of logical.annotations) {
          if (ann.kind === 'highlight') {
            ctx.save();
            ctx.globalAlpha = 0.35;
            ctx.fillStyle = ann.color;
            ctx.fillRect(ann.xPct * w, ann.yPct * h, ann.wPct * w, ann.hPct * h);
            ctx.restore();
          } else if (ann.kind === 'redact') {
            ctx.save();
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(ann.xPct * w, ann.yPct * h, ann.wPct * w, ann.hPct * h);
            ctx.restore();
          } else if (ann.kind === 'rect') {
            ctx.save();
            ctx.strokeStyle = ann.color;
            ctx.lineWidth = 3 * scale;
            ctx.strokeRect(ann.xPct * w, ann.yPct * h, ann.wPct * w, ann.hPct * h);
            ctx.restore();
          } else if (ann.kind === 'text' && ann.text.trim()) {
            ctx.save();
            ctx.fillStyle = ann.color;
            ctx.font = `${ann.fontSize * scale}px sans-serif`;
            ctx.textBaseline = 'top';
            ctx.fillText(ann.text, ann.xPct * w, ann.yPct * h);
            ctx.restore();
          }
        }

        for (const stroke of logical.strokes) {
          if (stroke.points.length < 2) continue;
          ctx.save();
          ctx.strokeStyle = stroke.color;
          ctx.lineWidth = stroke.width * scale;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          stroke.points.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(pt.xPct * w, pt.yPct * h);
            else ctx.lineTo(pt.xPct * w, pt.yPct * h);
          });
          ctx.stroke();
          ctx.restore();
        }

        if (watermark.enabled && watermark.text.trim()) {
          ctx.save();
          ctx.translate(w / 2, h / 2);
          ctx.rotate(-Math.PI / 4);
          ctx.globalAlpha = watermark.opacity;
          ctx.fillStyle = watermark.color;
          const wmPx = Math.max(36, Math.floor(Math.min(w, h) * 0.085));
          ctx.font = `bold ${wmPx}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(watermark.text.trim(), 0, 0);
          ctx.restore();
        }

        if (addPageNumbers) {
          ctx.save();
          ctx.fillStyle = '#475569';
          ctx.font = `${18}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(`Página ${pageNum} de ${total}`, w / 2, h - 28);
          ctx.restore();
        }

        return await new Promise<Blob>((resolve, reject) => {
          exportCanvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Falha ao codificar PNG.'))),
            'image/png'
          );
        });
      },
      [addPageNumbers, watermark]
    );

    const handleExtractPages = async () => {
      const indices = parsePageRangeInput(extractRange, pages.length);
      if (indices.length === 0) {
        onError(
          `Intervalo inválido. Use números entre 1 e ${pages.length} (ex.: 1-3, 5).`
        );
        return;
      }
      setExtracting(true);
      try {
        const subset = indices.map((idx) => pages[idx]);
        const bytes = await buildPdfBytesForPages(subset);
        const base = entry.name.replace(/\.pdf$/i, '');
        const cleanTag = extractRange.replace(/[^0-9,-]/g, '').replace(/,/g, '_');
        const outName = `${base}_pags_${cleanTag || 'extraidas'}.pdf`;

        if (onSaveCompanionFile) {
          await onSaveCompanionFile(outName, bytes, 'application/pdf');
        } else {
          downloadBlobAsFile(bytes, outName, 'application/pdf');
        }
        setShowExtractPanel(false);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao extrair páginas: ${err.message}`
            : 'Falha ao gerar PDF extraído.'
        );
      } finally {
        setExtracting(false);
      }
    };

    const handleExportActivePagePng = async () => {
      if (!activePage || exportingPng) return;
      setExportingPng(true);
      try {
        const pngBlob = await renderPageToPngBlob(
          activePage,
          activePageIdx + 1,
          pages.length
        );
        const base = entry.name.replace(/\.pdf$/i, '');
        const pngName = `${base}_pag_${activePageIdx + 1}.png`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(pngName, pngBlob, 'image/png');
        } else {
          downloadBlobAsFile(pngBlob, pngName, 'image/png');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao exportar PNG: ${err.message}`
            : 'Não foi possível exportar a página como PNG.'
        );
      } finally {
        setExportingPng(false);
      }
    };

    const handleExportAllPagesZip = async () => {
      if (exportingZipProgress || pages.length === 0) return;
      try {
        const zip = new JSZip();
        const base = entry.name.replace(/\.pdf$/i, '');
        for (let i = 0; i < pages.length; i++) {
          setExportingZipProgress(`${i + 1}/${pages.length}`);
          const blob = await renderPageToPngBlob(pages[i], i + 1, pages.length);
          const pad = String(i + 1).padStart(String(pages.length).length, '0');
          zip.file(`${base}_pag_${pad}.png`, blob);
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const zipName = `${base}_paginas_png.zip`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(zipName, zipBlob, 'application/zip');
        } else {
          downloadBlobAsFile(zipBlob, zipName, 'application/zip');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao exportar ZIP de imagens: ${err.message}`
            : 'Falha ao exportar páginas em lote.'
        );
      } finally {
        setExportingZipProgress(null);
      }
    };

    const handleExportAllText = async () => {
      if (exportingFullText) return;
      setExportingFullText(true);
      try {
        const parts: string[] = [];
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          const proxy = pdfProxiesRef.current[p.sourceIdx];
          if (!proxy) continue;
          const pdfPage = await proxy.getPage(p.sourcePageIndex + 1);
          const content = await pdfPage.getTextContent();
          const text = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          parts.push(`--- Página ${i + 1} ---\n${text}`);
        }
        const blob = new Blob([parts.join('\n\n')], {
          type: 'text/plain;charset=utf-8',
        });
        const base = entry.name.replace(/\.pdf$/i, '');
        const txtName = `${base}.txt`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(txtName, blob, 'text/plain;charset=utf-8');
        } else {
          downloadBlobAsFile(blob, txtName, 'text/plain;charset=utf-8');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao extrair texto do PDF: ${err.message}`
            : 'Falha ao exportar texto do PDF.'
        );
      } finally {
        setExportingFullText(false);
      }
    };

    const handleSearchText = async () => {
      const q = foldSearch(searchTerm.trim());
      if (!q) {
        setSearchMatches([]);
        setSearchHighlightBoxes([]);
        return;
      }
      setSearching(true);
      try {
        const matchedPageIndices: number[] = [];
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          const proxy = pdfProxiesRef.current[p.sourceIdx];
          if (!proxy) continue;
          const pdfPage = await proxy.getPage(p.sourcePageIndex + 1);
          const content = await pdfPage.getTextContent();
          const fullText = foldSearch(
            content.items
              .map((item) => ('str' in item ? item.str : ''))
              .join(' ')
          );
          if (fullText.includes(q)) {
            matchedPageIndices.push(i);
          }
        }
        setSearchMatches(matchedPageIndices);
        setActiveMatchCursor(0);
        if (matchedPageIndices.length > 0) {
          setActivePageIdx(matchedPageIndices[0]);
        }
      } finally {
        setSearching(false);
      }
    };

    const jumpSearchMatch = (delta: -1 | 1) => {
      if (searchMatches.length === 0) return;
      const nextCursor =
        (activeMatchCursor + delta + searchMatches.length) %
        searchMatches.length;
      setActiveMatchCursor(nextCursor);
      setActivePageIdx(searchMatches[nextCursor]);
    };

    const fitToWidth = () => {
      const scrollEl = viewportScrollRef.current;
      if (!scrollEl || basePagePoints.width <= 0) return;
      const availableW = Math.max(320, scrollEl.clientWidth - 64);
      const nextZoom = Math.max(
        0.5,
        Math.min(2.4, +(availableW / basePagePoints.width).toFixed(2))
      );
      setZoom(nextZoom);
    };

    const rotateActivePage = (delta: number) => {
      mutateActivePage((p) => ({
        ...p,
        rotationDelta: (p.rotationDelta + delta + 360) % 360,
      }));
    };

    const movePage = (fromIdx: number, toIdx: number) => {
      if (toIdx < 0 || toIdx >= pages.length || fromIdx === toIdx) return;
      commitPages((prev) => {
        const next = [...prev];
        const [item] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, item);
        return next;
      });
      setActivePageIdx(toIdx);
    };

    const duplicateActivePage = () => {
      if (!activePage) return;
      const copy: LogicalPdfPage = {
        ...activePage,
        id: `p-dup-${Date.now()}`,
        annotations: activePage.annotations.map((a, i) => ({
          ...a,
          id: `${a.id}-c${i}-${Date.now()}`,
        })),
        strokes: activePage.strokes.map((s, i) => ({
          ...s,
          id: `${s.id}-c${i}-${Date.now()}`,
          points: s.points.map((pt) => ({ ...pt })),
        })),
      };
      commitPages((prev) => [
        ...prev.slice(0, activePageIdx + 1),
        copy,
        ...prev.slice(activePageIdx + 1),
      ]);
      setActivePageIdx(activePageIdx + 1);
    };

    const insertBlankA4Page = async () => {
      try {
        const blankDoc = await PDFDocument.create();
        blankDoc.addPage([595.28, 841.89]);
        const bytes = await blankDoc.save();
        const proxy = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
        const newSourceIdx = sourcesRef.current.length;
        sourcesRef.current.push(bytes);
        pdfProxiesRef.current.push(proxy);
        setProxyVersion((v) => v + 1);

        const blankLogical: LogicalPdfPage = {
          id: `p-blank-${Date.now()}`,
          sourceIdx: newSourceIdx,
          sourcePageIndex: 0,
          rotationDelta: 0,
          annotations: [],
          strokes: [],
        };
        commitPages((prev) => [
          ...prev.slice(0, activePageIdx + 1),
          blankLogical,
          ...prev.slice(activePageIdx + 1),
        ]);
        setActivePageIdx(activePageIdx + 1);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao inserir página em branco: ${err.message}`
            : 'Falha ao criar página em branco.'
        );
      }
    };

    const deletePage = (idxToDelete: number) => {
      if (pages.length <= 1) return;
      commitPages((prev) => prev.filter((_, i) => i !== idxToDelete));
      setActivePageIdx((curr) =>
        curr >= idxToDelete ? Math.max(0, curr - 1) : curr
      );
      setSelectedAnnId(null);
    };

    const handleMergePdfFile = async (
      e: React.ChangeEvent<HTMLInputElement>
    ) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const loadingTask = pdfjsLib.getDocument({ data: bytes.slice() });
        const proxy = await loadingTask.promise;
        const newSourceIdx = sourcesRef.current.length;
        sourcesRef.current.push(bytes);
        pdfProxiesRef.current.push(proxy);
        setProxyVersion((v) => v + 1);

        const appendedPages: LogicalPdfPage[] = Array.from(
          { length: proxy.numPages },
          (_, i) => ({
            id: `p-${newSourceIdx}-${i}-${Date.now()}`,
            sourceIdx: newSourceIdx,
            sourcePageIndex: i,
            rotationDelta: 0,
            annotations: [],
            strokes: [],
          })
        );
        commitPages((prev) => [...prev, ...appendedPages]);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao mesclar PDF: ${err.message}`
            : 'Não foi possível ler o PDF para mesclagem.'
        );
      }
    };

    const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!overlayRef.current || !activePage) return;
      if (tool === 'draw') return;
      if (tool === 'select') {
        setSelectedAnnId(null);
        return;
      }

      const rect = overlayRef.current.getBoundingClientRect();
      const xPct = Math.max(
        0.02,
        Math.min(0.85, (e.clientX - rect.left) / rect.width)
      );
      const yPct = Math.max(
        0.02,
        Math.min(0.9, (e.clientY - rect.top) / rect.height)
      );

      let newAnn: PdfAnnotation;
      if (tool === 'text') {
        newAnn = {
          id: `ann-${Date.now()}`,
          kind: 'text',
          xPct,
          yPct,
          wPct: 0.28,
          hPct: 0.05,
          text: 'Nova anotação',
          color: textColor,
          fontSize,
        };
      } else if (tool === 'highlight') {
        newAnn = {
          id: `ann-${Date.now()}`,
          kind: 'highlight',
          xPct,
          yPct,
          wPct: 0.26,
          hPct: 0.038,
          text: '',
          color: highlightColor,
          fontSize,
        };
      } else if (tool === 'redact') {
        newAnn = {
          id: `ann-${Date.now()}`,
          kind: 'redact',
          xPct,
          yPct,
          wPct: 0.28,
          hPct: 0.045,
          text: '',
          color: '#0f172a',
          fontSize,
        };
      } else {
        newAnn = {
          id: `ann-${Date.now()}`,
          kind: 'rect',
          xPct,
          yPct,
          wPct: 0.24,
          hPct: 0.12,
          text: '',
          color: rectColor,
          fontSize,
        };
      }

      mutateActivePage((p) => ({
        ...p,
        annotations: [...p.annotations, newAnn],
      }));
      setSelectedAnnId(newAnn.id);
      setTool('select');
    };

    const handleOverlayPointerDown = (
      e: React.PointerEvent<HTMLDivElement>
    ) => {
      if (tool !== 'draw' || !overlayRef.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      const rect = overlayRef.current.getBoundingClientRect();
      const xPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const yPct = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      setDraftStroke([{ xPct, yPct }]);
    };

    const handleOverlayPointerMove = (
      e: React.PointerEvent<HTMLDivElement>
    ) => {
      if (tool !== 'draw' || !draftStroke || !overlayRef.current) return;
      const rect = overlayRef.current.getBoundingClientRect();
      const xPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const yPct = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      setDraftStroke((prev) => (prev ? [...prev, { xPct, yPct }] : null));
    };

    const handleOverlayPointerUp = () => {
      if (tool !== 'draw' || !draftStroke) return;
      if (draftStroke.length >= 2) {
        const newStroke: PdfStroke = {
          id: `stroke-${Date.now()}`,
          points: draftStroke,
          color: drawColor,
          width: strokeWidth,
        };
        mutateActivePage((p) => ({
          ...p,
          strokes: [...p.strokes, newStroke],
        }));
      }
      setDraftStroke(null);
    };

    const undoLastStroke = () => {
      mutateActivePage((p) => ({
        ...p,
        strokes: p.strokes.slice(0, -1),
      }));
    };

    const clearPageStrokes = () => {
      mutateActivePage((p) => ({ ...p, strokes: [] }));
    };

    const selectedAnnotation = useMemo(
      () => activePage?.annotations.find((a) => a.id === selectedAnnId) ?? null,
      [activePage, selectedAnnId]
    );

    const updateSelectedAnnotation = (patch: Partial<PdfAnnotation>) => {
      if (!selectedAnnId) return;
      mutateActivePage(
        (p) => ({
          ...p,
          annotations: p.annotations.map((a) =>
            a.id === selectedAnnId ? { ...a, ...patch } : a
          ),
        }),
        false
      );
    };

    const deleteAnnotation = (id: string) => {
      mutateActivePage((p) => ({
        ...p,
        annotations: p.annotations.filter((a) => a.id !== id),
      }));
      if (selectedAnnId === id) setSelectedAnnId(null);
    };

    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center h-full gap-2 bg-slate-100 dark:bg-slate-950 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-red-600" />
          <span>Renderizando documento PDF...</span>
        </div>
      );
    }

    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        {/* PDF Pro Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
          {/* Editing tools */}
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyPast.length === 0}
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
              title="Desfazer (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyFuture.length === 0}
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
              title="Refazer (Ctrl+Y)"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

            <button
              type="button"
              onClick={() => setTool('select')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tool === 'select'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Selecionar, mover ou redimensionar anotações"
            >
              <MousePointer2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Selecionar</span>
            </button>

            <button
              type="button"
              onClick={() => setTool('text')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tool === 'text'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Clique na página para inserir caixa de texto"
            >
              <Type className="w-3.5 h-3.5" />
              <span>Texto</span>
            </button>

            <button
              type="button"
              onClick={() => setTool('highlight')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tool === 'highlight'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Clique na página para inserir marca-texto"
            >
              <Highlighter className="w-3.5 h-3.5" />
              <span>Destaque</span>
            </button>

            <button
              type="button"
              onClick={() => setTool('rect')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tool === 'rect'
                  ? 'bg-red-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Inserir caixa retangular de destaque"
            >
              <Square className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Caixa</span>
            </button>

            <button
              type="button"
              onClick={() => setTool('redact')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tool === 'redact'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Inserir tarja preta permanente de redação (ocultar dados sensíveis)"
            >
              <span className="w-3 h-3 rounded-xs bg-current inline-block" />
              <span>Tarjar</span>
            </button>

            <button
              type="button"
              onClick={() => setTool('draw')}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tool === 'draw'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Assinar ou desenhar à mão livre sobre a página"
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>Assinar</span>
            </button>

            {tool === 'draw' && (
              <div className="inline-flex items-center gap-1.5 ml-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-xs">
                <input
                  type="color"
                  value={drawColor}
                  onChange={(e) => setDrawColor(e.target.value)}
                  className="w-5 h-5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                  title="Cor da caneta"
                />
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={0.5}
                  value={strokeWidth}
                  onChange={(e) => setStrokeWidth(Number(e.target.value))}
                  className="w-16 accent-blue-600"
                  title={`Espessura: ${strokeWidth}px`}
                />
                {activePage && activePage.strokes.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={undoLastStroke}
                      className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700"
                      title="Desfazer último traço"
                    >
                      <Undo2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={clearPageStrokes}
                      className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600"
                      title="Limpar todos os desenhos desta página"
                    >
                      <Eraser className="w-3 h-3" />
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

            <button
              type="button"
              onClick={() => rotateActivePage(-90)}
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Rotacionar página 90° anti-horário"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => rotateActivePage(90)}
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Rotacionar página 90° horário"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void insertBlankA4Page()}
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Inserir página em branco A4 após a atual"
            >
              <FilePlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={duplicateActivePage}
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Duplicar página atual"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>

            <input
              ref={mergeInputRef}
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => void handleMergePdfFile(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => mergeInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              title="Anexar páginas de outro PDF local"
            >
              <FilePlus2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
              <span>Mesclar</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowExtractPanel((v) => !v);
                setShowWatermarkPanel(false);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                showExtractPanel
                  ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Extrair páginas selecionadas para um novo PDF"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>Extrair</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowWatermarkPanel((v) => !v);
                setShowExtractPanel(false);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                watermark.enabled || addPageNumbers || showWatermarkPanel
                  ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Marca d'água e numeração de páginas"
            >
              <Stamp className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Carimbo</span>
            </button>

            <button
              type="button"
              onClick={() => setShowTextDrawer((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                showTextDrawer
                  ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Extrair e copiar texto selecionável do PDF"
            >
              <FileText className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Ler Texto</span>
            </button>

            <button
              type="button"
              disabled={exportingPng}
              onClick={() => void handleExportActivePagePng()}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              title="Exportar página atual como imagem PNG (2x)"
            >
              {exportingPng ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImageDown className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              )}
              <span>PNG</span>
            </button>

            {pages.length > 1 && (
              <button
                type="button"
                disabled={Boolean(exportingZipProgress)}
                onClick={() => void handleExportAllPagesZip()}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                title="Exportar todas as páginas como imagens PNG dentro de um arquivo ZIP"
              >
                {exportingZipProgress ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderArchive className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>{exportingZipProgress || 'ZIP'}</span>
              </button>
            )}
          </div>

          {/* Search & Zoom */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSearchText();
                  }}
                  placeholder="Buscar no PDF..."
                  className="w-36 pl-7 pr-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSearchText()}
                disabled={searching}
                className="px-2 py-1 text-xs font-medium rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                {searching ? '...' : 'Ir'}
              </button>
              {searchMatches.length > 0 && (
                <div className="inline-flex items-center gap-0.5 text-xs text-blue-600 dark:text-blue-400 font-medium tabular-nums">
                  <button
                    type="button"
                    onClick={() => jumpSearchMatch(-1)}
                    className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="Página anterior com resultado"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span>
                    {activeMatchCursor + 1}/{searchMatches.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => jumpSearchMatch(1)}
                    className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                    title="Próxima página com resultado"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-0.5 border-l border-slate-200 dark:border-slate-700 pl-1.5">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))
                }
                className="p-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Diminuir zoom"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="w-11 text-center text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.min(2.5, +(z + 0.15).toFixed(2)))
                }
                className="p-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Aumentar zoom"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={fitToWidth}
                className="p-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Ajustar à largura"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Extract / Split Pages Bar */}
        {showExtractPanel && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
            <span className="font-medium text-blue-900 dark:text-blue-200">
              Extrair páginas para novo PDF:
            </span>
            <input
              type="text"
              value={extractRange}
              onChange={(e) => setExtractRange(e.target.value)}
              placeholder={`Ex: 1-2, ${pages.length}`}
              className="w-44 px-2.5 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono"
            />
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              ({parsePageRangeInput(extractRange, pages.length).length} de{' '}
              {pages.length} págs.)
            </span>
            <button
              type="button"
              disabled={extracting}
              onClick={() => void handleExtractPages()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50"
            >
              {extracting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Criar PDF extraído</span>
            </button>
            <button
              type="button"
              onClick={() => setShowExtractPanel(false)}
              className="ml-auto p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Watermark & Page Numbers Configuration Bar */}
        {showWatermarkPanel && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-amber-50/70 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-xs shrink-0">
            <label className="inline-flex items-center gap-1.5 font-medium text-amber-900 dark:text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={watermark.enabled}
                onChange={(e) => {
                  setWatermark((w) => ({ ...w, enabled: e.target.checked }));
                  onDirtyChange(true);
                }}
                className="w-3.5 h-3.5 rounded accent-amber-600"
              />
              <span>Marca d&apos;água:</span>
            </label>
            <input
              type="text"
              value={watermark.text}
              onChange={(e) => {
                setWatermark((w) => ({ ...w, text: e.target.value }));
                if (watermark.enabled) onDirtyChange(true);
              }}
              placeholder="Ex: CONFIDENCIAL"
              className="w-40 px-2 py-1 rounded border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span>Opac.:</span>
              <input
                type="range"
                min={0.08}
                max={0.6}
                step={0.02}
                value={watermark.opacity}
                onChange={(e) => {
                  setWatermark((w) => ({ ...w, opacity: Number(e.target.value) }));
                  if (watermark.enabled) onDirtyChange(true);
                }}
                className="w-20 accent-amber-600"
              />
              <span className="tabular-nums w-8">
                {Math.round(watermark.opacity * 100)}%
              </span>
            </label>
            <input
              type="color"
              value={watermark.color}
              onChange={(e) => {
                setWatermark((w) => ({ ...w, color: e.target.value }));
                if (watermark.enabled) onDirtyChange(true);
              }}
              className="w-6 h-6 rounded border border-amber-300 cursor-pointer"
              title="Cor da marca d'água"
            />

            <div className="w-px h-4 bg-amber-300/60 dark:bg-amber-800 mx-1" />

            <label className="inline-flex items-center gap-1.5 font-medium text-amber-900 dark:text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={addPageNumbers}
                onChange={(e) => {
                  setAddPageNumbers(e.target.checked);
                  onDirtyChange(true);
                }}
                className="w-3.5 h-3.5 rounded accent-amber-600"
              />
              <Hash className="w-3.5 h-3.5" />
              <span>Numerar rodapé (&quot;Página X de Y&quot;)</span>
            </label>

            <button
              type="button"
              onClick={() => setShowWatermarkPanel(false)}
              className="ml-auto p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Selected annotation inspector bar */}
        {selectedAnnotation && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-1.5 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 text-xs shrink-0">
            <span className="font-semibold text-blue-800 dark:text-blue-200">
              {selectedAnnotation.kind === 'text'
                ? 'Texto'
                : selectedAnnotation.kind === 'highlight'
                  ? 'Destaque'
                  : selectedAnnotation.kind === 'redact'
                    ? 'Tarja de Redação'
                    : 'Caixa Retangular'}
            </span>
            {selectedAnnotation.kind === 'text' && (
              <>
                <input
                  type="text"
                  value={selectedAnnotation.text}
                  onChange={(e) =>
                    updateSelectedAnnotation({ text: e.target.value })
                  }
                  className="w-56 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
                <label className="flex items-center gap-1 text-slate-600 dark:text-slate-300">
                  <span>Tam.:</span>
                  <input
                    type="number"
                    min={8}
                    max={48}
                    value={selectedAnnotation.fontSize}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 14;
                      setFontSize(val);
                      updateSelectedAnnotation({ fontSize: val });
                    }}
                    className="w-14 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 tabular-nums"
                  />
                </label>
              </>
            )}
            {selectedAnnotation.kind !== 'redact' && (
              <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span>Cor:</span>
                <input
                  type="color"
                  value={selectedAnnotation.color}
                  onChange={(e) => {
                    if (selectedAnnotation.kind === 'text') setTextColor(e.target.value);
                    else if (selectedAnnotation.kind === 'highlight')
                      setHighlightColor(e.target.value);
                    else if (selectedAnnotation.kind === 'rect')
                      setRectColor(e.target.value);
                    updateSelectedAnnotation({ color: e.target.value });
                  }}
                  className="w-6 h-6 rounded border border-slate-300 cursor-pointer"
                />
              </label>
            )}
            <span className="text-slate-500 dark:text-slate-400 hidden md:inline">
              Arraste para mover ou use o canto inferior direito para redimensionar.
            </span>
            <button
              type="button"
              onClick={() => deleteAnnotation(selectedAnnotation.id)}
              className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remover</span>
            </button>
          </div>
        )}

        {/* Main Workspace: Thumbnails Sidebar + Page Canvas + Optional Text Drawer */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Page Thumbnails Sidebar (drag-and-drop reorderable) */}
          <aside className="w-40 sm:w-48 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 overflow-y-auto p-2.5 space-y-2.5 shrink-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1 flex items-center justify-between">
              <span>Páginas ({pages.length})</span>
            </div>

            {pages.map((p, idx) => {
              const active = idx === activePageIdx;
              const matched = searchMatches.includes(idx);
              return (
                <div
                  key={`${p.id}-${proxyVersion}`}
                  draggable
                  onDragStart={() => setDraggedThumbIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (draggedThumbIdx !== null && draggedThumbIdx !== idx) {
                      movePage(draggedThumbIdx, idx);
                    }
                    setDraggedThumbIdx(null);
                  }}
                  onDragEnd={() => setDraggedThumbIdx(null)}
                  onClick={() => {
                    setActivePageIdx(idx);
                    setSelectedAnnId(null);
                  }}
                  className={`p-2 rounded-lg border cursor-pointer transition-colors ${
                    active
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                      : matched
                        ? 'border-amber-400 bg-amber-50/50 dark:bg-amber-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <PdfPageThumbnail
                    proxy={pdfProxiesRef.current[p.sourceIdx]}
                    sourcePageIndex={p.sourcePageIndex}
                    rotationDelta={p.rotationDelta}
                  />
                  <div className="mt-1.5 flex items-center justify-between gap-1">
                    <span className="text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                      #{idx + 1}
                      {p.annotations.length + p.strokes.length > 0 && (
                        <span className="ml-1 text-blue-600 dark:text-blue-400">
                          •
                        </span>
                      )}
                    </span>
                    <div
                      className="flex items-center gap-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => movePage(idx, idx - 1)}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                        title="Mover para cima"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={() => movePage(idx, idx + 1)}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                        title="Mover para baixo"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={pages.length <= 1}
                        onClick={() => deletePage(idx)}
                        className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30"
                        title="Excluir página"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </aside>

          {/* Center Page Viewport */}
          <div className="flex-1 flex flex-col min-w-0">
            <div
              ref={viewportScrollRef}
              className="flex-1 overflow-auto p-6 flex justify-center items-start"
            >
              <div
                ref={overlayRef}
                onClick={handleCanvasClick}
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={handleOverlayPointerUp}
                style={{
                  width: `${pageDims.width}px`,
                  height: `${pageDims.height}px`,
                }}
                className={`relative bg-white shadow-md border border-slate-200 dark:border-slate-700 shrink-0 select-none ${
                  tool === 'draw'
                    ? 'cursor-crosshair touch-none'
                    : tool !== 'select'
                      ? 'cursor-cell'
                      : 'cursor-default'
                }`}
              >
                <canvas ref={canvasRef} className="block" />

                {/* Live Search Match Highlights Overlay */}
                {searchHighlightBoxes.map((box, idx) => (
                  <div
                    key={`sbox-${idx}`}
                    style={{
                      left: `${box.xPct * 100}%`,
                      top: `${box.yPct * 100}%`,
                      width: `${box.wPct * 100}%`,
                      height: `${box.hPct * 100}%`,
                    }}
                    className="absolute pointer-events-none rounded-xs bg-amber-400/45 ring-1 ring-amber-500/80"
                  />
                ))}

                {/* Watermark live preview */}
                {watermark.enabled && watermark.text.trim() && (
                  <div className="absolute inset-0 pointer-events-none flex items-center justify-center overflow-hidden">
                    <span
                      style={{
                        color: watermark.color,
                        opacity: watermark.opacity,
                        fontSize: `${Math.max(
                          24,
                          Math.min(72, Math.floor(Math.min(pageDims.width, pageDims.height) * 0.085))
                        )}px`,
                        transform: 'rotate(-45deg)',
                      }}
                      className="font-bold tracking-wider whitespace-nowrap select-none"
                    >
                      {watermark.text}
                    </span>
                  </div>
                )}

                {/* Page Number Footer Preview */}
                {addPageNumbers && (
                  <div className="absolute bottom-2 inset-x-0 text-center pointer-events-none text-[11px] font-sans text-slate-600 tabular-nums">
                    Página {activePageIdx + 1} de {pages.length}
                  </div>
                )}

                {/* SVG Layer for Freehand Signature/Draw Strokes */}
                <svg
                  className="absolute inset-0 w-full h-full pointer-events-none"
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                >
                  {activePage?.strokes.map((stroke) => (
                    <polyline
                      key={stroke.id}
                      fill="none"
                      stroke={stroke.color}
                      strokeWidth={stroke.width * 1.4}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={stroke.points
                        .map((pt) => `${pt.xPct * 1000},${pt.yPct * 1000}`)
                        .join(' ')}
                    />
                  ))}
                  {draftStroke && draftStroke.length >= 2 && (
                    <polyline
                      fill="none"
                      stroke={drawColor}
                      strokeWidth={strokeWidth * 1.4}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={draftStroke
                        .map((pt) => `${pt.xPct * 1000},${pt.yPct * 1000}`)
                        .join(' ')}
                    />
                  )}
                </svg>

                {/* Interactive Annotations Layer */}
                {activePage?.annotations.map((ann) => {
                  const isSelected = ann.id === selectedAnnId;
                  return (
                    <div
                      key={ann.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedAnnId(ann.id);
                      }}
                      onPointerDown={(e) => {
                        if (tool !== 'select') return;
                        e.stopPropagation();
                        setSelectedAnnId(ann.id);
                        dragAnnRef.current = {
                          mode: 'move',
                          annId: ann.id,
                          startX: e.clientX,
                          startY: e.clientY,
                          origXPct: ann.xPct,
                          origYPct: ann.yPct,
                          origWPct: ann.wPct,
                          origHPct: ann.hPct,
                        };
                      }}
                      style={{
                        left: `${ann.xPct * 100}%`,
                        top: `${ann.yPct * 100}%`,
                        width:
                          ann.kind !== 'text' ? `${ann.wPct * 100}%` : undefined,
                        height:
                          ann.kind !== 'text' ? `${ann.hPct * 100}%` : undefined,
                        backgroundColor:
                          ann.kind === 'highlight'
                            ? `${ann.color}59`
                            : ann.kind === 'redact'
                              ? '#0f172a'
                              : undefined,
                        border:
                          ann.kind === 'rect'
                            ? `2px solid ${ann.color}`
                            : undefined,
                      }}
                      className={`absolute cursor-move ${
                        isSelected
                          ? 'ring-2 ring-blue-500 ring-offset-1'
                          : 'hover:ring-1 hover:ring-blue-400/60'
                      }`}
                    >
                      {ann.kind === 'text' && (
                        <div
                          style={{
                            color: ann.color,
                            fontSize: `${Math.max(10, ann.fontSize * zoom)}px`,
                          }}
                          className="font-sans whitespace-nowrap px-1 leading-tight"
                        >
                          {ann.text || 'Texto'}
                        </div>
                      )}

                      {ann.kind !== 'text' && isSelected && (
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            dragAnnRef.current = {
                              mode: 'resize',
                              annId: ann.id,
                              startX: e.clientX,
                              startY: e.clientY,
                              origXPct: ann.xPct,
                              origYPct: ann.yPct,
                              origWPct: ann.wPct,
                              origHPct: ann.hPct,
                            };
                          }}
                          className="absolute -right-1.5 -bottom-1.5 w-3 h-3 rounded-full bg-blue-600 border-2 border-white cursor-nwse-resize"
                          title="Redimensionar"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottom Page Navigation & Physical Dimensions Bar */}
            <div className="flex items-center justify-between gap-3 px-4 py-1.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-xs shrink-0">
              <span className="text-slate-500 dark:text-slate-400 tabular-nums hidden sm:inline">
                {describePaperSize(basePagePoints.width, basePagePoints.height)}
              </span>

              <div className="flex items-center gap-2 mx-auto sm:mx-0">
                <button
                  type="button"
                  disabled={activePageIdx === 0}
                  onClick={() => setActivePageIdx((p) => Math.max(0, p - 1))}
                  className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Página anterior"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 tabular-nums">
                  <span>Pág.</span>
                  <input
                    type="text"
                    value={pageInput}
                    onChange={(e) => setPageInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const n = parseInt(pageInput, 10);
                        if (Number.isFinite(n) && n >= 1 && n <= pages.length) {
                          setActivePageIdx(n - 1);
                        } else {
                          setPageInput(String(activePageIdx + 1));
                        }
                      }
                    }}
                    onBlur={() => {
                      const n = parseInt(pageInput, 10);
                      if (Number.isFinite(n) && n >= 1 && n <= pages.length) {
                        setActivePageIdx(n - 1);
                      } else {
                        setPageInput(String(activePageIdx + 1));
                      }
                    }}
                    className="w-11 text-center py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs"
                  />
                  <span>de {pages.length}</span>
                </div>
                <button
                  type="button"
                  disabled={activePageIdx >= pages.length - 1}
                  onClick={() =>
                    setActivePageIdx((p) => Math.min(pages.length - 1, p + 1))
                  }
                  className="p-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Próxima página"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <span className="text-slate-400 hidden md:inline">
                Arraste miniaturas para reordenar · ← → navegar
              </span>
            </div>
          </div>

          {/* Right Selectable Text Extraction Drawer */}
          {showTextDrawer && (
            <aside className="w-80 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col shrink-0">
              <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  Texto da Página {activePageIdx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => setShowTextDrawer(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-1.5 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(pageExtractedText)
                      .then(() => {
                        setCopiedText(true);
                        window.setTimeout(() => setCopiedText(false), 1800);
                      })
                      .catch(() => {});
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                >
                  {copiedText ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedText ? 'Copiado!' : 'Copiar página'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFullText}
                  onClick={() => void handleExportAllText()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                >
                  {exportingFullText ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>PDF → .TXT</span>
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3">
                {loadingText ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-8 justify-center">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Extraindo texto...</span>
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-700 dark:text-slate-200 select-text">
                    {pageExtractedText}
                  </pre>
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
    );
  }
);
