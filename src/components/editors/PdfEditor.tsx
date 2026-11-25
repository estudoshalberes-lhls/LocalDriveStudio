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
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Eraser,
  FilePlus2,
  Highlighter,
  ImageDown,
  Loader2,
  MousePointer2,
  PenTool,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  Stamp,
  Trash2,
  Type,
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

type ToolMode = 'select' | 'text' | 'highlight' | 'draw';

interface PdfAnnotation {
  id: string;
  kind: 'text' | 'highlight';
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
          116 / baseViewport.width,
          148 / baseViewport.height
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
    const [zoom, setZoom] = useState(1.1);
    const [tool, setTool] = useState<ToolMode>('select');
    const [textColor, setTextColor] = useState('#1d4ed8');
    const [highlightColor, setHighlightColor] = useState('#facc15');
    const [drawColor, setDrawColor] = useState('#0f172a');
    const [fontSize, setFontSize] = useState(14);
    const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [searchMatches, setSearchMatches] = useState<number[]>([]);
    const [searching, setSearching] = useState(false);
    const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
      width: 612,
      height: 792,
    });
    const [draftStroke, setDraftStroke] = useState<
      { xPct: number; yPct: number }[] | null
    >(null);
    const [proxyVersion, setProxyVersion] = useState(0);

    // Watermark state
    const [showWatermarkPanel, setShowWatermarkPanel] = useState(false);
    const [watermark, setWatermark] = useState<WatermarkConfig>({
      enabled: false,
      text: 'CONFIDENCIAL',
      color: '#dc2626',
      opacity: 0.22,
    });

    // Extract / split pages state
    const [showExtractPanel, setShowExtractPanel] = useState(false);
    const [extractRange, setExtractRange] = useState('1');
    const [extracting, setExtracting] = useState(false);
    const [exportingPng, setExportingPng] = useState(false);

    const sourcesRef = useRef<Uint8Array[]>([]);
    const pdfProxiesRef = useRef<pdfjsLib.PDFDocumentProxy[]>([]);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);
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
    }, [activePage, zoom]);

    const mutateActivePage = useCallback(
      (updater: (page: LogicalPdfPage) => LogicalPdfPage) => {
        setPages((prev) =>
          prev.map((p, idx) => (idx === activePageIdx ? updater(p) : p))
        );
        onDirtyChange(true);
      },
      [activePageIdx, onDirtyChange]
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

        mutateActivePage((p) => ({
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
                0.05,
                Math.min(1 - ann.xPct, drag.origWPct + dxPct)
              ),
              hPct: Math.max(
                0.02,
                Math.min(1 - ann.yPct, drag.origHPct + dyPct)
              ),
            };
          }),
        }));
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

        for (const logical of targetPages) {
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
            if (ann.kind === 'highlight') {
              const rectW = ann.wPct * width;
              const rectH = ann.hPct * height;
              const x = ann.xPct * width;
              const y = height - ann.yPct * height - rectH;
              copiedPage.drawRectangle({
                x,
                y,
                width: rectW,
                height: rectH,
                color,
                opacity: 0.35,
              });
            } else if (ann.kind === 'text' && ann.text.trim()) {
              const x = ann.xPct * width;
              const y = height - ann.yPct * height - ann.fontSize;
              copiedPage.drawText(toWinAnsiSafe(ann.text), {
                x,
                y: Math.max(8, y),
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
        }

        return await outPdf.save();
      },
      [watermark]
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
      const proxy = pdfProxiesRef.current[activePage.sourceIdx];
      if (!proxy) return;

      setExportingPng(true);
      try {
        const pdfPage = await proxy.getPage(activePage.sourcePageIndex + 1);
        const effectiveRotation =
          (pdfPage.rotate + activePage.rotationDelta) % 360;
        const scale = 2; // Crisp high-DPI export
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

        // Draw highlights & text annotations
        for (const ann of activePage.annotations) {
          if (ann.kind === 'highlight') {
            ctx.save();
            ctx.globalAlpha = 0.35;
            ctx.fillStyle = ann.color;
            ctx.fillRect(
              ann.xPct * w,
              ann.yPct * h,
              ann.wPct * w,
              ann.hPct * h
            );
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

        // Draw strokes
        for (const stroke of activePage.strokes) {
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

        // Draw watermark if enabled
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

        const pngBlob = await new Promise<Blob>((resolve, reject) => {
          exportCanvas.toBlob(
            (b) =>
              b ? resolve(b) : reject(new Error('Falha ao codificar PNG.')),
            'image/png'
          );
        });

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

    const handleSearchText = async () => {
      const q = searchTerm.trim().toLowerCase();
      if (!q) {
        setSearchMatches([]);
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
          const fullText = content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .toLowerCase();
          if (fullText.includes(q)) {
            matchedPageIndices.push(i);
          }
        }
        setSearchMatches(matchedPageIndices);
        if (matchedPageIndices.length > 0) {
          setActivePageIdx(matchedPageIndices[0]);
        }
      } finally {
        setSearching(false);
      }
    };

    const rotateActivePage = (delta: number) => {
      mutateActivePage((p) => ({
        ...p,
        rotationDelta: (p.rotationDelta + delta + 360) % 360,
      }));
    };

    const movePage = (fromIdx: number, direction: -1 | 1) => {
      const targetIdx = fromIdx + direction;
      if (targetIdx < 0 || targetIdx >= pages.length) return;
      setPages((prev) => {
        const next = [...prev];
        const [item] = next.splice(fromIdx, 1);
        next.splice(targetIdx, 0, item);
        return next;
      });
      setActivePageIdx(targetIdx);
      onDirtyChange(true);
    };

    const deletePage = (idxToDelete: number) => {
      if (pages.length <= 1) return;
      setPages((prev) => prev.filter((_, i) => i !== idxToDelete));
      setActivePageIdx((curr) =>
        curr >= idxToDelete ? Math.max(0, curr - 1) : curr
      );
      setSelectedAnnId(null);
      onDirtyChange(true);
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
        setPages((prev) => [...prev, ...appendedPages]);
        onDirtyChange(true);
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

      const newAnn: PdfAnnotation =
        tool === 'text'
          ? {
              id: `ann-${Date.now()}`,
              kind: 'text',
              xPct,
              yPct,
              wPct: 0.28,
              hPct: 0.05,
              text: 'Nova anotação',
              color: textColor,
              fontSize,
            }
          : {
              id: `ann-${Date.now()}`,
              kind: 'highlight',
              xPct,
              yPct,
              wPct: 0.26,
              hPct: 0.04,
              text: '',
              color: highlightColor,
              fontSize,
            };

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
      const xPct = Math.max(
        0,
        Math.min(1, (e.clientX - rect.left) / rect.width)
      );
      const yPct = Math.max(
        0,
        Math.min(1, (e.clientY - rect.top) / rect.height)
      );
      setDraftStroke([{ xPct, yPct }]);
    };

    const handleOverlayPointerMove = (
      e: React.PointerEvent<HTMLDivElement>
    ) => {
      if (tool !== 'draw' || !draftStroke || !overlayRef.current) return;
      const rect = overlayRef.current.getBoundingClientRect();
      const xPct = Math.max(
        0,
        Math.min(1, (e.clientX - rect.left) / rect.width)
      );
      const yPct = Math.max(
        0,
        Math.min(1, (e.clientY - rect.top) / rect.height)
      );
      setDraftStroke((prev) => (prev ? [...prev, { xPct, yPct }] : null));
    };

    const handleOverlayPointerUp = () => {
      if (tool !== 'draw' || !draftStroke) return;
      if (draftStroke.length >= 2) {
        const newStroke: PdfStroke = {
          id: `stroke-${Date.now()}`,
          points: draftStroke,
          color: drawColor,
          width: 2.2,
        };
        mutateActivePage((p) => ({
          ...p,
          strokes: [...p.strokes, newStroke],
        }));
      }
      setDraftStroke(null);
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
      mutateActivePage((p) => ({
        ...p,
        annotations: p.annotations.map((a) =>
          a.id === selectedAnnId ? { ...a, ...patch } : a
        ),
      }));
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
        <div className="flex items-center justify-center h-full bg-slate-100 dark:bg-slate-950">
          <div className="text-sm text-slate-500 dark:text-slate-400">
            Renderizando documento PDF...
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        {/* PDF Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
          {/* Editing tools */}
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setTool('select')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tool === 'select'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Selecionar, mover ou redimensionar anotações"
            >
              <MousePointer2 className="w-3.5 h-3.5" />
              <span>Selecionar</span>
            </button>

            <button
              type="button"
              onClick={() => setTool('text')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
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
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tool === 'highlight'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Clique na página para inserir destaque"
            >
              <Highlighter className="w-3.5 h-3.5" />
              <span>Destaque</span>
            </button>

            <button
              type="button"
              onClick={() => setTool('draw')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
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
              <div className="inline-flex items-center gap-1.5 ml-1">
                <input
                  type="color"
                  value={drawColor}
                  onChange={(e) => setDrawColor(e.target.value)}
                  className="w-6 h-6 rounded border border-slate-300 dark:border-slate-700 cursor-pointer"
                  title="Cor da caneta"
                />
                {activePage && activePage.strokes.length > 0 && (
                  <button
                    type="button"
                    onClick={clearPageStrokes}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-red-600"
                    title="Limpar desenhos desta página"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>Limpar traços</span>
                  </button>
                )}
              </div>
            )}

            <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

            <button
              type="button"
              onClick={() => rotateActivePage(-90)}
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Rotacionar página 90° anti-horário"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => rotateActivePage(90)}
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Rotacionar página 90° horário"
            >
              <RotateCw className="w-4 h-4" />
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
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
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                showExtractPanel
                  ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Extrair páginas selecionadas para um novo arquivo PDF"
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
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                watermark.enabled || showWatermarkPanel
                  ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Configurar marca d'água diagonal em todas as páginas"
            >
              <Stamp className="w-3.5 h-3.5" />
              <span>Marca d&apos;água</span>
            </button>

            <button
              type="button"
              disabled={exportingPng}
              onClick={() => void handleExportActivePagePng()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              title="Exportar página atual como imagem PNG"
            >
              {exportingPng ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImageDown className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              )}
              <span>PNG</span>
            </button>
          </div>

          {/* Zoom & Search */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSearchText();
                  }}
                  placeholder="Buscar texto no PDF..."
                  className="w-40 pl-8 pr-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSearchText()}
                disabled={searching}
                className="px-2.5 py-1 text-xs font-medium rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                {searching ? '...' : 'Buscar'}
              </button>
              {searchMatches.length > 0 && (
                <span className="text-xs text-blue-600 dark:text-blue-400 font-medium tabular-nums">
                  {searchMatches.length} pág.
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 border-l border-slate-200 dark:border-slate-700 pl-2">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))
                }
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Diminuir zoom"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="w-12 text-center text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.min(2.5, +(z + 0.15).toFixed(2)))
                }
                className="p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Aumentar zoom"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Extract / Split Pages Bar */}
        {showExtractPanel && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs">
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
              aria-label="Fechar extração"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Diagonal Watermark Configuration Bar */}
        {showWatermarkPanel && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-amber-50/70 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-xs">
            <label className="inline-flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={watermark.enabled}
                onChange={(e) => {
                  setWatermark((w) => ({ ...w, enabled: e.target.checked }));
                  onDirtyChange(true);
                }}
                className="w-4 h-4 rounded accent-amber-600"
              />
              <span>Aplicar marca d&apos;água ao salvar</span>
            </label>
            <input
              type="text"
              value={watermark.text}
              onChange={(e) => {
                setWatermark((w) => ({ ...w, text: e.target.value }));
                if (watermark.enabled) onDirtyChange(true);
              }}
              placeholder="Ex: CONFIDENCIAL"
              className="w-44 px-2.5 py-1 rounded border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
            />
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span>Opacidade:</span>
              <input
                type="range"
                min={0.08}
                max={0.5}
                step={0.02}
                value={watermark.opacity}
                onChange={(e) => {
                  setWatermark((w) => ({
                    ...w,
                    opacity: Number(e.target.value),
                  }));
                  if (watermark.enabled) onDirtyChange(true);
                }}
                className="w-20 accent-amber-600"
              />
              <span className="font-mono tabular-nums w-8">
                {Math.round(watermark.opacity * 100)}%
              </span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span>Cor:</span>
              <input
                type="color"
                value={watermark.color}
                onChange={(e) => {
                  setWatermark((w) => ({ ...w, color: e.target.value }));
                  if (watermark.enabled) onDirtyChange(true);
                }}
                className="w-6 h-6 rounded border-0 cursor-pointer"
              />
            </label>
            <button
              type="button"
              onClick={() => setShowWatermarkPanel(false)}
              className="ml-auto p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              aria-label="Fechar marca d'água"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Selected Annotation Properties Bar */}
        {selectedAnnotation && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 text-xs">
            <span className="font-medium text-blue-800 dark:text-blue-300">
              {selectedAnnotation.kind === 'text'
                ? 'Anotação de texto (arraste para mover):'
                : 'Destaque (arraste para mover ou redimensione pelo canto):'}
            </span>
            {selectedAnnotation.kind === 'text' && (
              <>
                <input
                  type="text"
                  value={selectedAnnotation.text}
                  onChange={(e) =>
                    updateSelectedAnnotation({ text: e.target.value })
                  }
                  className="px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 w-56"
                />
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                  <span>Tam:</span>
                  <input
                    type="number"
                    min={8}
                    max={48}
                    value={selectedAnnotation.fontSize}
                    onChange={(e) => {
                      const v = Number(e.target.value) || 14;
                      setFontSize(v);
                      updateSelectedAnnotation({ fontSize: v });
                    }}
                    className="w-14 px-1.5 py-0.5 rounded border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 tabular-nums"
                  />
                </label>
              </>
            )}
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span>Cor:</span>
              <input
                type="color"
                value={selectedAnnotation.color}
                onChange={(e) => {
                  if (selectedAnnotation.kind === 'text') {
                    setTextColor(e.target.value);
                  } else {
                    setHighlightColor(e.target.value);
                  }
                  updateSelectedAnnotation({ color: e.target.value });
                }}
                className="w-6 h-6 rounded border-0 cursor-pointer"
              />
            </label>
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

        {/* Workspace: Thumbnail page strip + Active Canvas */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <aside className="w-44 sm:w-52 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-y-auto p-3 space-y-2.5 shrink-0">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1 tabular-nums">
              Páginas ({pages.length})
            </div>
            {pages.map((p, idx) => {
              const active = idx === activePageIdx;
              const isMatch = searchMatches.includes(idx);
              return (
                <div
                  key={`${p.id}-${proxyVersion}`}
                  onClick={() => {
                    setActivePageIdx(idx);
                    setSelectedAnnId(null);
                  }}
                  className={`p-2 rounded-lg border cursor-pointer transition-colors ${
                    active
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/50'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="mb-2">
                    <PdfPageThumbnail
                      proxy={pdfProxiesRef.current[p.sourceIdx]}
                      sourcePageIndex={p.sourcePageIndex}
                      rotationDelta={p.rotationDelta}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                      Pág. {idx + 1}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          movePage(idx, -1);
                        }}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                        title="Mover para cima"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          movePage(idx, 1);
                        }}
                        className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                        title="Mover para baixo"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={pages.length <= 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          deletePage(idx);
                        }}
                        className="p-0.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30"
                        title="Excluir página"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {p.rotationDelta !== 0 && <span>{p.rotationDelta}°</span>}
                    {p.annotations.length + p.strokes.length > 0 && (
                      <span>
                        {p.annotations.length + p.strokes.length} edições
                      </span>
                    )}
                    {isMatch && (
                      <span className="text-blue-600 dark:text-blue-400 font-medium">
                        Busca
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </aside>

          {/* Main PDF Viewport */}
          <div className="flex-1 overflow-auto flex flex-col items-center p-6 sm:p-8">
            <div className="mb-3 flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                disabled={activePageIdx <= 0}
                onClick={() => setActivePageIdx((i) => Math.max(0, i - 1))}
                className="p-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                aria-label="Página anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono tabular-nums">
                Página {activePageIdx + 1} de {pages.length}
              </span>
              <button
                type="button"
                disabled={activePageIdx >= pages.length - 1}
                onClick={() =>
                  setActivePageIdx((i) => Math.min(pages.length - 1, i + 1))
                }
                className="p-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
                aria-label="Próxima página"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              {tool !== 'select' && (
                <span className="text-blue-600 dark:text-blue-400 font-medium">
                  {tool === 'draw'
                    ? 'Arraste sobre a página para assinar ou desenhar'
                    : `Clique sobre a página para inserir ${tool === 'text' ? 'texto' : 'destaque'}`}
                </span>
              )}
            </div>

            <div
              ref={overlayRef}
              onClick={handleCanvasClick}
              onPointerDown={handleOverlayPointerDown}
              onPointerMove={handleOverlayPointerMove}
              onPointerUp={handleOverlayPointerUp}
              style={{ width: pageDims.width, height: pageDims.height }}
              className={`relative bg-white shadow-md border border-slate-200 dark:border-slate-700 select-none touch-none overflow-hidden ${
                tool !== 'select' ? 'cursor-crosshair' : 'cursor-default'
              }`}
            >
              <canvas ref={canvasRef} className="block" />

              {/* Live Diagonal Watermark Preview */}
              {watermark.enabled && watermark.text.trim() && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
                  <span
                    style={{
                      color: watermark.color,
                      opacity: watermark.opacity,
                      fontSize: `${Math.max(24, Math.floor(Math.min(pageDims.width, pageDims.height) * 0.085))}px`,
                      transform: 'rotate(-45deg)',
                    }}
                    className="font-bold tracking-wider uppercase whitespace-nowrap select-none"
                  >
                    {watermark.text}
                  </span>
                </div>
              )}

              {/* SVG Layer for Freehand Signature / Drawings */}
              <svg
                viewBox="0 0 1000 1000"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 w-full h-full"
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
                {draftStroke && draftStroke.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={drawColor}
                    strokeWidth={3.1}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={draftStroke
                      .map((pt) => `${pt.xPct * 1000},${pt.yPct * 1000}`)
                      .join(' ')}
                  />
                )}
              </svg>

              {/* Draggable & Resizable Annotation Overlay */}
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
                      if (tool === 'draw') return;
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
                        ann.kind === 'highlight' ? `${ann.wPct * 100}%` : 'auto',
                      height:
                        ann.kind === 'highlight' ? `${ann.hPct * 100}%` : 'auto',
                      backgroundColor:
                        ann.kind === 'highlight'
                          ? `${ann.color}59`
                          : 'transparent',
                      color: ann.kind === 'text' ? ann.color : undefined,
                      fontSize:
                        ann.kind === 'text'
                          ? `${ann.fontSize * zoom}px`
                          : undefined,
                    }}
                    className={`absolute leading-tight cursor-move ${
                      isSelected
                        ? 'ring-2 ring-blue-500 rounded-xs'
                        : 'hover:ring-1 hover:ring-blue-400'
                    }`}
                  >
                    {ann.kind === 'text' && (
                      <span className="px-1 font-sans whitespace-pre">
                        {ann.text}
                      </span>
                    )}
                    {isSelected && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteAnnotation(ann.id);
                        }}
                        className="absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center shadow"
                        aria-label="Excluir anotação"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                    {isSelected && ann.kind === 'highlight' && (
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
                        className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-xs bg-blue-600 border border-white cursor-nwse-resize shadow"
                        title="Arraste para redimensionar"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }
);
