import type { PDFDocument, PDFFont } from 'pdf-lib';
import { DOCX_MAMMOTH_STYLE_MAP } from '../utils/fileHelpers';

export interface LocalConvertParams {
  file: Blob;
  fileName: string;
  targetFormat: string;
  onProgress?: (progress: number, detail?: string) => void;
}

export interface LocalConvertResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
}

const IMAGE_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'svg',
  'avif',
  'heic',
  'heif',
  'ico',
]);
const SPREADSHEET_EXTS = new Set(['xlsx', 'xls', 'ods']);

function getExt(name: string): string {
  const parts = name.toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() || '' : '';
}

function replaceExt(name: string, newExt: string): string {
  const base = name.replace(/\.[^.]+$/, '') || 'arquivo';
  return `${base}.${newExt}`;
}

function sanitizeWinAnsi(text: string): string {
  return text
    .replace(/\u2014|\u2013/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\t/g, '  ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

function wrapTextToLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const result: string[] = [];
  const rawParagraphs = text.replace(/\r\n/g, '\n').split('\n');

  for (const rawPara of rawParagraphs) {
    const clean = sanitizeWinAnsi(rawPara);
    if (!clean.trim()) {
      result.push('');
      continue;
    }
    const words = clean.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      let fits = false;
      try {
        fits = font.widthOfTextAtSize(candidate, fontSize) <= maxWidth;
      } catch {
        fits = candidate.length * fontSize * 0.55 <= maxWidth;
      }
      if (fits) {
        current = candidate;
      } else {
        if (current) result.push(current);
        current = word;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

async function renderTextToPdfBytes(
  title: string,
  bodyText: string
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4 pt
  const pageHeight = 841.89;
  const margin = 52;
  const contentWidth = pageWidth - margin * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - margin;

  // Title header
  const cleanTitle = sanitizeWinAnsi(title);
  if (cleanTitle.trim()) {
    page.drawText(cleanTitle.slice(0, 90), {
      x: margin,
      y: cursorY,
      size: 14,
      font: fontBold,
      color: rgb(0.12, 0.16, 0.24),
    });
    cursorY -= 16;
    page.drawLine({
      start: { x: margin, y: cursorY },
      end: { x: pageWidth - margin, y: cursorY },
      thickness: 0.75,
      color: rgb(0.8, 0.84, 0.9),
    });
    cursorY -= 20;
  }

  const fontSize = 10.5;
  const lineHeight = 15.5;
  const lines = wrapTextToLines(bodyText, fontRegular, fontSize, contentWidth);

  for (const line of lines) {
    if (cursorY < margin + 18) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - margin;
    }
    if (line.length > 0) {
      page.drawText(line, {
        x: margin,
        y: cursorY,
        size: fontSize,
        font: fontRegular,
        color: rgb(0.15, 0.19, 0.26),
      });
    }
    cursorY -= lineHeight;
  }

  return pdfDoc.save({ useObjectStreams: true });
}

function htmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent || '').trim();
}

function htmlToSimpleMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lines: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent || '';
      if (t.trim()) lines.push(t.replace(/\s+/g, ' ').trim());
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'h1') {
      lines.push(`\n# ${(el.textContent || '').trim()}\n`);
    } else if (tag === 'h2') {
      lines.push(`\n## ${(el.textContent || '').trim()}\n`);
    } else if (tag === 'h3') {
      lines.push(`\n### ${(el.textContent || '').trim()}\n`);
    } else if (tag === 'li') {
      lines.push(`- ${(el.textContent || '').trim()}`);
    } else if (tag === 'p' || tag === 'blockquote') {
      const txt = (el.textContent || '').trim();
      if (txt) lines.push(tag === 'blockquote' ? `> ${txt}\n` : `${txt}\n`);
    } else if (tag === 'pre' || tag === 'code') {
      const txt = (el.textContent || '').trim();
      if (txt) lines.push(`\n\`\`\`\n${txt}\n\`\`\`\n`);
    } else {
      for (const child of Array.from(el.childNodes)) {
        walk(child);
      }
    }
  };

  walk(doc.body);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function markdownToPlainText(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~>]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function decodeHeicIfNeeded(blob: Blob, srcExt: string): Promise<Blob> {
  const isHeic =
    srcExt === 'heic' ||
    srcExt === 'heif' ||
    blob.type === 'image/heic' ||
    blob.type === 'image/heif';
  if (!isHeic) return blob;
  const { default: heic2any } = await import('heic2any');
  const out = await heic2any({
    blob,
    toType: 'image/png',
    quality: 0.95,
  });
  return Array.isArray(out) ? out[0] : out;
}

