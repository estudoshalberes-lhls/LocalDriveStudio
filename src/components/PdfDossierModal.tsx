import { useMemo, useState } from 'react';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  FilePlus2,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  readEntryAsArrayBuffer,
  readEntryAsText,
  readEntryFile,
} from '../services/fileSystem';
import type { LocalEntry } from '../types/files';
import { formatBytes } from '../utils/fileHelpers';

const DOSSIER_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']);
const DOSSIER_TEXT_EXTS = new Set(['md', 'markdown', 'txt', 'log']);

export function isDossierCompatibleEntry(entry: LocalEntry): boolean {
  if (entry.kind !== 'file') return false;
  const ext = entry.extension.toLowerCase();
  return (
    ext === 'pdf' ||
    DOSSIER_IMAGE_EXTS.has(ext) ||
    DOSSIER_TEXT_EXTS.has(ext)
  );
}

function toWinAnsiSafe(input: string): string {
  // Replace common smart punctuation and strip characters outside WinAnsi/Latin-1 range
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\t/g, '  ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

function wrapTextLines(
  text: string,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  fontSize: number,
  maxWidth: number
): string[] {
  const safe = toWinAnsiSafe(text);
  if (!safe.trim()) return [''];
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function convertImageFileToPngBytes(file: File): Promise<Uint8Array> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Falha ao ler imagem ${file.name}`));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 800;
    canvas.height = img.naturalHeight || img.height || 600;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponível.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Falha ao converter imagem para PNG.'))),
        'image/png'
      );
    });
    return new Uint8Array(await pngBlob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface PdfDossierModalProps {
  initialEntries: LocalEntry[];
  allWorkspaceEntries: LocalEntry[];
  onClose: () => void;
  onSaveDossier: (fileName: string, pdfBytes: Uint8Array) => Promise<void>;
}

export function PdfDossierModal({
  initialEntries,
  allWorkspaceEntries,
  onClose,
  onSaveDossier,
}: PdfDossierModalProps) {
  const [items, setItems] = useState<LocalEntry[]>(() =>
    initialEntries.filter(isDossierCompatibleEntry)
  );
  const [outputName, setOutputName] = useState('Dossie_Consolidado.pdf');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(
    'portrait'
  );
  const [includeCover, setIncludeCover] = useState(true);
  const [includePageNumbers, setIncludePageNumbers] = useState(true);
  const [coverTitle, setCoverTitle] = useState('Dossiê Consolidado');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availableToAdd = useMemo(() => {
    const existingSet = new Set(items.map((i) => i.path));
    const q = pickerQuery.trim().toLowerCase();
    return allWorkspaceEntries
      .filter(
        (e) =>
          isDossierCompatibleEntry(e) &&
          !existingSet.has(e.path) &&
          (!q || e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q))
      )
      .slice(0, 60);
  }, [allWorkspaceEntries, items, pickerQuery]);

  const moveItem = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [removed] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, removed);
      return copy;
    });
  };

  const handleBuild = async () => {
    if (building || items.length === 0) return;
    setBuilding(true);
    setError(null);
    try {
      const outDoc = await PDFDocument.create();
      const fontRegular = await outDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await outDoc.embedFont(StandardFonts.HelveticaBold);

      const pageW = orientation === 'portrait' ? 595.28 : 841.89;
      const pageH = orientation === 'portrait' ? 841.89 : 595.28;
      const margin = 48;

      if (includeCover) {
        const cover = outDoc.addPage([pageW, pageH]);
        const title = toWinAnsiSafe(coverTitle.trim() || 'Dossie Consolidado');
        cover.drawText(title, {
          x: margin,
          y: pageH - 110,
          size: 24,
          font: fontBold,
          color: rgb(0.08, 0.12, 0.22),
        });
        cover.drawText(
          toWinAnsiSafe(
            `Gerado em ${new Intl.DateTimeFormat('pt-BR').format(new Date())} - ${items.length} documento(s)`
          ),
          {
            x: margin,
            y: pageH - 140,
            size: 11,
            font: fontRegular,
            color: rgb(0.4, 0.45, 0.55),
          }
        );

        let yCursor = pageH - 190;
        cover.drawText('Sumario de Arquivos Incluidos:', {
          x: margin,
          y: yCursor,
          size: 13,
          font: fontBold,
          color: rgb(0.12, 0.16, 0.26),
        });
        yCursor -= 24;

        for (let i = 0; i < items.length; i++) {
          if (yCursor < margin + 30) break;
          const item = items[i];
          const line = toWinAnsiSafe(
            `${i + 1}. ${item.name} (${formatBytes(item.size)})`
          );
          cover.drawText(line.slice(0, 95), {
            x: margin + 8,
            y: yCursor,
            size: 10.5,
            font: fontRegular,
            color: rgb(0.2, 0.25, 0.35),
          });
          yCursor -= 18;
        }
      }

      for (const entry of items) {
        const ext = entry.extension.toLowerCase();
        if (ext === 'pdf') {
          const buf = await readEntryAsArrayBuffer(entry);
          const srcPdf = await PDFDocument.load(buf, { ignoreEncryption: true });
          const copied = await outDoc.copyPages(srcPdf, srcPdf.getPageIndices());
          copied.forEach((p) => outDoc.addPage(p));
        } else if (DOSSIER_IMAGE_EXTS.has(ext)) {
          const file = await readEntryFile(entry);
          let embeddedImg;
          if (ext === 'jpg' || ext === 'jpeg') {
            embeddedImg = await outDoc.embedJpg(await file.arrayBuffer());
          } else if (ext === 'png') {
            embeddedImg = await outDoc.embedPng(await file.arrayBuffer());
          } else {
            const pngBytes = await convertImageFileToPngBytes(file);
            embeddedImg = await outDoc.embedPng(pngBytes);
          }
          const page = outDoc.addPage([pageW, pageH]);
          const maxW = pageW - margin * 2;
          const maxH = pageH - margin * 2 - 24;
          const scale = Math.min(
            maxW / embeddedImg.width,
            maxH / embeddedImg.height,
            1
          );
          const drawW = embeddedImg.width * scale;
          const drawH = embeddedImg.height * scale;
          page.drawText(toWinAnsiSafe(entry.name), {
            x: margin,
            y: pageH - margin,
            size: 9.5,
            font: fontBold,
            color: rgb(0.35, 0.4, 0.5),
          });
          page.drawImage(embeddedImg, {
            x: (pageW - drawW) / 2,
            y: (pageH - 20 - drawH) / 2,
            width: drawW,
            height: drawH,
          });
        } else if (DOSSIER_TEXT_EXTS.has(ext)) {
          const rawText = await readEntryAsText(entry);
          const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
          let page = outDoc.addPage([pageW, pageH]);
          page.drawText(toWinAnsiSafe(entry.name), {
            x: margin,
            y: pageH - margin,
            size: 13,
            font: fontBold,
            color: rgb(0.1, 0.15, 0.25),
          });
          let y = pageH - margin - 26;
          const maxWidth = pageW - margin * 2;

          for (const rawLine of rawLines) {
            const isHeading = rawLine.startsWith('#');
            const cleanLine = isHeading
              ? rawLine.replace(/^#+\s*/, '')
              : rawLine;
            const fontSize = isHeading ? 12 : 10;
            const font = isHeading ? fontBold : fontRegular;
            const wrapped = wrapTextLines(cleanLine, font, fontSize, maxWidth);

            for (const wLine of wrapped) {
              if (y < margin + 24) {
                page = outDoc.addPage([pageW, pageH]);
                y = pageH - margin;
              }
              if (wLine) {
                page.drawText(wLine, {
                  x: margin,
                  y,
                  size: fontSize,
                  font,
                  color: rgb(0.12, 0.14, 0.18),
                });
              }
              y -= isHeading ? 18 : 14.5;
            }
          }
        }
      }

      if (includePageNumbers) {
        const pages = outDoc.getPages();
        const total = pages.length;
        for (let i = 0; i < total; i++) {
          const p = pages[i];
          const { width } = p.getSize();
          const label = `Pagina ${i + 1} de ${total}`;
          const textW = fontRegular.widthOfTextAtSize(label, 8.5);
          p.drawText(label, {
            x: width - margin - textW,
            y: 22,
            size: 8.5,
            font: fontRegular,
            color: rgb(0.45, 0.5, 0.58),
          });
        }
      }

      const finalName = outputName.toLowerCase().endsWith('.pdf')
        ? outputName.trim()
        : `${outputName.trim() || 'Dossie_Consolidado'}.pdf`;
      const pdfBytes = await outDoc.save();
      await onSaveDossier(finalName, pdfBytes);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao montar o PDF consolidado.'
      );
    } finally {
      setBuilding(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Montador de Dossiê PDF Misto"
      onClick={building ? undefined : onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Montador de Dossiê PDF Misto
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Combine arquivos PDF, Imagens (PNG/JPG/WebP) e Markdown/Texto em um único PDF organizado.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={building}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Output & Layout Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nome do PDF final
              </label>
              <input
                type="text"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                disabled={building}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Orientação para imagens e texto
              </label>
              <select
                value={orientation}
                disabled={building}
                onChange={(e) =>
                  setOrientation(e.target.value as 'portrait' | 'landscape')
                }
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value="portrait">A4 Retrato</option>
                <option value="landscape">A4 Paisagem</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCover}
                onChange={(e) => setIncludeCover(e.target.checked)}
                className="rounded accent-blue-600"
              />
              <span>Capa e sumário automático</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includePageNumbers}
                onChange={(e) => setIncludePageNumbers(e.target.checked)}
                className="rounded accent-blue-600"
              />
              <span>Numerar páginas no rodapé</span>
            </label>
          </div>

          {includeCover && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Título da capa
              </label>
              <input
                type="text"
                value={coverTitle}
                onChange={(e) => setCoverTitle(e.target.value)}
                disabled={building}
                className="w-full h-8 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {/* Selected Files Sequence */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                Ordem dos documentos ({items.length})
              </span>
              <button
                type="button"
                disabled={building}
                onClick={() => setPickerOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar arquivos da pasta</span>
              </button>
            </div>

            {pickerOpen && (
              <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-slate-50 dark:bg-slate-950 p-3 space-y-2">
                <input
                  type="text"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Buscar PDFs, imagens, Markdown ou TXT no espaço de trabalho..."
                  className="w-full h-8 px-2.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                  {availableToAdd.length === 0 ? (
                    <div className="py-3 text-center text-[11px] text-slate-500">
                      Nenhum arquivo compatível disponível para adicionar.
                    </div>
                  ) : (
                    availableToAdd.map((cand) => (
                      <button
                        key={cand.path}
                        type="button"
                        onClick={() => setItems((prev) => [...prev, cand])}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-xs text-left hover:bg-white dark:hover:bg-slate-900 text-slate-700 dark:text-slate-200"
                      >
                        <span className="truncate font-mono">{cand.path}</span>
                        <span className="text-[10px] uppercase font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                          + Adicionar
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 py-8 text-center text-xs text-slate-500">
                Adicione ao menos um PDF, imagem ou documento de texto/Markdown.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 max-h-60 overflow-y-auto">
                {items.map((item, idx) => (
                  <div
                    key={item.path}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 text-xs font-mono tabular-nums text-slate-400 shrink-0">
                        {idx + 1}.
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.name}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          .{item.extension.toUpperCase()} · {formatBytes(item.size)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0 || building}
                        onClick={() => moveItem(idx, -1)}
                        className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                        title="Mover para cima"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === items.length - 1 || building}
                        onClick={() => moveItem(idx, 1)}
                        className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                        title="Mover para baixo"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={building}
                        onClick={() =>
                          setItems((prev) =>
                            prev.filter((x) => x.path !== item.path)
                          )
                        }
                        className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                        title="Remover do dossiê"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={building}
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={building || items.length === 0}
            onClick={() => void handleBuild()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white whitespace-nowrap"
          >
            {building ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FilePlus2 className="w-3.5 h-3.5" />
            )}
            <span>{building ? 'Gerando PDF...' : 'Gerar Dossiê PDF'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
