import { useMemo, useState } from 'react';
import { degrees, PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import {
  ArrowDown,
  ArrowUp,
  Check,
  FileText,
  Layers,
  Loader2,
  RotateCw,
  Scissors,
  Sparkles,
  Stamp,
  X,
} from 'lucide-react';
import { readEntryAsArrayBuffer } from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

type PdfBatchAction = 'merge' | 'split' | 'rotate' | 'watermark' | 'optimize';

interface BatchPdfModalProps {
  entries: LocalEntry[];
  currentFolderLabel: string;
  canWriteDirect: boolean;
  onClose: () => void;
  onSaveOutputFile: (
    fileName: string,
    data: Uint8Array,
    mimeType: string,
    parentPath?: string
  ) => Promise<void>;
  onNotify?: (toast: {
    type: 'success' | 'error' | 'info' | 'warning';
    title: string;
    description?: string;
  }) => void;
}

function parsePageRanges(raw: string, totalPages: number): number[] {
  const result: number[] = [];
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    if (part.includes('-')) {
      const [aStr, bStr] = part.split('-');
      const a = Math.max(1, Number.parseInt(aStr, 10) || 1);
      const b = Math.min(totalPages, Number.parseInt(bStr, 10) || totalPages);
      for (let p = a; p <= b; p++) {
        if (!result.includes(p - 1)) result.push(p - 1);
      }
    } else {
      const p = Number.parseInt(part, 10);
      if (p >= 1 && p <= totalPages && !result.includes(p - 1)) {
        result.push(p - 1);
      }
    }
  }
  return result;
}