async function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Não foi possível decodificar a imagem.'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function convertImageToCanvasBlob(
  blob: Blob,
  targetExt: 'png' | 'jpg' | 'webp' | 'avif',
  opts?: {
    srcExt?: string;
    quality?: number;
    maxWidth?: number;
    maxHeight?: number;
  }
): Promise<Blob> {
  const decodable = await decodeHeicIfNeeded(blob, opts?.srcExt ?? '');
  const img = await loadImageElement(decodable);
  const srcW = Math.max(1, img.naturalWidth || img.width || 1);
  const srcH = Math.max(1, img.naturalHeight || img.height || 1);

  let w = srcW;
  let h = srcH;
  const maxW = opts?.maxWidth && opts.maxWidth > 0 ? opts.maxWidth : Infinity;
  const maxH = opts?.maxHeight && opts.maxHeight > 0 ? opts.maxHeight : Infinity;
  if (w > maxW || h > maxH) {
    const scale = Math.min(maxW / w, maxH / h);
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto 2D indisponível para conversão de imagem.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (targetExt === 'jpg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(img, 0, 0, w, h);

  const mime =
    targetExt === 'webp'
      ? 'image/webp'
      : targetExt === 'jpg'
        ? 'image/jpeg'
        : targetExt === 'avif'
          ? 'image/avif'
          : 'image/png';
  const clampedQ =
    typeof opts?.quality === 'number' && Number.isFinite(opts.quality)
      ? Math.max(0.15, Math.min(1, opts.quality / 100))
      : 0.9;
  const quality = targetExt === 'png' ? undefined : clampedQ;

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (out) => {
        if (!out) {
          reject(new Error(`Navegador não gerou imagem ${targetExt.toUpperCase()}.`));
          return;
        }
        if (targetExt === 'avif' && out.type !== 'image/avif') {
          reject(
            new Error(
              'Este navegador não suporta codificação AVIF localmente. Escolha JPG, WebP ou PNG.'
            )
          );
          return;
        }
        resolve(out);
      },
      mime,
      quality
    );
  });
}

export interface LocalOptimizeParams {
  file: Blob;
  fileName: string;
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
  targetFormat?: string;
  signal?: AbortSignal;
}

export interface LocalOptimizeResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  originalSize: number;
  optimizedSize: number;
}

/**
 * Pure browser-side image conversion/resizing/optimization (Canvas + heic2any)
 * and PDF object-stream optimization (pdf-lib). Used automatically whenever
 * `/api/optimize` is unavailable (e.g. static hosting, offline PWA, HTTP 404).
 */
export async function optimizeFileLocally({
  file,
  fileName,
  quality = 80,
  maxWidth,
  maxHeight,
  targetFormat,
  signal,
}: LocalOptimizeParams): Promise<LocalOptimizeResult | null> {
  if (signal?.aborted) {
    throw new DOMException('Operação cancelada.', 'AbortError');
  }

  const srcExt = getExt(fileName);
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'arquivo';
  const normalizedTarget = (targetFormat || '')
    .trim()
    .toLowerCase()
    .replace(/^\./, '');

  if (srcExt === 'pdf' && (!normalizedTarget || normalizedTarget === 'pdf')) {
    const { PDFDocument } = await import('pdf-lib');
    const inputBuf = await file.arrayBuffer();
    if (signal?.aborted) {
      throw new DOMException('Operação cancelada.', 'AbortError');
    }
    const pdfDoc = await PDFDocument.load(inputBuf, { ignoreEncryption: true });
    const outBytes = await pdfDoc.save({
      useObjectStreams: true,
      addDefaultPage: false,
      objectsPerTick: 100,
    });
    const outBlob =
      outBytes.byteLength <= inputBuf.byteLength
        ? new Blob([outBytes.slice()], { type: 'application/pdf' })
        : file;
    return {
      blob: outBlob,
      fileName: `${baseName}_otimizado.pdf`,
      mimeType: 'application/pdf',
      originalSize: file.size,
      optimizedSize: outBlob.size,
    };
  }

  if (IMAGE_EXTS.has(srcExt)) {
    let targetExt: 'png' | 'jpg' | 'webp' | 'avif';
    if (
      normalizedTarget === 'jpg' ||
      normalizedTarget === 'jpeg'
    ) {
      targetExt = 'jpg';
    } else if (
      normalizedTarget === 'png' ||
      normalizedTarget === 'webp' ||
      normalizedTarget === 'avif'
    ) {
      targetExt = normalizedTarget;
    } else if (srcExt === 'jpg' || srcExt === 'jpeg') {
      targetExt = 'jpg';
    } else if (srcExt === 'png' || srcExt === 'webp') {
      targetExt = srcExt;
    } else {
      targetExt = 'webp';
    }

    const outBlob = await convertImageToCanvasBlob(file, targetExt, {
      srcExt,
      quality,
      maxWidth,
      maxHeight,
    });
    if (signal?.aborted) {
      throw new DOMException('Operação cancelada.', 'AbortError');
    }

    const outName =
      normalizedTarget || maxWidth || maxHeight
        ? `${baseName}.${targetExt}`
        : `${baseName}_otimizado.${targetExt}`;

    return {
      blob: outBlob,
      fileName: outName,
      mimeType:
        outBlob.type ||
        (targetExt === 'jpg'
          ? 'image/jpeg'
          : targetExt === 'webp'
            ? 'image/webp'
            : targetExt === 'avif'
              ? 'image/avif'
              : 'image/png'),
      originalSize: file.size,
      optimizedSize: outBlob.size,
    };
  }

  return null;
}

