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
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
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
  AlignLeft,
  AlignRight,
  Bold,
  FileDown,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Loader2,
  Minus,
  Pilcrow,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
} from '../../services/fileSystem';
import { sanitizeHtmlContent } from '../../utils/fileHelpers';
import type { BaseEditorProps, EditorHandle } from './types';

interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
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

function collectTextRuns(node: Node, inherited: InlineStyle = {}): TextRun[] {
  const runs: TextRun[] = [];

  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (text.length > 0) {
      runs.push(
        new TextRun({
          text,
          bold: inherited.bold,
          italics: inherited.italics,
          underline: inherited.underline
            ? { type: UnderlineType.SINGLE }
            : undefined,
          strike: inherited.strike,
        })
      );
    }
    return runs;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return runs;
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') {
    runs.push(new TextRun({ break: 1 }));
    return runs;
  }

  const nextStyle: InlineStyle = {
    bold: inherited.bold || tag === 'strong' || tag === 'b',
    italics: inherited.italics || tag === 'em' || tag === 'i',
    underline: inherited.underline || tag === 'u',
    strike:
      inherited.strike || tag === 's' || tag === 'del' || tag === 'strike',
  };

  for (const child of Array.from(el.childNodes)) {
    runs.push(...collectTextRuns(child, nextStyle));
  }

  return runs;
}

function resolveAlignment(
  el: HTMLElement
): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const alignAttr = (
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
      const runs = collectTextRuns(el);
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
        const runs = collectTextRuns(li);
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
                        children: [
                          new Paragraph({
                            children: collectTextRuns(cell, {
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
      const runs = collectTextRuns(el, { italics: true });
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
        ].includes(child.tagName.toLowerCase())
      );
      if (hasBlockChild) {
        Array.from(el.childNodes).forEach(processElement);
        return;
      }

      const runs = collectTextRuns(el);
      blocks.push(
        new Paragraph({
          alignment,
          children: runs.length > 0 ? runs : [new TextRun('')],
        })
      );
      return;
    }

    const runs = collectTextRuns(el);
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

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const marginX = 54;
  const marginTop = 58;
  const marginBottom = 54;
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
      indent?: number;
      spaceAfter?: number;
      color?: ReturnType<typeof rgb>;
    }
  ) => {
    const font = opts.bold ? boldFont : regularFont;
    const indent = opts.indent ?? 0;
    const lineHeight = opts.size * 1.42;
    const lines = wrapPdfLines(text, font, opts.size, contentWidth - indent);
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
      for (const tr of rows) {
        const cells = Array.from(tr.children).map((c) =>
          (c.textContent ?? '').trim()
        );
        const isHeader = Array.from(tr.children).some(
          (c) => c.tagName.toLowerCase() === 'th'
        );
        drawTextBlock(cells.join('  |  '), {
          size: 10,
          bold: isHeader,
          indent: 4,
          spaceAfter: 4,
        });
      }
      cursorY -= 6;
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
      drawTextBlock(text, { size: 11, spaceAfter: 6 });
    }
  };

  for (const child of Array.from(parsed.body.childNodes)) {
    await walkNode(child);
  }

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

