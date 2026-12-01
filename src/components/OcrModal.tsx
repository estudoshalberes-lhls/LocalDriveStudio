import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  Image as ImageIcon,
  Loader2,
  ScanText,
  X,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
  readEntryFile,
} from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { formatBytes, isImageExtension } from '../utils/fileHelpers';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface OcrModalProps {
  initialEntry: LocalEntry | null;
  candidateEntries: LocalEntry[];
  onClose: () => void;
  onSaveCompanionFile: (
    fileName: string,
    data: Blob | Uint8Array,
    mimeType: string,
    parentPath?: string
  ) => Promise<void>;
  onNotify: (toast: {
    type: 'success' | 'error' | 'warning' | 'info';
    title: string;
    description?: string;
  }) => void;
}

type OcrLang = 'por' | 'eng' | 'por+eng' | 'spa';

export function OcrModal({
  initialEntry,
  candidateEntries,
  onClose,
  onSaveCompanionFile,
  onNotify,
}: OcrModalProps) {
  const ocrEligibleEntries = useMemo(
    () =>
      candidateEntries.filter((e) => {
        if (e.kind !== 'file') return false;
        const ext = e.extension.toLowerCase();
        return ext === 'pdf' || (isImageExtension(ext) && ext !== 'svg');
      }),
    [candidateEntries]
  );

  const [selectedPath, setSelectedPath] = useState<string>(
    initialEntry?.path ?? ocrEligibleEntries[0]?.path ?? ''
  );
  const selectedEntry = useMemo(
    () =>
      (initialEntry && initialEntry.path === selectedPath ? initialEntry : null) ??
      ocrEligibleEntries.find((e) => e.path === selectedPath) ??
      initialEntry,
    [initialEntry, ocrEligibleEntries, selectedPath]
  );

  const [lang, setLang] = useState<OcrLang>('por+eng');
  const [pdfPageRange, setPdfPageRange] = useState('1-3');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [extractedText, setExtractedText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [savingExt, setSavingExt] = useState<'txt' | 'md' | null>(null);
  const cancelledRef = useRef(false);

  const isPdf = selectedEntry?.extension.toLowerCase() === 'pdf';

  useEffect(() => {
    let activeUrl: string | null = null;
    let dead = false;
    setPreviewUrl(null);
    if (!selectedEntry || isPdf) return;
    void readEntryFile(selectedEntry)
      .then((file) => {
        if (dead) return;
        activeUrl = URL.createObjectURL(file);
        setPreviewUrl(activeUrl);
      })
      .catch(() => {});
    return () => {
      dead = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [isPdf, selectedEntry]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, running]);

  const parseRange = (raw: string, numPages: number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    const parts = raw.split(/[,;\s]+/).filter(Boolean);
    for (const token of parts) {
      const m = token.match(/^(\d+)-(\d+)$/);
      if (m) {
        const a = Math.max(1, Math.min(numPages, Number(m[1])));
        const b = Math.max(1, Math.min(numPages, Number(m[2])));
        const step = a <= b ? 1 : -1;
        for (let p = a; step > 0 ? p <= b : p >= b; p += step) {
          if (!seen.has(p)) {
            seen.add(p);
            out.push(p);
          }
        }
      } else if (/^\d+$/.test(token)) {
        const p = Math.max(1, Math.min(numPages, Number(token)));
        if (!seen.has(p)) {
          seen.add(p);
          out.push(p);
        }
      }
    }
    return out.length > 0 ? out.slice(0, 25) : [1];
  };

  const handleRunOcr = async () => {
    if (!selectedEntry || running) return;
    cancelledRef.current = false;
    setRunning(true);
    setErrorMsg(null);
    setProgress(5);
    setStatusText('Carregando motor OCR local...');

    let worker: Awaited<
      ReturnType<(typeof import('tesseract.js'))['createWorker']>
    > | null = null;

    try {
      const { createWorker } = await import('tesseract.js');
      const langs = lang.split('+');
      worker = await createWorker(langs, undefined, {
        logger: (m) => {
          if (cancelledRef.current) return;
          if (m.status) setStatusText(m.status);
          if (typeof m.progress === 'number' && !isPdf) {
            setProgress(Math.max(5, Math.min(98, Math.round(m.progress * 100))));
          }
        },
      });
      if (cancelledRef.current) return;

      if (!isPdf) {
        setStatusText('Extraindo texto da imagem...');
        const file = await readEntryFile(selectedEntry);
        const { data } = await worker.recognize(file);
        if (cancelledRef.current) return;
        setExtractedText((data.text ?? '').trim());
        setProgress(100);
        setStatusText('Reconhecimento concluído.');
      } else {
        setStatusText('Renderizando páginas do PDF...');
        const ab = await readEntryAsArrayBuffer(selectedEntry);
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(ab) }).promise;
        try {
          const targetPages = parseRange(pdfPageRange, pdf.numPages);
          const chunks: string[] = [];
          for (let i = 0; i < targetPages.length; i++) {
            if (cancelledRef.current) break;
            const pageNum = targetPages[i];
            setStatusText(`OCR na página ${pageNum} (${i + 1}/${targetPages.length})...`);
            const page = await pdf.getPage(pageNum);
            const viewport = page.getViewport({ scale: 2 });
            const canvas = document.createElement('canvas');
            canvas.width = Math.floor(viewport.width);
            canvas.height = Math.floor(viewport.height);
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas 2D indisponível.');
            await page.render({ canvasContext: ctx, viewport, canvas }).promise;
            const { data } = await worker.recognize(canvas);
            const txt = (data.text ?? '').trim();
            chunks.push(
              targetPages.length > 1 ? `--- Página ${pageNum} ---\n${txt}` : txt
            );
            setProgress(Math.round(((i + 1) / targetPages.length) * 100));
          }
          if (!cancelledRef.current) {
            setExtractedText(chunks.join('\n\n'));
            setStatusText('Reconhecimento concluído.');
          }
        } finally {
          await pdf.cleanup();
        }
      }
    } catch (err) {
      if (!cancelledRef.current) {
        setErrorMsg(
          err instanceof Error
            ? `Erro no OCR: ${err.message}`
            : 'Não foi possível extrair texto deste arquivo.'
        );
      }
    } finally {
      if (worker) {
        await worker.terminate().catch(() => {});
      }
      setRunning(false);
    }
  };

  const handleSaveOutput = async (ext: 'txt' | 'md') => {
    if (!selectedEntry || !extractedText.trim() || savingExt) return;
    setSavingExt(ext);
    try {
      const baseName = selectedEntry.name.replace(/\.[^.]+$/, '');
      const outName = `${baseName}_ocr.${ext}`;
      const mime =
        ext === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
      const content =
        ext === 'md'
          ? `# OCR — ${selectedEntry.name}\n\n${extractedText.trim()}\n`
          : extractedText.trim();
      const blob = new Blob([content], { type: mime });
      await onSaveCompanionFile(outName, blob, mime, selectedEntry.parentPath);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Falha ao salvar texto OCR',
        description: err instanceof Error ? err.message : 'Erro de gravação.',
      });
      const baseName = selectedEntry.name.replace(/\.[^.]+$/, '');
      downloadBlobAsFile(
        extractedText.trim(),
        `${baseName}_ocr.${ext}`,
        'text/plain;charset=utf-8'
      );
    } finally {
      setSavingExt(null);
    }
  };

  const wordCount = extractedText.trim()
    ? extractedText.trim().split(/\s+/).length
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="OCR local — Extração de texto"
    >
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <header className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ScanText className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                OCR Local (Extração de Texto de Imagens e PDFs)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Processamento offline no navegador com Tesseract · Salva .TXT ou .MD direto na pasta
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
            aria-label="Fechar OCR"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-3 px-5 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex-1 min-w-[210px]">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Arquivo de origem
            </label>
            <select
              value={selectedEntry?.path ?? ''}
              disabled={running}
              onChange={(e) => {
                setSelectedPath(e.target.value);
                setExtractedText('');
                setErrorMsg(null);
                setProgress(0);
              }}
              className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
            >
              {ocrEligibleEntries.length === 0 && selectedEntry && (
                <option value={selectedEntry.path}>{selectedEntry.name}</option>
              )}
              {ocrEligibleEntries.map((item) => (
                <option key={item.path} value={item.path}>
                  {item.name} ({formatBytes(item.size)})
                </option>
              ))}
            </select>
          </div>

          <div className="w-44">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Idioma do OCR
            </label>
            <select
              value={lang}
              disabled={running}
              onChange={(e) => setLang(e.target.value as OcrLang)}
              className="w-full h-9 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
            >
              <option value="por+eng">Português + Inglês</option>
              <option value="por">Somente Português</option>
              <option value="eng">Somente Inglês</option>
              <option value="spa">Espanhol</option>
            </select>
          </div>

          {isPdf && (
            <div className="w-32">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Páginas (PDF)
              </label>
              <input
                type="text"
                value={pdfPageRange}
                disabled={running}
                onChange={(e) => setPdfPageRange(e.target.value)}
                placeholder="Ex: 1-3, 5"
                className="w-full h-9 px-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
              />
            </div>
          )}

          <div className="pt-4 flex items-center gap-2">
            <button
              type="button"
              disabled={!selectedEntry || running}
              onClick={() => void handleRunOcr()}
              className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ScanText className="w-3.5 h-3.5" />
              )}
              <span>{running ? 'Reconhecendo...' : 'Extrair Texto'}</span>
            </button>
            {running && (
              <button
                type="button"
                onClick={() => {
                  cancelledRef.current = true;
                  setStatusText('Cancelando...');
                }}
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancelar
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        {(running || progress > 0) && (
          <div className="px-5 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mb-1">
              <span className="truncate">{statusText || 'Processando...'}</span>
              <span className="font-mono font-medium">{progress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
          {/* Source Preview */}
          <div className="md:col-span-5 bg-slate-50 dark:bg-slate-950/40 p-4 flex flex-col items-center justify-center overflow-auto min-h-[200px]">
            {!selectedEntry ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
                Nenhuma imagem ou PDF disponível nesta pasta.
              </p>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt={selectedEntry.name}
                className="max-w-full max-h-[380px] object-contain rounded-lg border border-slate-200 dark:border-slate-800 shadow-xs"
              />
            ) : (
              <div className="text-center space-y-2">
                {isPdf ? (
                  <FileText className="w-12 h-12 text-red-500 mx-auto" />
                ) : (
                  <ImageIcon className="w-12 h-12 text-amber-500 mx-auto" />
                )}
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  {selectedEntry.name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatBytes(selectedEntry.size)}
                  {isPdf ? ` · Páginas: ${pdfPageRange}` : ''}
                </div>
              </div>
            )}
          </div>

          {/* Extracted Editable Text */}
          <div className="md:col-span-7 flex flex-col min-h-[260px]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                Texto extraído ({wordCount} palavras · {extractedText.length} caracteres)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!extractedText.trim()}
                  onClick={() => {
                    void navigator.clipboard.writeText(extractedText);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copied ? 'Copiado' : 'Copiar'}</span>
                </button>
                <button
                  type="button"
                  disabled={!extractedText.trim() || savingExt !== null}
                  onClick={() => void handleSaveOutput('txt')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white"
                >
                  {savingExt === 'txt' && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>Salvar .TXT</span>
                </button>
                <button
                  type="button"
                  disabled={!extractedText.trim() || savingExt !== null}
                  onClick={() => void handleSaveOutput('md')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950 disabled:opacity-40"
                >
                  {savingExt === 'md' && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>Salvar .MD</span>
                </button>
              </div>
            </div>

            {errorMsg ? (
              <div className="m-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            ) : (
              <textarea
                value={extractedText}
                onChange={(e) => setExtractedText(e.target.value)}
                placeholder="Clique em 'Extrair Texto' para reconhecer texto de fotos, documentos digitalizados, capturas de tela ou páginas PDF..."
                className="flex-1 w-full p-4 text-xs sm:text-sm leading-relaxed bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 resize-none focus:outline-none font-sans"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