async function embedBlobIntoPdfPage(
  pdfDoc: PDFDocument,
  blob: Blob,
  extHint: string
): Promise<void> {
  let bytes: ArrayBuffer;
  let kind: 'png' | 'jpg';

  if (extHint === 'png') {
    bytes = await blob.arrayBuffer();
    kind = 'png';
  } else if (extHint === 'jpg' || extHint === 'jpeg') {
    bytes = await blob.arrayBuffer();
    kind = 'jpg';
  } else {
    const pngBlob = await convertImageToCanvasBlob(blob, 'png', { srcExt: extHint });
    bytes = await pngBlob.arrayBuffer();
    kind = 'png';
  }

  const embedded =
    kind === 'png'
      ? await pdfDoc.embedPng(bytes)
      : await pdfDoc.embedJpg(bytes);

  const imgW = Math.max(1, embedded.width);
  const imgH = Math.max(1, embedded.height);

  // Fit inside A4 landscape or portrait depending on aspect ratio
  const landscape = imgW > imgH * 1.1;
  const pageW = landscape ? 841.89 : 595.28;
  const pageH = landscape ? 595.28 : 841.89;
  const margin = 28;
  const availW = pageW - margin * 2;
  const availH = pageH - margin * 2;
  const scale = Math.min(availW / imgW, availH / imgH);
  const drawW = imgW * scale;
  const drawH = imgH * scale;

  const page = pdfDoc.addPage([pageW, pageH]);
  page.drawImage(embedded, {
    x: (pageW - drawW) / 2,
    y: (pageH - drawH) / 2,
    width: drawW,
    height: drawH,
  });
}

export async function buildImagesToPdf(
  items: Array<{ blob: Blob; name: string }>,
  onProgress?: (progress: number, detail?: string) => void
): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    onProgress?.(
      Math.round((i / Math.max(1, items.length)) * 90),
      `Inserindo ${item.name}...`
    );
    await embedBlobIntoPdfPage(pdfDoc, item.blob, getExt(item.name));
  }
  onProgress?.(95, 'Finalizando PDF...');
  return pdfDoc.save({ useObjectStreams: true });
}

