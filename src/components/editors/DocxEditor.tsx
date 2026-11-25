import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import mammoth from 'mammoth';
import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
} from 'docx';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  BookOpen,
  FileCode2,
  FileDown,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Loader2,
  Minus,
  Palette,
  Pilcrow,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  Replace,
  Search,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
} from '../../services/fileSystem';
import { sanitizeDocxHtml } from '../../utils/fileHelpers';
import type { BaseEditorProps, EditorHandle } from './types';

interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  colorHex?: string; // 6-digit hex without '#'
  highlightHex?: string; // 6-digit hex without '#'
}

interface OutlineItem {
  index: number;
  level: 1 | 2 | 3 | 4;
  text: string;
}

const TEXT_COLORS = [
  { label: 'Padrão', value: '#0f172a' },
  { label: 'Azul', value: '#1d4ed8' },
  { label: 'Vermelho', value: '#dc2626' },
  { label: 'Verde', value: '#047857' },
  { label: 'Roxo', value: '#7c3aed' },
  { label: 'Laranja', value: '#c2410c' },
  { label: 'Cinza', value: '#475569' },
];

const HIGHLIGHT_COLORS = [
  { label: 'Sem destaque', value: 'transparent' },
  { label: 'Amarelo', value: '#fef08a' },
  { label: 'Verde claro', value: '#bbf7d0' },
  { label: 'Azul claro', value: '#bfdbfe' },
  { label: 'Rosa', value: '#fbcfe8' },
  { label: 'Laranja', value: '#fed7aa' },
];

const ZOOM_LEVELS = [85, 100, 115, 130] as const;