export function BatchPdfModal({
  entries,
  currentFolderLabel,
  canWriteDirect,
  onClose,
  onSaveOutputFile,
  onNotify,
}: BatchPdfModalProps) {
  const [orderedList, setOrderedList] = useState<LocalEntry[]>(() =>
    entries.filter((e) => e.kind === 'file' && e.extension.toLowerCase() === 'pdf')
  );
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(
    () =>
      new Set(
        entries
          .filter((e) => e.kind === 'file' && e.extension.toLowerCase() === 'pdf')
          .map((e) => e.path)
      )
  );
  const [action, setAction] = useState<PdfBatchAction>(
    entries.length >= 2 ? 'merge' : 'watermark'
  );
  const [mergeFileName, setMergeFileName] = useState('PDF_Unido.pdf');
  const [splitMode, setSplitMode] = useState<'range' | 'every-page'>('range');
  const [pageRangeInput, setPageRangeInput] = useState('1-3');
  const [rotateAngle, setRotateAngle] = useState<90 | 180 | 270>(90);
  const [watermarkText, setWatermarkText] = useState('CONFIDENCIAL');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.22);
  const [watermarkSize, setWatermarkSize] = useState(44);
  const [stripMetaOnOptimize, setStripMetaOnOptimize] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');

  const activeEntries = useMemo(
    () => orderedList.filter((e) => checkedPaths.has(e.path)),
    [checkedPaths, orderedList]
  );

  const moveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= orderedList.length) return;
    setOrderedList((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const togglePath = (path: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleRun = async () => {
    if (activeEntries.length === 0) return;
    setProcessing(true);
    try {
      if (action === 'merge') {
        setProgressLabel(`Unindo ${activeEntries.length} arquivos PDF...`);
        const merged = await PDFDocument.create();
        for (let i = 0; i < activeEntries.length; i++) {
          const item = activeEntries[i];
          setProgressLabel(
            `Lendo (${i + 1}/${activeEntries.length}): ${item.name}`
          );
          const ab = await readEntryAsArrayBuffer(item);
          const src = await PDFDocument.load(ab, { ignoreEncryption: true });
          const copiedPages = await merged.copyPages(src, src.getPageIndices());
          copiedPages.forEach((p) => merged.addPage(p));
        }
        const bytes = await merged.save({ useObjectStreams: true });
        const finalName = mergeFileName.trim().toLowerCase().endsWith('.pdf')
          ? mergeFileName.trim()
          : `${mergeFileName.trim() || 'PDF_Unido'}.pdf`;
        await onSaveOutputFile(finalName, bytes, 'application/pdf');
        onNotify?.({
          type: 'success',
          title: 'PDFs unidos com sucesso',
          description: `"${finalName}" salvo com ${merged.getPageCount()} páginas.`,
        });
        onClose();
        return;
      }

      if (action === 'split') {
        let createdFiles = 0;
        for (let i = 0; i < activeEntries.length; i++) {
          const item = activeEntries[i];
          setProgressLabel(`Dividindo ${item.name}...`);
          const ab = await readEntryAsArrayBuffer(item);
          const src = await PDFDocument.load(ab, { ignoreEncryption: true });
          const totalPages = src.getPageCount();
          const baseName = item.name.replace(/\.pdf$/i, '');

          if (splitMode === 'every-page') {
            for (let p = 0; p < totalPages; p++) {
              const single = await PDFDocument.create();
              const [page] = await single.copyPages(src, [p]);
              single.addPage(page);
              const bytes = await single.save({ useObjectStreams: true });
              await onSaveOutputFile(
                `${baseName}_pag_${String(p + 1).padStart(2, '0')}.pdf`,
                bytes,
                'application/pdf',
                item.parentPath
              );
              createdFiles += 1;
            }
          } else {
            const indices = parsePageRanges(pageRangeInput, totalPages);
            if (indices.length === 0) continue;
            const extracted = await PDFDocument.create();
            const copied = await extracted.copyPages(src, indices);
            copied.forEach((p) => extracted.addPage(p));
            const bytes = await extracted.save({ useObjectStreams: true });
            await onSaveOutputFile(
              `${baseName}_paginas_${pageRangeInput.replace(/[^0-9,-]/g, '')}.pdf`,
              bytes,
              'application/pdf',
              item.parentPath
            );
            createdFiles += 1;
          }
        }
        onNotify?.({
          type: 'success',
          title: 'Divisão de PDF concluída',
          description: `${createdFiles} arquivo(s) PDF gerado(s).`,
        });
        onClose();
        return;
      }

      if (action === 'rotate') {
        for (let i = 0; i < activeEntries.length; i++) {
          const item = activeEntries[i];
          setProgressLabel(
            `Rotacionando (${i + 1}/${activeEntries.length}): ${item.name}`
          );
          const ab = await readEntryAsArrayBuffer(item);
          const doc = await PDFDocument.load(ab, { ignoreEncryption: true });
          for (const page of doc.getPages()) {
            const curr = page.getRotation().angle;
            page.setRotation(degrees((curr + rotateAngle) % 360));
          }
          const bytes = await doc.save({ useObjectStreams: true });
          const outName = item.name.replace(/\.pdf$/i, `_rot${rotateAngle}.pdf`);
          await onSaveOutputFile(outName, bytes, 'application/pdf', item.parentPath);
        }
        onNotify?.({
          type: 'success',
          title: `${activeEntries.length} PDF(s) rotacionado(s) em ${rotateAngle}°`,
        });
        onClose();
        return;
      }

      if (action === 'watermark') {
        const text = watermarkText.trim() || 'CONFIDENCIAL';
        for (let i = 0; i < activeEntries.length; i++) {
          const item = activeEntries[i];
          setProgressLabel(
            `Aplicando marca d'água (${i + 1}/${activeEntries.length}): ${item.name}`
          );
          const ab = await readEntryAsArrayBuffer(item);
          const doc = await PDFDocument.load(ab, { ignoreEncryption: true });
          const font = await doc.embedFont(StandardFonts.HelveticaBold);
          for (const page of doc.getPages()) {
            const { width, height } = page.getSize();
            const textWidth = font.widthOfTextAtSize(text, watermarkSize);
            page.drawText(text, {
              x: Math.max(24, width / 2 - textWidth * 0.35),
              y: height / 2 - watermarkSize / 2,
              size: watermarkSize,
              font,
              color: rgb(0.45, 0.48, 0.55),
              opacity: watermarkOpacity,
              rotate: degrees(42),
            });
          }
          const bytes = await doc.save({ useObjectStreams: true });
          const outName = item.name.replace(/\.pdf$/i, '_marca_dagua.pdf');
          await onSaveOutputFile(
            outName,
            bytes,
            'application/pdf',
            item.parentPath
          );
        }
        onNotify?.({
          type: 'success',
          title: `Marca d'água aplicada em ${activeEntries.length} PDF(s)`,
        });
        onClose();
        return;
      }

      if (action === 'optimize') {
        let savedTotal = 0;
        for (let i = 0; i < activeEntries.length; i++) {
          const item = activeEntries[i];
          setProgressLabel(
            `Otimizando (${i + 1}/${activeEntries.length}): ${item.name}`
          );
          const ab = await readEntryAsArrayBuffer(item);
          const doc = await PDFDocument.load(ab, { ignoreEncryption: true });
          if (stripMetaOnOptimize) {
            doc.setTitle('');
            doc.setAuthor('');
            doc.setCreator('');
            doc.setProducer('');
            doc.setKeywords([]);
          }
          const bytes = await doc.save({
            useObjectStreams: true,
            addDefaultPage: false,
          });
          savedTotal += Math.max(0, ab.byteLength - bytes.byteLength);
          const outName = item.name.replace(/\.pdf$/i, '_otimizado.pdf');
          await onSaveOutputFile(outName, bytes, 'application/pdf', item.parentPath);
        }
        onNotify?.({
          type: 'success',
          title: `${activeEntries.length} PDF(s) otimizado(s)`,
          description:
            savedTotal > 0
              ? `Economia estimada de ${formatBytes(savedTotal)}.`
              : 'Estrutura de objetos compactada com sucesso.',
        });
        onClose();
      }
    } catch (err) {
      onNotify?.({
        type: 'error',
        title: 'Erro ao processar PDFs em lote',
        description:
          err instanceof Error ? err.message : 'Verifique se os PDFs não estão corrompidos.',
      });
    } finally {
      setProcessing(false);
      setProgressLabel('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Operações em Lote para PDFs"
    >
      <div className="w-full max-w-3xl max-h-[88vh] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                PDF em Lote
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Unir, dividir, rotacionar, aplicar marca d'água ou otimizar em{' '}
                {currentFolderLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Fechar PDF em Lote"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action tabs */}
        <div className="flex items-center gap-1 px-5 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
          {(
            [
              { id: 'merge', label: 'Unir PDFs', icon: Layers },
              { id: 'split', label: 'Dividir Páginas', icon: Scissors },
              { id: 'rotate', label: 'Rotacionar', icon: RotateCw },
              { id: 'watermark', label: "Marca d'Água", icon: Stamp },
              { id: 'optimize', label: 'Otimizar', icon: Sparkles },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = action === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAction(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Action-specific options */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-3">
            {action === 'merge' && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome do arquivo PDF combinado
                </label>
                <input
                  type="text"
                  value={mergeFileName}
                  onChange={(e) => setMergeFileName(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Use as setas na lista abaixo para definir a ordem exata dos
                  PDFs.
                </p>
              </div>
            )}

            {action === 'split' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSplitMode('range')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      splitMode === 'range'
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Extrair intervalo
                  </button>
                  <button
                    type="button"
                    onClick={() => setSplitMode('every-page')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      splitMode === 'every-page'
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Separar 1 arquivo por página
                  </button>
                </div>
                {splitMode === 'range' && (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Páginas para extrair (ex.: 1-3, 5, 8-10)
                    </label>
                    <input
                      type="text"
                      value={pageRangeInput}
                      onChange={(e) => setPageRangeInput(e.target.value)}
                      placeholder="1-3, 5"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                )}
              </div>
            )}

            {action === 'rotate' && (
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Ângulo de rotação (sentido horário)
                </label>
                <div className="flex items-center gap-2">
                  {([90, 180, 270] as const).map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => setRotateAngle(deg)}
                      className={`px-4 py-2 rounded-lg text-xs font-semibold tabular-nums border transition-colors ${
                        rotateAngle === deg
                          ? 'border-blue-500 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {deg}°
                    </button>
                  ))}
                </div>
              </div>
            )}

            {action === 'watermark' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-3 space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Texto da marca d'água diagonal
                  </label>
                  <input
                    type="text"
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                    placeholder="CONFIDENCIAL"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    Opacidade ({Math.round(watermarkOpacity * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0.08}
                    max={0.6}
                    step={0.02}
                    value={watermarkOpacity}
                    onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    Tamanho da fonte ({watermarkSize}px)
                  </label>
                  <input
                    type="range"
                    min={20}
                    max={80}
                    step={2}
                    value={watermarkSize}
                    onChange={(e) => setWatermarkSize(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>
            )}

            {action === 'optimize' && (
              <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stripMetaOnOptimize}
                  onChange={(e) => setStripMetaOnOptimize(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-blue-600"
                />
                <span>
                  Limpar metadados de autor/criador durante a compactação de
                  objetos PDF
                </span>
              </label>
            )}
          </div>

          {/* File list */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                Arquivos PDF selecionados ({activeEntries.length} de{' '}
                {orderedList.length})
              </h3>
            </div>
            {orderedList.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                Nenhum arquivo PDF disponível nesta pasta.
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                {orderedList.map((item, idx) => {
                  const isChecked = checkedPaths.has(item.path);
                  return (
                    <div
                      key={item.path}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      <button
                        type="button"
                        onClick={() => togglePath(item.path)}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                            isChecked
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {isChecked && <Check className="w-3 h-3" />}
                        </span>
                        <FileText className="w-4 h-4 text-red-500 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                            {item.parentPath || 'Raiz'} ·{' '}
                            {formatBytes(item.size)}
                          </div>
                        </div>
                      </button>
                      {action === 'merge' && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveItem(idx, -1)}
                            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                            aria-label="Mover para cima"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedList.length - 1}
                            onClick={() => moveItem(idx, 1)}
                            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                            aria-label="Mover para baixo"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {progressLabel ||
              (canWriteDirect
                ? 'Os PDFs gerados serão gravados diretamente no HD local.'
                : 'Os PDFs gerados serão baixados automaticamente.')}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={
                processing ||
                activeEntries.length === 0 ||
                (action === 'merge' && activeEntries.length < 2)
              }
              onClick={() => void handleRun()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
            >
              {processing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {processing ? 'Processando...' : 'Executar PDF em Lote'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