export const DocxEditor = forwardRef<EditorHandle, BaseEditorProps>(
  function DocxEditor(
    { entry, onDirtyChange, onError, onSaveCompanionFile },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const [loading, setLoading] = useState(true);
    const [exportingPdf, setExportingPdf] = useState(false);
    const [wordCount, setWordCount] = useState(0);
    const [charCount, setCharCount] = useState(0);
    const [warnings, setWarnings] = useState<string[]>([]);

    const updateCounts = useCallback(() => {
      const text = editorRef.current?.innerText ?? '';
      const trimmed = text.trim();
      setCharCount(text.length);
      setWordCount(trimmed ? trimmed.split(/\s+/).length : 0);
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

          const cleanHtml = sanitizeHtmlContent(result.value || '<p></p>');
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
          updateCounts();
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
    }, [entry, onDirtyChange, onError, updateCounts]);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload(): Promise<Blob> {
          const rawHtml = editorRef.current?.innerHTML ?? '<p></p>';
          const safeHtml = sanitizeHtmlContent(rawHtml);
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
      updateCounts();
    };

    const setAlignment = (align: 'left' | 'center' | 'right') => {
      const cmdMap = {
        left: 'justifyLeft',
        center: 'justifyCenter',
        right: 'justifyRight',
      };
      execCommand(cmdMap[align]);
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const block =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement).closest('p,h1,h2,h3,div')
          : anchor?.parentElement?.closest('p,h1,h2,h3,div');
      if (block && block !== editorRef.current) {
        block.setAttribute('data-align', align);
      }
    };

    const handleInsertTable = () => {
      const html =
        '<table><thead><tr><th>Coluna 1</th><th>Coluna 2</th><th>Coluna 3</th></tr></thead><tbody><tr><td>Dado 1</td><td>Dado 2</td><td>Dado 3</td></tr><tr><td>Dado 4</td><td>Dado 5</td><td>Dado 6</td></tr></tbody></table><p></p>';
      execCommand('insertHTML', html);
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

    const handleExportPdf = async () => {
      if (exportingPdf) return;
      setExportingPdf(true);
      try {
        const rawHtml = editorRef.current?.innerHTML ?? '<p></p>';
        const safeHtml = sanitizeHtmlContent(rawHtml);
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

    const readingMinutes = Math.max(1, Math.ceil(wordCount / 200));

    const toolbarBtnClass =
      'p-2 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

    return (
      <div className="flex flex-col h-full bg-slate-100 dark:bg-slate-950">
        {/* Rich text toolbar */}
        <div className="flex items-center flex-wrap gap-1 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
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

          <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

          <button
            type="button"
            onClick={() => execCommand('formatBlock', 'P')}
            className={toolbarBtnClass}
            title="Parágrafo normal"
            aria-label="Parágrafo"
          >
            <Pilcrow className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execCommand('formatBlock', 'H1')}
            className={toolbarBtnClass}
            title="Título 1"
            aria-label="Título 1"
          >
            <Heading1 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execCommand('formatBlock', 'H2')}
            className={toolbarBtnClass}
            title="Título 2"
            aria-label="Título 2"
          >
            <Heading2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execCommand('formatBlock', 'H3')}
            className={toolbarBtnClass}
            title="Título 3"
            aria-label="Título 3"
          >
            <Heading3 className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

          <button
            type="button"
            onClick={() => execCommand('bold')}
            className={toolbarBtnClass}
            title="Negrito (Ctrl+B)"
            aria-label="Negrito"
          >
            <Bold className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execCommand('italic')}
            className={toolbarBtnClass}
            title="Itálico (Ctrl+I)"
            aria-label="Itálico"
          >
            <Italic className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execCommand('underline')}
            className={toolbarBtnClass}
            title="Sublinhado (Ctrl+U)"
            aria-label="Sublinhado"
          >
            <Underline className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execCommand('strikeThrough')}
            className={toolbarBtnClass}
            title="Tachado"
            aria-label="Tachado"
          >
            <Strikethrough className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

          <button
            type="button"
            onClick={() => execCommand('insertUnorderedList')}
            className={toolbarBtnClass}
            title="Lista com marcadores"
            aria-label="Lista com marcadores"
          >
            <List className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execCommand('insertOrderedList')}
            className={toolbarBtnClass}
            title="Lista numerada"
            aria-label="Lista numerada"
          >
            <ListOrdered className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

          <button
            type="button"
            onClick={() => setAlignment('left')}
            className={toolbarBtnClass}
            title="Alinhar à esquerda"
            aria-label="Alinhar à esquerda"
          >
            <AlignLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setAlignment('center')}
            className={toolbarBtnClass}
            title="Centralizar"
            aria-label="Centralizar"
          >
            <AlignCenter className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setAlignment('right')}
            className={toolbarBtnClass}
            title="Alinhar à direita"
            aria-label="Alinhar à direita"
          >
            <AlignRight className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

          <button
            type="button"
            onClick={handleInsertTable}
            className={toolbarBtnClass}
            title="Inserir tabela 3×3"
            aria-label="Inserir tabela"
          >
            <Table2 className="w-4 h-4" />
          </button>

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
            aria-label="Inserir imagem"
          >
            <ImagePlus className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => execCommand('insertHorizontalRule')}
            className={toolbarBtnClass}
            title="Inserir separador"
            aria-label="Inserir separador"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => execCommand('removeFormat')}
            className={toolbarBtnClass}
            title="Limpar formatação"
            aria-label="Limpar formatação"
          >
            <RemoveFormatting className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />

          <button
            type="button"
            disabled={loading || exportingPdf}
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            title="Exportar documento como arquivo PDF local"
          >
            {exportingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileDown className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
            )}
            <span>Exportar PDF</span>
          </button>

          <div className="ml-auto hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>{wordCount} palavras</span>
            <span aria-hidden="true">·</span>
            <span>{charCount} carac.</span>
            <span aria-hidden="true">·</span>
            <span>~{readingMinutes} min leitura</span>
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="px-4 py-2 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200/80 dark:border-amber-900/60">
            Aviso de conversão Mammoth: {warnings.join(' · ')}
          </div>
        )}

        {/* Document paper canvas */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
          <div className="max-w-[820px] mx-auto min-h-[calc(100%-1rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-8 sm:px-14 py-10">
            {loading ? (
              <div className="space-y-4 animate-pulse">
                <div className="h-7 w-2/3 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-4 w-full bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-4 w-5/6 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-4 w-4/6 bg-slate-200 dark:bg-slate-800 rounded" />
              </div>
            ) : null}

            <div
              ref={editorRef}
              contentEditable={!loading}
              suppressContentEditableWarning
              onInput={() => {
                onDirtyChange(true);
                updateCounts();
              }}
              className={`ld-prose text-slate-900 dark:text-slate-100 outline-none min-h-[520px] ${
                loading ? 'hidden' : 'block'
              }`}
              aria-label="Editor de documento Word"
            />
          </div>
        </div>
      </div>
    );
  }
);