export async function tryLocalConvert({
  file,
  fileName,
  targetFormat,
  onProgress,
}: LocalConvertParams): Promise<LocalConvertResult | null> {
  const srcExt = getExt(fileName);
  const dstExt = targetFormat.toLowerCase().replace(/^\./, '');

  // 1. Images -> PNG / JPG / WEBP / PDF
  if (IMAGE_EXTS.has(srcExt)) {
    if (dstExt === 'png' || dstExt === 'jpg' || dstExt === 'jpeg' || dstExt === 'webp') {
      const normalized = dstExt === 'jpeg' ? 'jpg' : dstExt;
      onProgress?.(35, `Convertendo imagem para .${normalized.toUpperCase()}...`);
      const outBlob = await convertImageToCanvasBlob(file, normalized, { srcExt });
      onProgress?.(100, 'Concluído');
      return {
        blob: outBlob,
        fileName: replaceExt(fileName, normalized),
        mimeType: outBlob.type,
      };
    }
    if (dstExt === 'pdf') {
      onProgress?.(40, 'Gerando PDF da imagem...');
      const bytes = await buildImagesToPdf([{ blob: file, name: fileName }], onProgress);
      const outBlob = new Blob([bytes.slice()], { type: 'application/pdf' });
      onProgress?.(100, 'Concluído');
      return {
        blob: outBlob,
        fileName: replaceExt(fileName, 'pdf'),
        mimeType: 'application/pdf',
      };
    }
    return null;
  }

  // 2. Markdown / Text / HTML -> HTML / TXT / MD / PDF
  if (srcExt === 'md' || srcExt === 'markdown') {
    const mdText = await file.text();
    if (dstExt === 'html') {
      onProgress?.(50, 'Renderizando HTML...');
      const { marked } = await import('marked');
      const bodyHtml = await marked.parse(mdText);
      const fullHtml = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${fileName}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;line-height:1.65;color:#1e293b}pre,code{background:#f1f5f9;border-radius:6px;padding:2px 6px}pre{padding:14px;overflow:auto}</style></head><body>${bodyHtml}</body></html>`;
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([fullHtml], { type: 'text/html;charset=utf-8' }),
        fileName: replaceExt(fileName, 'html'),
        mimeType: 'text/html',
      };
    }
    if (dstExt === 'txt') {
      const plain = markdownToPlainText(mdText);
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([plain], { type: 'text/plain;charset=utf-8' }),
        fileName: replaceExt(fileName, 'txt'),
        mimeType: 'text/plain',
      };
    }
    if (dstExt === 'pdf') {
      onProgress?.(50, 'Gerando PDF local...');
      const plain = markdownToPlainText(mdText);
      const pdfBytes = await renderTextToPdfBytes(
        fileName.replace(/\.[^.]+$/, ''),
        plain
      );
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([pdfBytes.slice()], { type: 'application/pdf' }),
        fileName: replaceExt(fileName, 'pdf'),
        mimeType: 'application/pdf',
      };
    }
    return null;
  }

  if (srcExt === 'txt') {
    const rawText = await file.text();
    if (dstExt === 'md') {
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([rawText], { type: 'text/markdown;charset=utf-8' }),
        fileName: replaceExt(fileName, 'md'),
        mimeType: 'text/markdown',
      };
    }
    if (dstExt === 'html') {
      const escaped = rawText
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const fullHtml = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${fileName}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;line-height:1.65;color:#1e293b;white-space:pre-wrap}</style></head><body>${escaped}</body></html>`;
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([fullHtml], { type: 'text/html;charset=utf-8' }),
        fileName: replaceExt(fileName, 'html'),
        mimeType: 'text/html',
      };
    }
    if (dstExt === 'pdf') {
      onProgress?.(50, 'Gerando PDF local...');
      const pdfBytes = await renderTextToPdfBytes(
        fileName.replace(/\.[^.]+$/, ''),
        rawText
      );
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([pdfBytes.slice()], { type: 'application/pdf' }),
        fileName: replaceExt(fileName, 'pdf'),
        mimeType: 'application/pdf',
      };
    }
    return null;
  }

  if (srcExt === 'html' || srcExt === 'htm') {
    const rawHtml = await file.text();
    if (dstExt === 'txt') {
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([htmlToPlainText(rawHtml)], {
          type: 'text/plain;charset=utf-8',
        }),
        fileName: replaceExt(fileName, 'txt'),
        mimeType: 'text/plain',
      };
    }
    if (dstExt === 'md') {
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([htmlToSimpleMarkdown(rawHtml)], {
          type: 'text/markdown;charset=utf-8',
        }),
        fileName: replaceExt(fileName, 'md'),
        mimeType: 'text/markdown',
      };
    }
    if (dstExt === 'pdf') {
      onProgress?.(50, 'Gerando PDF local...');
      const pdfBytes = await renderTextToPdfBytes(
        fileName.replace(/\.[^.]+$/, ''),
        htmlToPlainText(rawHtml)
      );
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([pdfBytes.slice()], { type: 'application/pdf' }),
        fileName: replaceExt(fileName, 'pdf'),
        mimeType: 'application/pdf',
      };
    }
    return null;
  }

  // 3. Word (.docx) -> HTML / MD / TXT / PDF
  if (srcExt === 'docx') {
    onProgress?.(35, 'Lendo estrutura do documento Word...');
    const mammoth = await import('mammoth');
    const arrayBuffer = await file.arrayBuffer();
    if (dstExt === 'html') {
      const res = await mammoth.convertToHtml(
        { arrayBuffer },
        { styleMap: DOCX_MAMMOTH_STYLE_MAP }
      );
      const fullHtml = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${fileName}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;line-height:1.65;color:#1e293b}</style></head><body>${res.value}</body></html>`;
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([fullHtml], { type: 'text/html;charset=utf-8' }),
        fileName: replaceExt(fileName, 'html'),
        mimeType: 'text/html',
      };
    }
    if (dstExt === 'md') {
      const res = await mammoth.convertToHtml(
        { arrayBuffer },
        { styleMap: DOCX_MAMMOTH_STYLE_MAP }
      );
      const mdOut = htmlToSimpleMarkdown(res.value);
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([mdOut], { type: 'text/markdown;charset=utf-8' }),
        fileName: replaceExt(fileName, 'md'),
        mimeType: 'text/markdown',
      };
    }
    if (dstExt === 'txt') {
      const res = await mammoth.extractRawText({ arrayBuffer });
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([res.value], { type: 'text/plain;charset=utf-8' }),
        fileName: replaceExt(fileName, 'txt'),
        mimeType: 'text/plain',
      };
    }
    if (dstExt === 'pdf') {
      const res = await mammoth.extractRawText({ arrayBuffer });
      onProgress?.(65, 'Gerando PDF local...');
      const pdfBytes = await renderTextToPdfBytes(
        fileName.replace(/\.[^.]+$/, ''),
        res.value
      );
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([pdfBytes.slice()], { type: 'application/pdf' }),
        fileName: replaceExt(fileName, 'pdf'),
        mimeType: 'application/pdf',
      };
    }
    return null;
  }

  // 4. Spreadsheets & JSON (CSV <-> XLSX <-> JSON <-> HTML)
  if (SPREADSHEET_EXTS.has(srcExt) || srcExt === 'csv' || srcExt === 'json') {
    if (!['csv', 'xlsx', 'json', 'html'].includes(dstExt)) {
      return null;
    }
    onProgress?.(40, 'Convertendo dados tabulares...');
    const XLSX = await import('xlsx');
    let wb: import('xlsx').WorkBook;

    if (srcExt === 'json') {
      const rawJson = await file.text();
      const parsed = JSON.parse(rawJson) as unknown;
      const rows = Array.isArray(parsed)
        ? parsed
        : typeof parsed === 'object' && parsed !== null
          ? [parsed]
          : [{ valor: parsed }];
      const sheet = XLSX.utils.json_to_sheet(rows);
      wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheet, 'Dados');
    } else if (srcExt === 'csv') {
      const csvText = await file.text();
      wb = XLSX.read(csvText, { type: 'string' });
    } else {
      const ab = await file.arrayBuffer();
      wb = XLSX.read(ab, { type: 'array' });
    }

    const firstSheetName = wb.SheetNames[0];
    const firstSheet = firstSheetName ? wb.Sheets[firstSheetName] : undefined;
    if (!firstSheet) {
      throw new Error('Planilha sem abas válidas para converter.');
    }

    if (dstExt === 'xlsx') {
      const outArr = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([outArr], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        fileName: replaceExt(fileName, 'xlsx'),
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    if (dstExt === 'csv') {
      const csvOut = XLSX.utils.sheet_to_csv(firstSheet);
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([csvOut], { type: 'text/csv;charset=utf-8' }),
        fileName: replaceExt(fileName, 'csv'),
        mimeType: 'text/csv',
      };
    }
    if (dstExt === 'json') {
      const jsonRows = XLSX.utils.sheet_to_json(firstSheet);
      const jsonOut = JSON.stringify(jsonRows, null, 2);
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([jsonOut], { type: 'application/json;charset=utf-8' }),
        fileName: replaceExt(fileName, 'json'),
        mimeType: 'application/json',
      };
    }
    if (dstExt === 'html') {
      const tableHtml = XLSX.utils.sheet_to_html(firstSheet);
      onProgress?.(100, 'Concluído');
      return {
        blob: new Blob([tableHtml], { type: 'text/html;charset=utf-8' }),
        fileName: replaceExt(fileName, 'html'),
        mimeType: 'text/html',
      };
    }
  }

  return null;
}