function cssColorToHex6(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'transparent' || trimmed === 'inherit') return undefined;
  const hexMatch = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3) {
      return `${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toUpperCase();
    }
    return h.toUpperCase();
  }
  const rgbMatch = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const toHex = (n: number) =>
      Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
    return `${toHex(Number(rgbMatch[1]))}${toHex(Number(rgbMatch[2]))}${toHex(Number(rgbMatch[3]))}`.toUpperCase();
  }
  return undefined;
}

function base64DataUrlToBytes(dataUrl: string): {
  bytes: Uint8Array;
  docxType: 'png' | 'jpg' | 'gif';
} | null {
  const match = dataUrl.match(
    /^data:image\/(png|jpeg|jpg|gif);base64,([A-Za-z0-9+/=\s]+)$/i
  );
  if (!match) return null;
  const rawType = match[1].toLowerCase();
  const docxType: 'png' | 'jpg' | 'gif' =
    rawType === 'jpeg' || rawType === 'jpg'
      ? 'jpg'
      : rawType === 'gif'
        ? 'gif'
        : 'png';
  const binary = atob(match[2].replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { bytes, docxType };
}

type ParagraphInlineChild = TextRun | ExternalHyperlink;

function collectInlineChildren(
  node: Node,
  inherited: InlineStyle = {}
): ParagraphInlineChild[] {
  const children: ParagraphInlineChild[] = [];

  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (text.length > 0) {
      children.push(
        new TextRun({
          text,
          bold: inherited.bold,
          italics: inherited.italics,
          underline: inherited.underline
            ? { type: UnderlineType.SINGLE }
            : undefined,
          strike: inherited.strike,
          color: inherited.colorHex,
          shading: inherited.highlightHex
            ? {
                type: ShadingType.CLEAR,
                fill: inherited.highlightHex,
                color: 'auto',
              }
            : undefined,
        })
      );
    }
    return children;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return children;
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') {
    children.push(new TextRun({ break: 1 }));
    return children;
  }

  const ownColor =
    cssColorToHex6(el.style?.color) ||
    cssColorToHex6(el.getAttribute('color'));
  const ownHighlight =
    cssColorToHex6(el.style?.backgroundColor) ||
    (tag === 'mark' ? 'FEF08A' : undefined);

  const nextStyle: InlineStyle = {
    bold: inherited.bold || tag === 'strong' || tag === 'b',
    italics: inherited.italics || tag === 'em' || tag === 'i',
    underline: inherited.underline || tag === 'u',
    strike:
      inherited.strike || tag === 's' || tag === 'del' || tag === 'strike',
    colorHex: ownColor ?? inherited.colorHex,
    highlightHex: ownHighlight ?? inherited.highlightHex,
  };

  if (tag === 'a') {
    const href = (el.getAttribute('href') || '').trim();
    const linkText = el.textContent ?? '';
    if (/^(?:https?|mailto):/i.test(href) && linkText.trim()) {
      children.push(
        new ExternalHyperlink({
          link: href,
          children: [
            new TextRun({
              text: linkText,
              style: 'Hyperlink',
              color: ownColor ?? '1D4ED8',
              underline: { type: UnderlineType.SINGLE },
              bold: nextStyle.bold,
              italics: nextStyle.italics,
            }),
          ],
        })
      );
      return children;
    }
  }

  for (const child of Array.from(el.childNodes)) {
    children.push(...collectInlineChildren(child, nextStyle));
  }

  return children;
}

function resolveAlignment(
  el: HTMLElement
): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const alignAttr = (
    el.style?.textAlign ||
    el.getAttribute('align') ||
    el.dataset.align ||
    ''
  ).toLowerCase();
  if (alignAttr === 'center') return AlignmentType.CENTER;
  if (alignAttr === 'right') return AlignmentType.RIGHT;
  if (alignAttr === 'justify') return AlignmentType.JUSTIFIED;
  if (alignAttr === 'left') return AlignmentType.LEFT;
  return undefined;
}

function buildImageParagraph(
  imgEl: HTMLImageElement,
  alignment?: (typeof AlignmentType)[keyof typeof AlignmentType]
): Paragraph | null {
  const src = imgEl.getAttribute('src') || '';
  const decoded = base64DataUrlToBytes(src);
  if (!decoded) return null;

  const attrW = Number(imgEl.getAttribute('width') || imgEl.dataset.width || 0);
  const attrH = Number(
    imgEl.getAttribute('height') || imgEl.dataset.height || 0
  );
  const width = Math.min(540, Math.max(80, attrW || 420));
  const height = Math.min(680, Math.max(60, attrH || 260));

  return new Paragraph({
    alignment,
    children: [
      new ImageRun({
        data: decoded.bytes,
        transformation: { width, height },
        type: decoded.docxType,
      }),
    ],
  });
}

function htmlToDocxChildren(sanitizedHtml: string): (Paragraph | Table)[] {
  const parser = new DOMParser();
  const parsed = parser.parseFromString(sanitizedHtml, 'text/html');
  const blocks: (Paragraph | Table)[] = [];

  function processElement(node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').trim();
      if (text) {
        blocks.push(new Paragraph({ children: [new TextRun({ text })] }));
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const alignment = resolveAlignment(el);

    if (tag === 'img') {
      const imgPara = buildImageParagraph(el as HTMLImageElement, alignment);
      if (imgPara) blocks.push(imgPara);
      return;
    }

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      const headingMap: Record<
        string,
        (typeof HeadingLevel)[keyof typeof HeadingLevel]
      > = {
        h1: HeadingLevel.HEADING_1,
        h2: HeadingLevel.HEADING_2,
        h3: HeadingLevel.HEADING_3,
        h4: HeadingLevel.HEADING_4,
      };
      const runs = collectInlineChildren(el);
      blocks.push(
        new Paragraph({
          heading: headingMap[tag],
          alignment,
          children: runs.length > 0 ? runs : [new TextRun('')],
        })
      );
      return;
    }

    if (tag === 'ul' || tag === 'ol') {
      const listItems = Array.from(el.children).filter(
        (child) => child.tagName.toLowerCase() === 'li'
      );
      listItems.forEach((li, index) => {
        const runs = collectInlineChildren(li);
        if (tag === 'ul') {
          blocks.push(
            new Paragraph({
              bullet: { level: 0 },
              children: runs.length > 0 ? runs : [new TextRun('')],
            })
          );
        } else {
          blocks.push(
            new Paragraph({
              children: [
                new TextRun({ text: `${index + 1}. `, bold: false }),
                ...(runs.length > 0 ? runs : [new TextRun('')]),
              ],
              indent: { left: 360 },
            })
          );
        }
      });
      return;
    }

    if (tag === 'table') {
      const trs = Array.from(el.querySelectorAll('tr'));
      if (trs.length > 0) {
        const rows = trs.map((tr) => {
          const cells = Array.from(tr.children).filter((c) => {
            const ct = c.tagName.toLowerCase();
            return ct === 'td' || ct === 'th';
          });
          return new TableRow({
            children:
              cells.length > 0
                ? cells.map(
                    (cell) =>
                      new TableCell({
                        shading:
                          cell.tagName.toLowerCase() === 'th'
                            ? {
                                type: ShadingType.CLEAR,
                                fill: 'F1F5F9',
                                color: 'auto',
                              }
                            : undefined,
                        children: [
                          new Paragraph({
                            children: collectInlineChildren(cell, {
                              bold: cell.tagName.toLowerCase() === 'th',
                            }),
                          }),
                        ],
                      })
                  )
                : [new TableCell({ children: [new Paragraph('')] })],
          });
        });

        blocks.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows,
          })
        );
      }
      return;
    }

    if (tag === 'hr') {
      blocks.push(
        new Paragraph({
          thematicBreak: true,
        })
      );
      return;
    }

    if (tag === 'blockquote') {
      const runs = collectInlineChildren(el, { italics: true, colorHex: '475569' });
      blocks.push(
        new Paragraph({
          indent: { left: 720 },
          children: runs.length > 0 ? runs : [new TextRun('')],
        })
      );
      return;
    }

    if (tag === 'p' || tag === 'div' || tag === 'figure') {
      const hasBlockChild = Array.from(el.children).some((child) =>
        [
          'p',
          'div',
          'h1',
          'h2',
          'h3',
          'h4',
          'ul',
          'ol',
          'table',
          'blockquote',
          'img',
          'hr',
        ].includes(child.tagName.toLowerCase())
      );
      if (hasBlockChild) {
        Array.from(el.childNodes).forEach(processElement);
        return;
      }

      const runs = collectInlineChildren(el);
      blocks.push(
        new Paragraph({
          alignment,
          children: runs.length > 0 ? runs : [new TextRun('')],
        })
      );
      return;
    }

    const runs = collectInlineChildren(el);
    if (runs.length > 0) {
      blocks.push(new Paragraph({ children: runs }));
    }
  }

  Array.from(parsed.body.childNodes).forEach(processElement);

  if (blocks.length === 0) {
    blocks.push(new Paragraph({ children: [new TextRun('')] }));
  }

  return blocks;
}

function toWinAnsiSafe(text: string): string {
  return text.replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

function wrapPdfLines(
  text: string,
  font: Awaited<ReturnType<PDFDocument['embedFont']>>,
  fontSize: number,
  maxWidth: number
): string[] {
  const safe = toWinAnsiSafe(text).replace(/\s+/g, ' ').trim();
  if (!safe) return [''];
  const words = safe.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function exportHtmlToPdfBytes(sanitizedHtml: string): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const italicFont = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const marginX = 54;
  const marginTop = 58;
  const marginBottom = 56;
  const contentWidth = pageWidth - marginX * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - marginTop;

  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight < marginBottom) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - marginTop;
    }
  };

  const drawTextBlock = (
    text: string,
    opts: {
      size: number;
      bold?: boolean;
      italic?: boolean;
      indent?: number;
      spaceAfter?: number;
      color?: ReturnType<typeof rgb>;
      quoteBar?: boolean;
    }
  ) => {
    const font = opts.bold ? boldFont : opts.italic ? italicFont : regularFont;
    const indent = opts.indent ?? 0;
    const lineHeight = opts.size * 1.44;
    const lines = wrapPdfLines(text, font, opts.size, contentWidth - indent);
    const startY = cursorY;
    for (const line of lines) {
      ensureSpace(lineHeight);
      if (line) {
        page.drawText(line, {
          x: marginX + indent,
          y: cursorY - opts.size,
          size: opts.size,
          font,
          color: opts.color ?? rgb(0.1, 0.13, 0.18),
        });
      }
      cursorY -= lineHeight;
    }
    if (opts.quoteBar && startY > cursorY) {
      page.drawRectangle({
        x: marginX + indent - 10,
        y: cursorY + 4,
        width: 2.5,
        height: Math.max(10, startY - cursorY - 4),
        color: rgb(0.58, 0.64, 0.72),
      });
    }
    cursorY -= opts.spaceAfter ?? 6;
  };

  const parser = new DOMParser();
  const parsed = parser.parseFromString(sanitizedHtml, 'text/html');

  const walkNode = async (node: Node): Promise<void> => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').trim();
      if (text) drawTextBlock(text, { size: 11, spaceAfter: 6 });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'img') {
      const src = el.getAttribute('src') || '';
      const decoded = base64DataUrlToBytes(src);
      if (decoded && (decoded.docxType === 'png' || decoded.docxType === 'jpg')) {
        try {
          const embedded =
            decoded.docxType === 'png'
              ? await pdfDoc.embedPng(decoded.bytes)
              : await pdfDoc.embedJpg(decoded.bytes);
          const scale = Math.min(
            1,
            contentWidth / embedded.width,
            340 / embedded.height
          );
          const drawW = embedded.width * scale;
          const drawH = embedded.height * scale;
          ensureSpace(drawH + 12);
          page.drawImage(embedded, {
            x: marginX,
            y: cursorY - drawH,
            width: drawW,
            height: drawH,
          });
          cursorY -= drawH + 12;
        } catch {
          // Skip incompatible image
        }
      }
      return;
    }

    if (tag === 'h1') {
      drawTextBlock(el.textContent ?? '', {
        size: 20,
        bold: true,
        spaceAfter: 10,
      });
      return;
    }
    if (tag === 'h2') {
      drawTextBlock(el.textContent ?? '', {
        size: 16,
        bold: true,
        spaceAfter: 8,
      });
      return;
    }
    if (tag === 'h3' || tag === 'h4') {
      drawTextBlock(el.textContent ?? '', {
        size: 13,
        bold: true,
        spaceAfter: 6,
      });
      return;
    }
    if (tag === 'blockquote') {
      drawTextBlock(el.textContent ?? '', {
        size: 11,
        italic: true,
        indent: 18,
        spaceAfter: 8,
        color: rgb(0.3, 0.35, 0.42),
        quoteBar: true,
      });
      return;
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(el.children).filter(
        (c) => c.tagName.toLowerCase() === 'li'
      );
      items.forEach((li, idx) => {
        const prefix = tag === 'ul' ? '• ' : `${idx + 1}. `;
        drawTextBlock(`${prefix}${li.textContent ?? ''}`, {
          size: 11,
          indent: 14,
          spaceAfter: 4,
        });
      });
      cursorY -= 4;
      return;
    }
    if (tag === 'table') {
      const rows = Array.from(el.querySelectorAll('tr'));
      const maxCols = Math.max(
        1,
        ...rows.map((tr) => tr.children.length)
      );
      const colW = contentWidth / maxCols;

      for (const tr of rows) {
        const cells = Array.from(tr.children);
        const isHeader = cells.some((c) => c.tagName.toLowerCase() === 'th');
        const cellFont = isHeader ? boldFont : regularFont;
        const wrappedCells = cells.map((c) =>
          wrapPdfLines((c.textContent ?? '').trim(), cellFont, 9.5, colW - 10)
        );
        const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
        const rowH = maxLines * 13 + 8;
        ensureSpace(rowH);

        for (let c = 0; c < maxCols; c++) {
          const x = marginX + c * colW;
          const y = cursorY - rowH;
          if (isHeader) {
            page.drawRectangle({
              x,
              y,
              width: colW,
              height: rowH,
              color: rgb(0.95, 0.96, 0.98),
              borderColor: rgb(0.8, 0.84, 0.88),
              borderWidth: 0.6,
            });
          } else {
            page.drawRectangle({
              x,
              y,
              width: colW,
              height: rowH,
              borderColor: rgb(0.82, 0.85, 0.9),
              borderWidth: 0.5,
            });
          }
          const lines = wrappedCells[c] ?? [''];
          lines.forEach((line, lIdx) => {
            if (line) {
              page.drawText(line, {
                x: x + 5,
                y: cursorY - 12 - lIdx * 13,
                size: 9.5,
                font: cellFont,
                color: rgb(0.1, 0.13, 0.18),
              });
            }
          });
        }
        cursorY -= rowH;
      }
      cursorY -= 10;
      return;
    }
    if (tag === 'hr') {
      ensureSpace(14);
      page.drawLine({
        start: { x: marginX, y: cursorY - 6 },
        end: { x: pageWidth - marginX, y: cursorY - 6 },
        thickness: 0.8,
        color: rgb(0.75, 0.78, 0.82),
      });
      cursorY -= 16;
      return;
    }

    const hasBlocks = Array.from(el.children).some((c) =>
      [
        'p',
        'div',
        'h1',
        'h2',
        'h3',
        'h4',
        'ul',
        'ol',
        'table',
        'hr',
        'img',
        'blockquote',
      ].includes(c.tagName.toLowerCase())
    );
    if (hasBlocks) {
      for (const child of Array.from(el.childNodes)) {
        await walkNode(child);
      }
      return;
    }

    const text = (el.textContent ?? '').trim();
    if (text) {
      const hasOnlyBold =
        el.querySelector('strong,b') !== null &&
        el.textContent?.trim() ===
          (el.querySelector('strong,b')?.textContent ?? '').trim();
      const hasOnlyItalic =
        el.querySelector('em,i') !== null &&
        el.textContent?.trim() ===
          (el.querySelector('em,i')?.textContent ?? '').trim();
      drawTextBlock(text, {
        size: 11,
        bold: hasOnlyBold,
        italic: hasOnlyItalic,
        spaceAfter: 6,
      });
    }
  };

  for (const child of Array.from(parsed.body.childNodes)) {
    await walkNode(child);
  }

  // Subtle footer page numbers
  const allPages = pdfDoc.getPages();
  allPages.forEach((p, idx) => {
    const label = `${idx + 1} / ${allPages.length}`;
    const w = regularFont.widthOfTextAtSize(label, 8.5);
    p.drawText(label, {
      x: pageWidth - marginX - w,
      y: 26,
      size: 8.5,
      font: regularFont,
      color: rgb(0.45, 0.5, 0.56),
    });
  });

  return await pdfDoc.save();
}

async function rasterImageFileToPngOrJpgDataUrl(
  file: File
): Promise<{ dataUrl: string; width: number; height: number }> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao decodificar imagem.'));
      el.src = bitmapUrl;
    });

    const maxW = 520;
    const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
    const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível.');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const mime =
      file.type === 'image/jpeg' || file.type === 'image/jpg'
        ? 'image/jpeg'
        : 'image/png';
    const dataUrl = canvas.toDataURL(mime, 0.9);
    return { dataUrl, width: targetW, height: targetH };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const DocxEditor = forwardRef<EditorHandle, BaseEditorProps>(
  function DocxEditor(
    { entry, onDirtyChange, onError, onSaveCompanionFile },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const savedSelectionRef = useRef<Range | null>(null);

    const [loading, setLoading] = useState(true);
    const [exportingPdf, setExportingPdf] = useState(false);
    const [wordCount, setWordCount] = useState(0);
    const [charCount, setCharCount] = useState(0);
    const [paragraphCount, setParagraphCount] = useState(0);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [outline, setOutline] = useState<OutlineItem[]>([]);

    // Pro Studio UI controls
    const [showOutline, setShowOutline] = useState(true);
    const [focusMode, setFocusMode] = useState(false);
    const [zoomPct, setZoomPct] = useState<(typeof ZOOM_LEVELS)[number]>(100);
    const [showFindBar, setShowFindBar] = useState(false);
    const [findQuery, setFindQuery] = useState('');
    const [replaceQuery, setReplaceQuery] = useState('');
    const [findCount, setFindCount] = useState(0);
    const [activePopover, setActivePopover] = useState<
      null | 'color' | 'highlight' | 'link' | 'table' | 'export'
    >(null);
    const [linkUrl, setLinkUrl] = useState('https://');
    const [linkLabel, setLinkLabel] = useState('');
    const [inTable, setInTable] = useState(false);

    const updateDocumentStats = useCallback(() => {
      const root = editorRef.current;
      if (!root) return;
      const text = root.innerText ?? '';
      const trimmed = text.trim();
      setCharCount(text.length);
      setWordCount(trimmed ? trimmed.split(/\s+/).length : 0);

      const blocks = root.querySelectorAll('p, h1, h2, h3, h4, li, blockquote');
      setParagraphCount(blocks.length);

      const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4'));
      const nextOutline: OutlineItem[] = headings
        .map((h, idx) => {
          const level = Number(h.tagName.slice(1)) as 1 | 2 | 3 | 4;
          return {
            index: idx,
            level,
            text: (h.textContent ?? '').trim(),
          };
        })
        .filter((item) => item.text.length > 0);
      setOutline(nextOutline);
    }, []);

    useEffect(() => {
      let cancelled = false;
      async function loadDocx() {
        setLoading(true);
        setWarnings([]);
        try {
          const arrayBuffer = await readEntryAsArrayBuffer(entry);
          const result = await mammoth.convertToHtml({ arrayBuffer });
          if (cancelled) return;

          const cleanHtml = sanitizeDocxHtml(result.value || '<p></p>');
          if (editorRef.current) {
            editorRef.current.innerHTML = cleanHtml || '<p></p>';
          }
          setWarnings(
            result.messages
              .filter((m) => m.type === 'warning')
              .slice(0, 3)
              .map((m) => m.message)
          );
          onDirtyChange(false);
          updateDocumentStats();
        } catch (err) {
          if (!cancelled) {
            const msg =
              err instanceof Error
                ? `Não foi possível ler o arquivo .docx: ${err.message}`
                : 'Arquivo .docx corrompido ou em formato incompatível.';
            onError(msg);
          }
        } finally {
          if (!cancelled) {
            setLoading(false);
          }
        }
      }

      void loadDocx();
      return () => {
        cancelled = true;
      };
    }, [entry, onDirtyChange, onError, updateDocumentStats]);

    // Ctrl+F shortcut to open in-document find & replace
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          setShowFindBar(true);
        } else if (e.key === 'Escape') {
          setActivePopover(null);
          if (showFindBar) setShowFindBar(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [showFindBar]);

    // Compute live find matches whenever findQuery changes
    useEffect(() => {
      const root = editorRef.current;
      const q = findQuery.trim();
      if (!root || !q) {
        setFindCount(0);
        return;
      }
      const text = root.innerText ?? '';
      const re = new RegExp(escapeRegExp(q), 'gi');
      const matches = text.match(re);
      setFindCount(matches ? matches.length : 0);
    }, [findQuery, charCount]);

    const checkCursorContext = useCallback(() => {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) {
        setInTable(false);
        return;
      }
      const anchor = sel.anchorNode;
      const el =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement)
          : anchor?.parentElement;
      setInTable(Boolean(el?.closest('table')));
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload(): Promise<Blob> {
          const rawHtml = editorRef.current?.innerHTML ?? '<p></p>';
          const safeHtml = sanitizeDocxHtml(rawHtml);
          const children = htmlToDocxChildren(safeHtml);
          const doc = new Document({
            sections: [
              {
                children,
              },
            ],
          });
          return await Packer.toBlob(doc);
        },
      }),
      []
    );

    const execCommand = (command: string, value?: string) => {
      editorRef.current?.focus();
      document.execCommand(command, false, value);
      onDirtyChange(true);
      updateDocumentStats();
      checkCursorContext();
    };

    const setAlignment = (align: 'left' | 'center' | 'right' | 'justify') => {
      const cmdMap = {
        left: 'justifyLeft',
        center: 'justifyCenter',
        right: 'justifyRight',
        justify: 'justifyFull',
      };
      execCommand(cmdMap[align]);
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const block =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement).closest('p,h1,h2,h3,h4,div,blockquote')
          : anchor?.parentElement?.closest('p,h1,h2,h3,h4,div,blockquote');
      if (block && block !== editorRef.current) {
        block.setAttribute('data-align', align);
      }
    };

    const handleInsertTable = (rowsCount: number, colsCount: number) => {
      const headerCells = Array.from(
        { length: colsCount },
        (_, i) => `<th>Coluna ${i + 1}</th>`
      ).join('');
      const bodyRows = Array.from({ length: Math.max(1, rowsCount - 1) }, () => {
        const tds = Array.from(
          { length: colsCount },
          () => '<td>&nbsp;</td>'
        ).join('');
        return `<tr>${tds}</tr>`;
      }).join('');
      const html = `<table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table><p></p>`;
      execCommand('insertHTML', html);
      setActivePopover(null);
    };

    const handleAddTableRow = () => {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const el =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement)
          : anchor?.parentElement;
      const tr = el?.closest('tr');
      const table = el?.closest('table');
      if (!tr || !table) return;
      const colCount = Math.max(1, tr.children.length);
      const newTr = document.createElement('tr');
      for (let i = 0; i < colCount; i++) {
        const td = document.createElement('td');
        td.innerHTML = '&nbsp;';
        newTr.appendChild(td);
      }
      tr.parentNode?.insertBefore(newTr, tr.nextSibling);
      onDirtyChange(true);
      updateDocumentStats();
    };

    const handleAddTableColumn = () => {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const el =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement)
          : anchor?.parentElement;
      const table = el?.closest('table');
      if (!table) return;
      const rows = Array.from(table.querySelectorAll('tr'));
      rows.forEach((tr) => {
        const isHeaderRow =
          tr.parentElement?.tagName.toLowerCase() === 'thead' ||
          tr.querySelector('th') !== null;
        const cell = document.createElement(isHeaderRow ? 'th' : 'td');
        cell.textContent = isHeaderRow ? 'Nova coluna' : '';
        tr.appendChild(cell);
      });
      onDirtyChange(true);
      updateDocumentStats();
    };

    const openLinkPopover = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        savedSelectionRef.current = sel.getRangeAt(0).cloneRange();
        setLinkLabel(sel.toString());
      } else {
        savedSelectionRef.current = null;
        setLinkLabel('');
      }
      setLinkUrl('https://');
      setActivePopover((prev) => (prev === 'link' ? null : 'link'));
    };

    const confirmInsertLink = () => {
      const url = linkUrl.trim();
      if (!/^(?:https?|mailto):/i.test(url)) {
        onError('Informe uma URL válida começando com https://, http:// ou mailto:.');
        return;
      }
      editorRef.current?.focus();
      const sel = window.getSelection();
      if (savedSelectionRef.current && sel) {
        sel.removeAllRanges();
        sel.addRange(savedSelectionRef.current);
      }
      const label = (linkLabel.trim() || url)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const safeHref = url.replace(/"/g, '&quot;');
      execCommand(
        'insertHTML',
        `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${label}</a>`
      );
      setActivePopover(null);
    };

    const handleInsertImageFile = async (
      e: React.ChangeEvent<HTMLInputElement>
    ) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const { dataUrl, width, height } =
          await rasterImageFileToPngOrJpgDataUrl(file);
        const imgTag = `<p><img src="${dataUrl}" width="${width}" height="${height}" alt="${file.name.replace(/"/g, '')}" style="max-width:100%;height:auto;" /></p>`;
        execCommand('insertHTML', imgTag);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Não foi possível inserir imagem: ${err.message}`
            : 'Falha ao inserir imagem no documento.'
        );
      }
    };

    const replaceInEditorTextNodes = (replaceAll: boolean) => {
      const root = editorRef.current;
      const q = findQuery.trim();
      if (!root || !q) return;

      const re = new RegExp(escapeRegExp(q), replaceAll ? 'gi' : 'i');
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let replaced = 0;
      let node = walker.nextNode();
      while (node) {
        const val = node.nodeValue ?? '';
        if (re.test(val)) {
          re.lastIndex = 0;
          node.nodeValue = val.replace(re, () => {
            replaced++;
            return replaceQuery;
          });
          if (!replaceAll) break;
        }
        node = walker.nextNode();
      }
      if (replaced > 0) {
        onDirtyChange(true);
        updateDocumentStats();
      }
    };

    const scrollToHeading = (headingIndex: number) => {
      const root = editorRef.current;
      if (!root) return;
      const headings = root.querySelectorAll('h1, h2, h3, h4');
      const target = headings[headingIndex] as HTMLElement | undefined;
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };

    const handleExportPdf = async () => {
      if (exportingPdf) return;
      setExportingPdf(true);
      setActivePopover(null);
      try {
        const rawHtml = editorRef.current?.innerHTML ?? '<p></p>';
        const safeHtml = sanitizeDocxHtml(rawHtml);
        const pdfBytes = await exportHtmlToPdfBytes(safeHtml);
        const baseName = entry.name.replace(/\.docx$/i, '');
        const pdfFileName = `${baseName}.pdf`;
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(pdfFileName, pdfBytes, 'application/pdf');
        } else {
          downloadBlobAsFile(pdfBytes, pdfFileName, 'application/pdf');
        }
      } catch (err) {
        onError(
          err instanceof Error
            ? `Erro ao exportar PDF: ${err.message}`
            : 'Não foi possível exportar o documento como PDF.'
        );
      } finally {
        setExportingPdf(false);
      }
    };

    const handleExportHtmlOrTxt = async (format: 'html' | 'txt') => {
      setActivePopover(null);
      const baseName = entry.name.replace(/\.docx$/i, '');
      if (format === 'txt') {
        const text = editorRef.current?.innerText ?? '';
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(`${baseName}.txt`, blob, 'text/plain;charset=utf-8');
        } else {
          downloadBlobAsFile(blob, `${baseName}.txt`, 'text/plain;charset=utf-8');
        }
      } else {
        const bodyHtml = sanitizeDocxHtml(editorRef.current?.innerHTML ?? '<p></p>');
        const fullHtml = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${baseName}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:2rem auto;padding:0 1.5rem;line-height:1.6;color:#0f172a}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{border:1px solid #cbd5e1;padding:6px 10px;text-align:left}th{background:#f1f5f9}blockquote{border-left:3px solid #94a3b8;margin-left:0;padding-left:1rem;color:#475569}</style></head><body>${bodyHtml}</body></html>`;
        const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(`${baseName}.html`, blob, 'text/html;charset=utf-8');
        } else {
          downloadBlobAsFile(blob, `${baseName}.html`, 'text/html;charset=utf-8');
        }
      }
    };

    const readingMinutes = Math.max(1, Math.ceil(wordCount / 200));

    const toolbarBtnClass =
      'p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        {/* Top Toolbar */}
        <div className="relative flex items-center flex-wrap gap-1 px-3 py-1.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
          {!focusMode && (
            <>
              <button
                type="button"
                onClick={() => execCommand('undo')}
                className={toolbarBtnClass}
                title="Desfazer (Ctrl+Z)"
                aria-label="Desfazer"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('redo')}
                className={toolbarBtnClass}
                title="Refazer (Ctrl+Y)"
                aria-label="Refazer"
              >
                <Redo2 className="w-4 h-4" />
              </button>

              <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

              <button
                type="button"
                onClick={() => execCommand('formatBlock', 'P')}
                className={toolbarBtnClass}
                title="Parágrafo normal"
              >
                <Pilcrow className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('formatBlock', 'H1')}
                className={toolbarBtnClass}
                title="Título 1"
              >
                <Heading1 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('formatBlock', 'H2')}
                className={toolbarBtnClass}
                title="Título 2"
              >
                <Heading2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('formatBlock', 'H3')}
                className={toolbarBtnClass}
                title="Título 3"
              >
                <Heading3 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('formatBlock', 'BLOCKQUOTE')}
                className={toolbarBtnClass}
                title="Citação"
              >
                <Quote className="w-4 h-4" />
              </button>

              <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

              <button
                type="button"
                onClick={() => execCommand('bold')}
                className={toolbarBtnClass}
                title="Negrito (Ctrl+B)"
              >
                <Bold className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('italic')}
                className={toolbarBtnClass}
                title="Itálico (Ctrl+I)"
              >
                <Italic className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('underline')}
                className={toolbarBtnClass}
                title="Sublinhado (Ctrl+U)"
              >
                <Underline className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('strikeThrough')}
                className={toolbarBtnClass}
                title="Tachado"
              >
                <Strikethrough className="w-4 h-4" />
              </button>

              {/* Text Color Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setActivePopover((p) => (p === 'color' ? null : 'color'))
                  }
                  className={toolbarBtnClass}
                  title="Cor do texto"
                >
                  <Palette className="w-4 h-4" />
                </button>
                {activePopover === 'color' && (
                  <div className="absolute left-0 top-full mt-1 z-30 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg flex items-center gap-1.5">
                    {TEXT_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        title={c.label}
                        onClick={() => {
                          execCommand('foreColor', c.value);
                          setActivePopover(null);
                        }}
                        className="w-5 h-5 rounded-full border border-slate-300 dark:border-slate-600 hover:scale-110 transition-transform"
                        style={{ backgroundColor: c.value }}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* Highlight Color Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setActivePopover((p) =>
                      p === 'highlight' ? null : 'highlight'
                    )
                  }
                  className={toolbarBtnClass}
                  title="Realçar texto (marca-texto)"
                >
                  <Highlighter className="w-4 h-4" />
                </button>
                {activePopover === 'highlight' && (
                  <div className="absolute left-0 top-full mt-1 z-30 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg flex items-center gap-1.5">
                    {HIGHLIGHT_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        title={c.label}
                        onClick={() => {
                          execCommand('hiliteColor', c.value);
                          setActivePopover(null);
                        }}
                        className="w-5 h-5 rounded border border-slate-300 dark:border-slate-600 hover:scale-110 transition-transform flex items-center justify-center text-[10px]"
                        style={{
                          backgroundColor:
                            c.value === 'transparent' ? '#ffffff' : c.value,
                        }}
                      >
                        {c.value === 'transparent' ? '×' : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

              <button
                type="button"
                onClick={() => execCommand('insertUnorderedList')}
                className={toolbarBtnClass}
                title="Lista com marcadores"
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('insertOrderedList')}
                className={toolbarBtnClass}
                title="Lista numerada"
              >
                <ListOrdered className="w-4 h-4" />
              </button>

              <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

              <button
                type="button"
                onClick={() => setAlignment('left')}
                className={toolbarBtnClass}
                title="Alinhar à esquerda"
              >
                <AlignLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setAlignment('center')}
                className={toolbarBtnClass}
                title="Centralizar"
              >
                <AlignCenter className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setAlignment('right')}
                className={toolbarBtnClass}
                title="Alinhar à direita"
              >
                <AlignRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setAlignment('justify')}
                className={toolbarBtnClass}
                title="Justificar"
              >
                <AlignJustify className="w-4 h-4" />
              </button>

              <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-0.5" />

              {/* Insert Table Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setActivePopover((p) => (p === 'table' ? null : 'table'))
                  }
                  className={toolbarBtnClass}
                  title="Inserir tabela"
                >
                  <Table2 className="w-4 h-4" />
                </button>
                {activePopover === 'table' && (
                  <div className="absolute left-0 top-full mt-1 z-30 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg w-44 space-y-1 text-xs">
                    <p className="px-1.5 py-0.5 font-medium text-slate-500 dark:text-slate-400">
                      Inserir tabela
                    </p>
                    {[
                      { r: 2, c: 2, label: 'Tabela 2 × 2' },
                      { r: 3, c: 3, label: 'Tabela 3 × 3' },
                      { r: 4, c: 4, label: 'Tabela 4 × 4' },
                      { r: 5, c: 3, label: 'Tabela 5 × 3' },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => handleInsertTable(opt.r, opt.c)}
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {inTable && (
                <>
                  <button
                    type="button"
                    onClick={handleAddTableRow}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                    title="Adicionar linha abaixo na tabela atual"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Linha</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddTableColumn}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                    title="Adicionar coluna à direita na tabela atual"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Coluna</span>
                  </button>
                </>
              )}

              {/* Link Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={openLinkPopover}
                  className={toolbarBtnClass}
                  title="Inserir link"
                >
                  <Link2 className="w-4 h-4" />
                </button>
                {activePopover === 'link' && (
                  <div className="absolute left-0 top-full mt-1 z-30 p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg w-72 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">
                        Inserir link
                      </span>
                      <button
                        type="button"
                        onClick={() => setActivePopover(null)}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={linkLabel}
                      onChange={(e) => setLinkLabel(e.target.value)}
                      placeholder="Texto do link"
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="url"
                      value={linkUrl}
                      onChange={(e) => setLinkUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') confirmInsertLink();
                      }}
                      placeholder="https://exemplo.com"
                      className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono"
                    />
                    <button
                      type="button"
                      onClick={confirmInsertLink}
                      className="w-full py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium"
                    >
                      Aplicar link
                    </button>
                  </div>
                )}
              </div>

              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => void handleInsertImageFile(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className={toolbarBtnClass}
                title="Inserir imagem local no documento"
              >
                <ImagePlus className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => execCommand('insertHorizontalRule')}
                className={toolbarBtnClass}
                title="Inserir separador"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execCommand('removeFormat')}
                className={toolbarBtnClass}
                title="Limpar formatação"
              >
                <RemoveFormatting className="w-4 h-4" />
              </button>
            </>
          )}

          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowOutline((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors ${
                showOutline
                  ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Mostrar/ocultar sumário de títulos"
            >
              <ListTree className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sumário</span>
            </button>

            <button
              type="button"
              onClick={() => setShowFindBar((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors ${
                showFindBar
                  ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Localizar e substituir (Ctrl+F)"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Localizar</span>
            </button>

            <button
              type="button"
              onClick={() => setFocusMode((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors ${
                focusMode
                  ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Alternar modo leitura sem distrações"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="hidden md:inline">
                {focusMode ? 'Editar' : 'Foco'}
              </span>
            </button>

            <select
              value={zoomPct}
              onChange={(e) =>
                setZoomPct(Number(e.target.value) as (typeof ZOOM_LEVELS)[number])
              }
              aria-label="Zoom do documento"
              className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 tabular-nums"
            >
              {ZOOM_LEVELS.map((z) => (
                <option key={z} value={z}>
                  {z}%
                </option>
              ))}
            </select>

            {/* Export dropdown */}
            <div className="relative">
              <button
                type="button"
                disabled={loading || exportingPdf}
                onClick={() =>
                  setActivePopover((p) => (p === 'export' ? null : 'export'))
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                )}
                <span>Exportar</span>
              </button>
              {activePopover === 'export' && (
                <div className="absolute right-0 top-full mt-1 z-30 w-48 p-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg text-xs space-y-0.5">
                  <button
                    type="button"
                    onClick={() => void handleExportPdf()}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <FileDown className="w-3.5 h-3.5 text-red-600" />
                    <span>PDF (A4 paginado)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportHtmlOrTxt('html')}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-blue-600" />
                    <span>Página Web (.html)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportHtmlOrTxt('txt')}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-500" />
                    <span>Texto puro (.txt)</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Find & Replace Bar */}
        {showFindBar && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-2 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                placeholder="Localizar no documento..."
                autoFocus
                className="w-48 pl-8 pr-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <span className="text-slate-500 dark:text-slate-400 tabular-nums min-w-[78px]">
              {findQuery.trim()
                ? `${findCount} ocorrência${findCount === 1 ? '' : 's'}`
                : 'Digite para buscar'}
            </span>
            <div className="relative">
              <Replace className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                placeholder="Substituir por..."
                className="w-44 pl-8 pr-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              disabled={findCount === 0}
              onClick={() => replaceInEditorTextNodes(false)}
              className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
            >
              Substituir 1ª
            </button>
            <button
              type="button"
              disabled={findCount === 0}
              onClick={() => replaceInEditorTextNodes(true)}
              className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-40"
            >
              Substituir todas
            </button>
            <button
              type="button"
              onClick={() => setShowFindBar(false)}
              className="ml-auto p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Fechar busca"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {warnings.length > 0 && (
          <div className="px-4 py-1.5 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200/80 dark:border-amber-900/60 shrink-0">
            Aviso de conversão Mammoth: {warnings.join(' · ')}
          </div>
        )}

        {/* Main Workspace: Outline + Paper Canvas */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {showOutline && !loading && (
            <aside className="hidden lg:flex flex-col w-56 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 overflow-y-auto p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2 px-1">
                Sumário ({outline.length})
              </div>
              {outline.length === 0 ? (
                <p className="text-xs text-slate-400 px-1 leading-relaxed">
                  Use H1, H2 ou H3 para gerar a navegação automática do documento.
                </p>
              ) : (
                <nav className="space-y-0.5">
                  {outline.map((item) => (
                    <button
                      key={`${item.index}-${item.text}`}
                      type="button"
                      onClick={() => scrollToHeading(item.index)}
                      className="w-full text-left py-1.5 px-2 rounded-md text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white truncate transition-colors"
                      style={{ paddingLeft: `${(item.level - 1) * 10 + 8}px` }}
                      title={item.text}
                    >
                      {item.text}
                    </button>
                  ))}
                </nav>
              )}
            </aside>
          )}

          {/* Document paper canvas */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
            <div
              className="mx-auto min-h-[calc(100%-1rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-8 sm:px-14 py-10 transition-all"
              style={{
                maxWidth: `${Math.round((820 * zoomPct) / 100)}px`,
                fontSize: `${zoomPct}%`,
              }}
            >
              {loading ? (
                <div className="flex flex-col items-center justify-center py-24 gap-2 text-sm text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                  <span>Carregando documento Word...</span>
                </div>
              ) : null}

              <div
                ref={editorRef}
                contentEditable={!loading}
                suppressContentEditableWarning
                onKeyUp={checkCursorContext}
                onMouseUp={checkCursorContext}
                onInput={() => {
                  onDirtyChange(true);
                  updateDocumentStats();
                }}
                className={`ld-prose text-slate-900 dark:text-slate-100 outline-none min-h-[520px] ${
                  loading ? 'hidden' : 'block'
                }`}
                aria-label="Editor de documento Word"
              />
            </div>
          </div>
        </div>

        {/* Compact Status Bar */}
        <div className="flex items-center justify-between px-4 py-1.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
          <div className="flex items-center gap-3">
            <span>{wordCount} palavras</span>
            <span aria-hidden="true">·</span>
            <span>{charCount} caracteres</span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">{paragraphCount} blocos</span>
          </div>
          <div className="flex items-center gap-3">
            <span>~{readingMinutes} min de leitura</span>
            <span className="hidden sm:inline text-slate-400">Ctrl+F buscar · Ctrl+S salvar</span>
          </div>
        </div>
      </div>
    );
  }
);
