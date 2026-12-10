import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import mammoth from 'mammoth';
import { renderAsync } from 'docx-preview';
import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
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
  Calendar,
  CaseSensitive,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileCode2,
  FileDown,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  IndentDecrease,
  IndentIncrease,
  Info,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Loader2,
  Minus,
  Moon,
  Palette,
  PanelTop,
  Pencil,
  Pilcrow,
  Plus,
  Printer,
  Quote,
  Redo2,
  RemoveFormatting,
  Replace,
  Search,
  SeparatorHorizontal,
  SlidersHorizontal,
  Sparkles,
  Strikethrough,
  Subscript,
  Sun,
  Superscript,
  Table2,
  Trash2,
  Type,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import {
  downloadBlobAsFile,
  readEntryAsArrayBuffer,
} from '../../services/fileSystem';
import {
  DOCX_MAMMOTH_STYLE_MAP,
  filterDocxMammothWarnings,
  sanitizeDocxHtml,
} from '../../utils/fileHelpers';
import { isEventInActiveEditorPane, type BaseEditorProps, type EditorHandle } from './types';
import { MenuBar, type MenuBarMenu } from './MenuBar';

type PaperTheme = 'white' | 'sepia' | 'night';

interface SlashCommandItem {
  id: string;
  label: string;
  shortcut: string;
  keywords: string;
  category: 'Títulos & Blocos' | 'Listas' | 'Inserir';
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'h1',
    label: 'Título 1',
    shortcut: '# ',
    keywords: 'titulo 1 h1 cabecalho grande',
    category: 'Títulos & Blocos',
  },
  {
    id: 'h2',
    label: 'Título 2',
    shortcut: '## ',
    keywords: 'titulo 2 h2 subtitulo secao',
    category: 'Títulos & Blocos',
  },
  {
    id: 'h3',
    label: 'Título 3',
    shortcut: '### ',
    keywords: 'titulo 3 h3 topico',
    category: 'Títulos & Blocos',
  },
  {
    id: 'p',
    label: 'Parágrafo normal',
    shortcut: 'Texto',
    keywords: 'paragrafo texto normal corpo',
    category: 'Títulos & Blocos',
  },
  {
    id: 'quote',
    label: 'Citação destacada',
    shortcut: '> ',
    keywords: 'citacao bloco quote destaque',
    category: 'Títulos & Blocos',
  },
  {
    id: 'callout',
    label: 'Caixa de destaque (Nota / aviso)',
    shortcut: '! ',
    keywords: 'caixa destaque nota aviso callout',
    category: 'Títulos & Blocos',
  },
  {
    id: 'ul',
    label: 'Lista com marcadores',
    shortcut: '- ',
    keywords: 'lista marcadores bullets',
    category: 'Listas',
  },
  {
    id: 'ol',
    label: 'Lista numerada',
    shortcut: '1. ',
    keywords: 'lista numerada ordenada',
    category: 'Listas',
  },
  {
    id: 'checklist',
    label: 'Item de tarefa (Checklist)',
    shortcut: '[] ',
    keywords: 'tarefa checklist todo caixa',
    category: 'Listas',
  },
  {
    id: 'table3x3',
    label: 'Tabela 3 × 3',
    shortcut: '3×3',
    keywords: 'tabela grade colunas linhas',
    category: 'Inserir',
  },
  {
    id: 'divider',
    label: 'Linha divisória horizontal',
    shortcut: '---',
    keywords: 'linha divisoria separador hr',
    category: 'Inserir',
  },
  {
    id: 'pagebreak',
    label: 'Quebra de página A4',
    shortcut: '===',
    keywords: 'quebra pagina nova folha a4',
    category: 'Inserir',
  },
  {
    id: 'date',
    label: 'Data de hoje por extenso',
    shortcut: 'Hoje',
    keywords: 'data hoje calendario',
    category: 'Inserir',
  },
];

interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  subScript?: boolean;
  superScript?: boolean;
  colorHex?: string; // 6-digit hex without '#'
  highlightHex?: string; // 6-digit hex without '#'
  fontFamily?: string;
  fontSizeHalfPt?: number; // docx uses half-points (e.g., 11pt -> 22)
}

interface OutlineItem {
  index: number;
  level: 1 | 2 | 3 | 4;
  text: string;
}

interface ActiveFormattingState {
  blockTag: 'P' | 'H1' | 'H2' | 'H3' | 'BLOCKQUOTE';
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  subscript: boolean;
  superscript: boolean;
  align: 'left' | 'center' | 'right' | 'justify';
  fontFamily: string;
  fontSizePt: number;
  lineHeight: string;
  firstLineIndent: boolean;
  inTable: boolean;
}

const DEFAULT_ACTIVE_FMT: ActiveFormattingState = {
  blockTag: 'P',
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  subscript: false,
  superscript: false,
  align: 'left',
  fontFamily: 'Arial',
  fontSizePt: 11,
  lineHeight: '1.5',
  firstLineIndent: false,
  inTable: false,
};

const FONT_SIZE_PRESETS = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48] as const;

const FONT_FAMILIES = [
  'Arial',
  'Times New Roman',
  'Georgia',
  'Verdana',
  'Courier New',
  'DM Sans',
] as const;

const LINE_HEIGHT_OPTIONS = [
  { label: 'Simples (1,0)', value: '1' },
  { label: '1,15', value: '1.15' },
  { label: '1,5 (ABNT)', value: '1.5' },
  { label: 'Duplo (2,0)', value: '2' },
] as const;

const TEXT_COLORS = [
  { label: 'Preto', value: '#0f172a' },
  { label: 'Cinza escuro', value: '#475569' },
  { label: 'Azul', value: '#1a73e8' },
  { label: 'Azul marinho', value: '#1e3a8a' },
  { label: 'Vermelho', value: '#dc2626' },
  { label: 'Verde', value: '#047857' },
  { label: 'Roxo', value: '#7c3aed' },
  { label: 'Laranja', value: '#c2410c' },
];

const HIGHLIGHT_COLORS = [
  { label: 'Sem destaque', value: 'transparent' },
  { label: 'Amarelo', value: '#fef08a' },
  { label: 'Verde claro', value: '#bbf7d0' },
  { label: 'Azul claro', value: '#bfdbfe' },
  { label: 'Rosa', value: '#fbcfe8' },
  { label: 'Laranja', value: '#fed7aa' },
];

const ZOOM_LEVELS = [75, 90, 100, 115, 125, 150] as const;

type MarginPreset = 'normal' | 'narrow' | 'wide';

const MARGIN_PRESETS: Record<
  MarginPreset,
  {
    label: string;
    shortLabel: string;
    twips: number;
    px: number;
    pdfMargin: number;
    printCm: string;
    rulerMaskClass: string;
    rulerTicksPadClass: string;
    paperPadClass: string;
  }
> = {
  normal: {
    label: 'Normal (2,54 cm)',
    shortLabel: 'Normal',
    twips: 1440,
    px: 72,
    pdfMargin: 56,
    printCm: '2.54cm',
    rulerMaskClass: 'w-[72px]',
    rulerTicksPadClass: 'px-[72px]',
    paperPadClass: 'px-10 sm:px-[72px] py-12 sm:py-[72px]',
  },
  narrow: {
    label: 'Estreita (1,27 cm)',
    shortLabel: 'Estreita',
    twips: 720,
    px: 36,
    pdfMargin: 34,
    printCm: '1.27cm',
    rulerMaskClass: 'w-[36px]',
    rulerTicksPadClass: 'px-[36px]',
    paperPadClass: 'px-6 sm:px-[36px] py-8 sm:py-[36px]',
  },
  wide: {
    label: 'Larga (3,81 cm)',
    shortLabel: 'Larga',
    twips: 2160,
    px: 108,
    pdfMargin: 76,
    printCm: '3.81cm',
    rulerMaskClass: 'w-[108px]',
    rulerTicksPadClass: 'px-[108px]',
    paperPadClass: 'px-12 sm:px-[108px] py-14 sm:py-[108px]',
  },
};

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

function parseCssLengthToTwips(raw: string | null | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim().toLowerCase();
  const match = trimmed.match(/^(-?\d+(?:\.\d+)?)(cm|mm|in|pt|px|em|rem)$/);
  if (!match) return 0;
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val) || val <= 0) return 0;
  const unit = match[2];
  switch (unit) {
    case 'cm':
      return Math.round(val * 566.93);
    case 'mm':
      return Math.round(val * 56.693);
    case 'in':
      return Math.round(val * 1440);
    case 'pt':
      return Math.round(val * 20);
    case 'px':
      return Math.round(val * 15);
    case 'em':
    case 'rem':
      return Math.round(val * 240);
    default:
      return 0;
  }
}

function parseCssLengthToCm(raw: string | null | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim().toLowerCase();
  const match = trimmed.match(/^(-?\d+(?:\.\d+)?)(cm|mm|in|pt|px|em|rem)$/);
  if (!match) return 0;
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val) || val <= 0) return 0;
  switch (match[2]) {
    case 'cm':
      return val;
    case 'mm':
      return val / 10;
    case 'in':
      return val * 2.54;
    case 'pt':
      return (val / 72) * 2.54;
    case 'px':
      return (val / 96) * 2.54;
    case 'em':
    case 'rem':
      return val * 0.42;
    default:
      return 0;
  }
}

function parseCssFontSizePt(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  const m = trimmed.match(/^(\d+(?:\.\d+)?)(pt|px)$/);
  if (!m) return undefined;
  const num = parseFloat(m[1]);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const pt = m[2] === 'px' ? Math.round(num * 0.75) : Math.round(num);
  return Math.max(8, Math.min(72, pt));
}

function cleanFontFamilyName(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const first = raw.split(',')[0]?.replace(/['"]/g, '').trim();
  return first || undefined;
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
          subScript: inherited.subScript,
          superScript: inherited.superScript,
          color: inherited.colorHex,
          font: inherited.fontFamily,
          size: inherited.fontSizeHalfPt,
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
    // Ignore trailing placeholder <br> inside empty paragraphs
    if (el.parentElement && el.parentElement.childNodes.length === 1) {
      return children;
    }
    children.push(new TextRun({ break: 1 }));
    return children;
  }

  const ownColor =
    cssColorToHex6(el.style?.color) ||
    cssColorToHex6(el.getAttribute('color'));
  const ownHighlight =
    cssColorToHex6(el.style?.backgroundColor) ||
    (tag === 'mark' ? 'FEF08A' : undefined);
  const ownFont =
    cleanFontFamilyName(el.style?.fontFamily) ||
    cleanFontFamilyName(el.getAttribute('face'));
  const ownPt = parseCssFontSizePt(el.style?.fontSize);

  const nextStyle: InlineStyle = {
    bold: inherited.bold || tag === 'strong' || tag === 'b',
    italics: inherited.italics || tag === 'em' || tag === 'i',
    underline: inherited.underline || tag === 'u',
    strike:
      inherited.strike || tag === 's' || tag === 'del' || tag === 'strike',
    subScript: inherited.subScript || tag === 'sub',
    superScript: inherited.superScript || tag === 'sup',
    colorHex: ownColor ?? inherited.colorHex,
    highlightHex: ownHighlight ?? inherited.highlightHex,
    fontFamily: ownFont ?? inherited.fontFamily,
    fontSizeHalfPt: ownPt ? ownPt * 2 : inherited.fontSizeHalfPt,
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
              font: nextStyle.fontFamily,
              size: nextStyle.fontSizeHalfPt,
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

function resolveParagraphIndentAndSpacing(el: HTMLElement): {
  indent?: { firstLine?: number; left?: number };
  spacing?: { line?: number; after?: number };
} {
  const firstLine = parseCssLengthToTwips(el.style?.textIndent);
  const left =
    parseCssLengthToTwips(el.style?.marginLeft) +
    parseCssLengthToTwips(el.style?.paddingLeft);
  const indent =
    firstLine > 0 || left > 0
      ? {
          firstLine: firstLine > 0 ? firstLine : undefined,
          left: left > 0 ? left : undefined,
        }
      : undefined;

  const lhRaw = parseFloat(el.style?.lineHeight || '');
  const spacing =
    Number.isFinite(lhRaw) && lhRaw >= 0.8 && lhRaw <= 3.5
      ? { line: Math.round(lhRaw * 240), after: 120 }
      : { after: 120 };

  return { indent, spacing };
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

  let width = attrW;
  let height = attrH;
  if ((!width || !height) && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
    const scale = imgEl.naturalWidth > 520 ? 520 / imgEl.naturalWidth : 1;
    width = Math.round(imgEl.naturalWidth * scale);
    height = Math.round(imgEl.naturalHeight * scale);
  }
  width = Math.min(540, Math.max(80, width || 420));
  height = Math.min(680, Math.max(60, height || 260));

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
      if (el.hasAttribute('data-page-break')) {
        blocks.push(
          new Paragraph({
            children: [new PageBreak()],
          })
        );
      } else {
        blocks.push(
          new Paragraph({
            thematicBreak: true,
          })
        );
      }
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

    if (tag === 'div' && el.hasAttribute('data-callout')) {
      const textRuns = collectInlineChildren(el, { colorHex: '1E3A8A' });
      blocks.push(
        new Paragraph({
          indent: { left: 280, right: 200 },
          spacing: { before: 120, after: 140 },
          shading: { type: ShadingType.CLEAR, fill: 'EFF6FF', color: 'auto' },
          children: textRuns.length > 0 ? textRuns : [new TextRun('')],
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

      const ownFont = cleanFontFamilyName(el.style?.fontFamily);
      const ownPt = parseCssFontSizePt(el.style?.fontSize);
      const runs = collectInlineChildren(el, {
        fontFamily: ownFont,
        fontSizeHalfPt: ownPt ? ownPt * 2 : undefined,
      });
      const { indent, spacing } = resolveParagraphIndentAndSpacing(el);
      blocks.push(
        new Paragraph({
          alignment,
          indent,
          spacing,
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
  maxWidth: number,
  firstLineMaxWidth?: number
): string[] {
  const safe = toWinAnsiSafe(text).replace(/\s+/g, ' ').trim();
  if (!safe) return [''];
  const words = safe.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const limit = lines.length === 0 && firstLineMaxWidth ? firstLineMaxWidth : maxWidth;
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= limit) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function exportHtmlToPdfBytes(
  sanitizedHtml: string,
  opts?: { marginX?: number; headerText?: string; footerText?: string }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const italicFont = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const marginX = opts?.marginX ?? 56;
  const marginTop = 60;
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
      firstLineIndent?: number;
      lineHeightFactor?: number;
      spaceAfter?: number;
      color?: ReturnType<typeof rgb>;
      quoteBar?: boolean;
    }
  ) => {
    const font = opts.bold ? boldFont : opts.italic ? italicFont : regularFont;
    const indent = opts.indent ?? 0;
    const firstIndent = opts.firstLineIndent ?? 0;
    const lineHeight = opts.size * (opts.lineHeightFactor ?? 1.44);
    const lines = wrapPdfLines(
      text,
      font,
      opts.size,
      Math.max(80, contentWidth - indent),
      Math.max(80, contentWidth - indent - firstIndent)
    );
    const startY = cursorY;
    lines.forEach((line, idx) => {
      ensureSpace(lineHeight);
      if (line) {
        page.drawText(line, {
          x: marginX + indent + (idx === 0 ? firstIndent : 0),
          y: cursorY - opts.size,
          size: opts.size,
          font,
          color: opts.color ?? rgb(0.1, 0.13, 0.18),
        });
      }
      cursorY -= lineHeight;
    });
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
      const maxCols = Math.max(1, ...rows.map((tr) => tr.children.length));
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
      if (el.hasAttribute('data-page-break')) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        cursorY = pageHeight - marginTop;
        return;
      }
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

    if (tag === 'div' && el.hasAttribute('data-callout')) {
      drawTextBlock((el.textContent ?? '').trim(), {
        size: 11,
        indent: 14,
        spaceAfter: 8,
        color: rgb(0.12, 0.25, 0.54),
        quoteBar: true,
      });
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
    const firstLinePt = parseCssLengthToCm(el.style?.textIndent) * 28.35;
    const leftIndentPt =
      (parseCssLengthToCm(el.style?.marginLeft) +
        parseCssLengthToCm(el.style?.paddingLeft)) *
      28.35;
    const sizePt = parseCssFontSizePt(el.style?.fontSize) ?? 11;
    const lh = parseFloat(el.style?.lineHeight || '');
    const lhFactor = Number.isFinite(lh) && lh >= 1 && lh <= 3 ? lh : 1.44;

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
        size: sizePt,
        bold: hasOnlyBold,
        italic: hasOnlyItalic,
        indent: leftIndentPt,
        firstLineIndent: firstLinePt,
        lineHeightFactor: lhFactor,
        spaceAfter: 6,
      });
    } else if (tag === 'p') {
      ensureSpace(14);
      cursorY -= 14;
    }
  };

  for (const child of Array.from(parsed.body.childNodes)) {
    await walkNode(child);
  }

  const allPages = pdfDoc.getPages();
  const safeHeader = opts?.headerText?.trim() ? toWinAnsiSafe(opts.headerText.trim()) : '';
  const safeFooter = opts?.footerText?.trim() ? toWinAnsiSafe(opts.footerText.trim()) : '';

  allPages.forEach((p, idx) => {
    if (safeHeader) {
      p.drawText(safeHeader, {
        x: marginX,
        y: pageHeight - 28,
        size: 8.5,
        font: regularFont,
        color: rgb(0.45, 0.5, 0.56),
      });
    }
    if (safeFooter) {
      p.drawText(safeFooter, {
        x: marginX,
        y: 26,
        size: 8.5,
        font: regularFont,
        color: rgb(0.45, 0.5, 0.56),
      });
    }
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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function ensureParagraphWrapper(root: HTMLElement): void {
  // Make sure editor always starts with at least one real <p>
  if (!root.innerHTML.trim()) {
    root.innerHTML = '<p><br></p>';
    return;
  }
  // Wrap any stray top-level text nodes into <p> elements
  const children = Array.from(root.childNodes);
  for (const child of children) {
    if (child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').length > 0) {
      const p = document.createElement('p');
      root.insertBefore(p, child);
      p.appendChild(child);
    }
  }
}

function getSelectedBlockElements(root: HTMLElement): HTMLElement[] {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return [];
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return [];

  const blockSelector = 'p, h1, h2, h3, h4, blockquote, li, div';
  const findClosestBlock = (node: Node | null): HTMLElement | null => {
    let curr: Node | null = node;
    while (curr && curr !== root) {
      if (
        curr.nodeType === Node.ELEMENT_NODE &&
        (curr as HTMLElement).matches(blockSelector)
      ) {
        return curr as HTMLElement;
      }
      curr = curr.parentNode;
    }
    return null;
  };

  if (range.collapsed) {
    const b = findClosestBlock(range.startContainer);
    return b ? [b] : [];
  }

  const found: HTMLElement[] = [];
  const allBlocks = Array.from(
    root.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, blockquote, li')
  );
  for (const block of allBlocks) {
    if (range.intersectsNode(block)) {
      found.push(block);
    }
  }
  if (found.length === 0) {
    const fallback = findClosestBlock(range.startContainer);
    if (fallback) found.push(fallback);
  }
  return found;
}

export const DocxEditor = forwardRef<EditorHandle, BaseEditorProps>(
  function DocxEditor(
    { entry, onDirtyChange, onError, onSaveCompanionFile },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement>(null);
    const faithfulPreviewRef = useRef<HTMLDivElement>(null);
    const rawArrayBufferRef = useRef<ArrayBuffer | null>(null);
    const hydratedHtmlRef = useRef<string>('<p><br></p>');
    const editHydratedRef = useRef(false);
    const hasEditedInSessionRef = useRef(false);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const savedSelectionRef = useRef<Range | null>(null);

    // Reliable HTML snapshot Undo/Redo stack so DOM-level commands (margins, font pt, tables, find/replace) undo cleanly
    const undoStackRef = useRef<string[]>([]);
    const redoStackRef = useRef<string[]>([]);
    const lastSnapshotHtmlRef = useRef<string>('<p><br></p>');
    const typingTimerRef = useRef<number | null>(null);

    const [docMode, setDocMode] = useState<'read' | 'edit'>('edit');
    const [loading, setLoading] = useState(true);
    const [hydratingEdit, setHydratingEdit] = useState(false);
    const [exportingPdf, setExportingPdf] = useState(false);
    const [wordCount, setWordCount] = useState(0);
    const [charCount, setCharCount] = useState(0);
    const [paragraphCount, setParagraphCount] = useState(0);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [outline, setOutline] = useState<OutlineItem[]>([]);

    // Google Docs Studio UI controls
    const [showOutline, setShowOutline] = useState(true);
    const [showRuler, setShowRuler] = useState(true);
    const [pagelessMode, setPagelessMode] = useState(false);
    const editRevisionRef = useRef(0);
    const faithfulRenderedRevRef = useRef(-1);
    const statsDebounceRef = useRef<number | null>(null);
    const selectionRafRef = useRef<number | null>(null);
    const [focusMode, setFocusMode] = useState(false);
    const [zoomPct, setZoomPct] = useState<(typeof ZOOM_LEVELS)[number]>(100);
    const [marginsPreset, setMarginsPreset] = useState<MarginPreset>('normal');
    const [showHeaderFooter, setShowHeaderFooter] = useState(false);
    const [headerText, setHeaderText] = useState('');
    const [footerText, setFooterText] = useState('');
    const [pageBreaksCount, setPageBreaksCount] = useState(0);
    const [showFindBar, setShowFindBar] = useState(false);
    const [findQuery, setFindQuery] = useState('');
    const [replaceQuery, setReplaceQuery] = useState('');
    const [findCaseSensitive, setFindCaseSensitive] = useState(false);
    const [findMatchIndex, setFindMatchIndex] = useState(0);
    const [findCount, setFindCount] = useState(0);
    const [activePopover, setActivePopover] = useState<
      null | 'color' | 'highlight' | 'link' | 'table' | 'export' | 'spacing' | 'margins'
    >(null);
    const [linkUrl, setLinkUrl] = useState('https://');
    const [linkLabel, setLinkLabel] = useState('');
    const [fmt, setFmt] = useState<ActiveFormattingState>(DEFAULT_ACTIVE_FMT);

    // Elite Word Authoring Studio states
    const canvasScrollRef = useRef<HTMLDivElement>(null);
    const [paperTheme, setPaperTheme] = useState<PaperTheme>('white');
    const [typewriterMode, setTypewriterMode] = useState(false);
    // Phones: the formatting toolbar is collapsed behind a toggle; the menu bar reaches everything.
    const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);
    const [smartTypography, setSmartTypography] = useState(true);
    const [currentPageNum, setCurrentPageNum] = useState(1);
    const [totalPagesCount, setTotalPagesCount] = useState(1);
    const [bubbleMenu, setBubbleMenu] = useState<{
      visible: boolean;
      top: number;
      left: number;
    }>({ visible: false, top: 0, left: 0 });
    const [slashMenu, setSlashMenu] = useState<{
      open: boolean;
      query: string;
      selectedIndex: number;
      top: number;
      left: number;
    }>({ open: false, query: '', selectedIndex: 0, top: 0, left: 0 });

    const computeDocumentStatsNow = useCallback(() => {
      const root = editorRef.current;
      if (!root) return;
      const text = root.innerText ?? '';
      const trimmed = text.trim();
      setCharCount(text.length);
      setWordCount(trimmed ? trimmed.split(/\s+/).length : 0);

      const blocks = root.querySelectorAll('p, h1, h2, h3, h4, li, blockquote');
      setParagraphCount(blocks.length);
      const breakCount = root.querySelectorAll('hr[data-page-break="true"]').length;
      setPageBreaksCount(breakCount);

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
      const heightPages = Math.max(1, Math.ceil(root.scrollHeight / 960));
      setTotalPagesCount(Math.max(heightPages, breakCount + 1));
    }, []);

    const updateDocumentStats = useCallback(
      (immediate = false) => {
        if (statsDebounceRef.current !== null) {
          window.clearTimeout(statsDebounceRef.current);
          statsDebounceRef.current = null;
        }
        if (immediate) {
          computeDocumentStatsNow();
          return;
        }
        statsDebounceRef.current = window.setTimeout(() => {
          statsDebounceRef.current = null;
          computeDocumentStatsNow();
        }, 220);
      },
      [computeDocumentStatsNow]
    );

    useEffect(() => {
      return () => {
        if (statsDebounceRef.current !== null) {
          window.clearTimeout(statsDebounceRef.current);
        }
        if (selectionRafRef.current !== null) {
          window.cancelAnimationFrame(selectionRafRef.current);
        }
      };
    }, []);

    const syncFormattingState = useCallback(() => {
      const root = editorRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.rangeCount === 0) return;
      const anchor = sel.anchorNode;
      if (!anchor || !root.contains(anchor)) return;

      const el =
        anchor.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement)
          : anchor.parentElement;
      if (!el) return;

      const block = el.closest('p,h1,h2,h3,h4,blockquote,li,div') as HTMLElement | null;
      const rawTag = block && block !== root ? block.tagName.toUpperCase() : 'P';
      const blockTag: ActiveFormattingState['blockTag'] =
        rawTag === 'H1' || rawTag === 'H2' || rawTag === 'H3' || rawTag === 'BLOCKQUOTE'
          ? rawTag
          : 'P';

      const computed = window.getComputedStyle(el);
      const blockComputed = block && block !== root ? window.getComputedStyle(block) : computed;

      const rawAlign = (
        block?.style.textAlign ||
        block?.dataset.align ||
        blockComputed.textAlign ||
        'left'
      ).toLowerCase();
      const align: ActiveFormattingState['align'] =
        rawAlign === 'center'
          ? 'center'
          : rawAlign === 'right'
            ? 'right'
            : rawAlign === 'justify'
              ? 'justify'
              : 'left';

      const detectedFont = cleanFontFamilyName(el.style.fontFamily || computed.fontFamily) || 'Arial';
      const matchedFont =
        FONT_FAMILIES.find((f) => f.toLowerCase() === detectedFont.toLowerCase()) || 'Arial';

      const detectedPt =
        parseCssFontSizePt(el.style.fontSize) ||
        parseCssFontSizePt(computed.fontSize) ||
        11;

      const lhStyle = block?.style.lineHeight || '1.5';
      const firstLineIndent =
        Boolean(block && parseCssLengthToCm(block.style.textIndent) >= 0.4);

      let bold = false;
      let italic = false;
      let underline = false;
      let strike = false;
      let subscript = false;
      let superscript = false;
      try {
        bold = document.queryCommandState('bold');
        italic = document.queryCommandState('italic');
        underline = document.queryCommandState('underline');
        strike = document.queryCommandState('strikeThrough');
        subscript = document.queryCommandState('subscript') || Boolean(el.closest('sub'));
        superscript = document.queryCommandState('superscript') || Boolean(el.closest('sup'));
      } catch {
        // Ignore queryCommandState exceptions in restricted contexts
      }

      const inTable = Boolean(el.closest('table'));
      setFmt((prev) => {
        if (
          prev.blockTag === blockTag &&
          prev.bold === bold &&
          prev.italic === italic &&
          prev.underline === underline &&
          prev.strike === strike &&
          prev.subscript === subscript &&
          prev.superscript === superscript &&
          prev.align === align &&
          prev.fontFamily === matchedFont &&
          prev.fontSizePt === detectedPt &&
          prev.lineHeight === lhStyle &&
          prev.firstLineIndent === firstLineIndent &&
          prev.inTable === inTable
        ) {
          return prev;
        }
        return {
          blockTag,
          bold,
          italic,
          underline,
          strike,
          subscript,
          superscript,
          align,
          fontFamily: matchedFont,
          fontSizePt: detectedPt,
          lineHeight: lhStyle,
          firstLineIndent,
          inTable,
        };
      });

      // Update current A4 page number based on caret vertical position
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      if (rect.height > 0 || rect.top > 0) {
        const relY = Math.max(0, rect.top - rootRect.top);
        const nextPage = Math.max(1, Math.floor(relY / 960) + 1);
        setCurrentPageNum((prev) => (prev === nextPage ? prev : nextPage));
      }

      // Floating Selection Bubble Toolbar positioning
      if (!sel.isCollapsed && sel.toString().trim().length > 0) {
        const selRect = range.getBoundingClientRect();
        if (selRect.width > 0) {
          const nextTop = Math.max(56, selRect.top - 46);
          const nextLeft = Math.min(
            window.innerWidth - 220,
            Math.max(200, selRect.left + selRect.width / 2)
          );
          setBubbleMenu((prev) =>
            prev.visible && Math.abs(prev.top - nextTop) < 2 && Math.abs(prev.left - nextLeft) < 2
              ? prev
              : { visible: true, top: nextTop, left: nextLeft }
          );
        }
      } else {
        setBubbleMenu((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      }
    }, []);

    // Track live selection changes inside the editor (rAF-throttled for 60fps typing)
    useEffect(() => {
      const onSelectionChange = () => {
        if (selectionRafRef.current !== null) return;
        selectionRafRef.current = window.requestAnimationFrame(() => {
          selectionRafRef.current = null;
          syncFormattingState();
        });
      };
      document.addEventListener('selectionchange', onSelectionChange);
      return () => {
        document.removeEventListener('selectionchange', onSelectionChange);
        if (selectionRafRef.current !== null) {
          window.cancelAnimationFrame(selectionRafRef.current);
          selectionRafRef.current = null;
        }
      };
    }, [syncFormattingState]);

    const hydrateEditableMammoth = useCallback(
      async (arrayBuffer: ArrayBuffer) => {
        const result = await mammoth.convertToHtml(
          { arrayBuffer: arrayBuffer.slice(0) },
          { styleMap: DOCX_MAMMOTH_STYLE_MAP }
        );
        const cleanHtml =
          sanitizeDocxHtml(result.value || '<p><br></p>') || '<p><br></p>';
        hydratedHtmlRef.current = cleanHtml;
        if (editorRef.current) {
          editorRef.current.innerHTML = cleanHtml;
          ensureParagraphWrapper(editorRef.current);
          lastSnapshotHtmlRef.current = editorRef.current.innerHTML;
          undoStackRef.current = [];
          redoStackRef.current = [];
        }
        try {
          document.execCommand('defaultParagraphSeparator', false, 'p');
        } catch {
          // Best-effort
        }
        setWarnings(filterDocxMammothWarnings(result.messages));
        editHydratedRef.current = true;
        updateDocumentStats();
      },
      [updateDocumentStats]
    );

    const handleSwitchDocMode = useCallback(
      async (nextMode: 'read' | 'edit') => {
        if (nextMode === docMode) return;
        setDocMode(nextMode);
        if (nextMode === 'edit') {
          if (!editHydratedRef.current && rawArrayBufferRef.current) {
            setHydratingEdit(true);
            try {
              await hydrateEditableMammoth(rawArrayBufferRef.current);
            } catch (err) {
              onError(
                err instanceof Error
                  ? `Não foi possível preparar edição: ${err.message}`
                  : 'Erro ao preparar editor de texto.'
              );
            } finally {
              setHydratingEdit(false);
            }
          } else if (
            editorRef.current &&
            !editorRef.current.innerHTML.trim() &&
            hydratedHtmlRef.current
          ) {
            editorRef.current.innerHTML = hydratedHtmlRef.current;
            ensureParagraphWrapper(editorRef.current);
            updateDocumentStats();
          }
          window.requestAnimationFrame(() => editorRef.current?.focus());
        }
      },
      [docMode, hydrateEditableMammoth, onError, updateDocumentStats]
    );

    useEffect(() => {
      let cancelled = false;
      async function loadDocx() {
        setLoading(true);
        setWarnings([]);
        rawArrayBufferRef.current = null;
        hydratedHtmlRef.current = '<p><br></p>';
        editHydratedRef.current = false;
        hasEditedInSessionRef.current = false;
        editRevisionRef.current = 0;
        faithfulRenderedRevRef.current = -1;
        undoStackRef.current = [];
        redoStackRef.current = [];
        lastSnapshotHtmlRef.current = '<p><br></p>';
        try {
          const arrayBuffer = await readEntryAsArrayBuffer(entry);
          if (cancelled) return;
          rawArrayBufferRef.current = arrayBuffer;

          if (arrayBuffer.byteLength === 0) {
            hydratedHtmlRef.current = '<p><br></p>';
            if (editorRef.current) {
              editorRef.current.innerHTML = '<p><br></p>';
              ensureParagraphWrapper(editorRef.current);
              lastSnapshotHtmlRef.current = editorRef.current.innerHTML;
            }
            editHydratedRef.current = true;
            setDocMode('edit');
            updateDocumentStats();
          } else {
            await hydrateEditableMammoth(arrayBuffer);
            if (cancelled) return;
            setDocMode('edit');
          }
          onDirtyChange(false);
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
    }, [entry, hydrateEditableMammoth, onDirtyChange, onError, updateDocumentStats]);

    // Ensure editorRef DOM always has hydrated HTML whenever Edit mode is active
    useEffect(() => {
      if (docMode !== 'edit' || loading || !editorRef.current) return;
      if (!editorRef.current.innerHTML.trim() && hydratedHtmlRef.current) {
        editorRef.current.innerHTML = hydratedHtmlRef.current;
        ensureParagraphWrapper(editorRef.current);
        updateDocumentStats();
      }
    }, [docMode, loading, updateDocumentStats]);

    const buildDocxBlob = useCallback(async (): Promise<Blob> => {
      if (!editHydratedRef.current && rawArrayBufferRef.current) {
        return new Blob([rawArrayBufferRef.current], {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        });
      }
      const rawHtml = editorRef.current?.innerHTML ?? hydratedHtmlRef.current ?? '<p></p>';
      const safeHtml = sanitizeDocxHtml(rawHtml);
      const children = htmlToDocxChildren(safeHtml);
      const marginTwips = MARGIN_PRESETS[marginsPreset].twips;
      const cleanHeader = headerText.trim();
      const cleanFooter = footerText.trim();
      const doc = new Document({
        sections: [
          {
            properties: {
              page: {
                margin: {
                  top: marginTwips,
                  right: marginTwips,
                  bottom: marginTwips,
                  left: marginTwips,
                },
              },
            },
            headers:
              showHeaderFooter && cleanHeader
                ? {
                    default: new Header({
                      children: [
                        new Paragraph({
                          children: [new TextRun({ text: cleanHeader, size: 18, color: '64748B' })],
                        }),
                      ],
                    }),
                  }
                : undefined,
            footers:
              showHeaderFooter && cleanFooter
                ? {
                    default: new Footer({
                      children: [
                        new Paragraph({
                          children: [new TextRun({ text: cleanFooter, size: 18, color: '64748B' })],
                        }),
                      ],
                    }),
                  }
                : undefined,
            children,
          },
        ],
      });
      return await Packer.toBlob(doc);
    }, [footerText, headerText, marginsPreset, showHeaderFooter]);

    // Render faithful .docx layout via docx-preview whenever Read mode is active (cached when unchanged)
    useEffect(() => {
      if (docMode !== 'read' || loading) return;
      const container = faithfulPreviewRef.current;
      if (!container) return;
      const targetRev = editRevisionRef.current;
      if (
        faithfulRenderedRevRef.current === targetRev &&
        container.childElementCount > 0
      ) {
        return;
      }
      let cancelled = false;
      container.innerHTML = '';

      void (async () => {
        try {
          const sourceBuffer =
            hasEditedInSessionRef.current || !rawArrayBufferRef.current
              ? await (await buildDocxBlob()).arrayBuffer()
              : rawArrayBufferRef.current.slice(0);
          if (cancelled) return;
          await renderAsync(sourceBuffer, container, undefined, {
            className: 'ld-docx-faithful',
            inWrapper: true,
            ignoreWidth: false,
            ignoreHeight: false,
            breakPages: true,
            renderHeaders: true,
            renderFooters: true,
            renderFootnotes: true,
            useBase64URL: true,
          });
          if (cancelled) return;
          faithfulRenderedRevRef.current = targetRev;
          const text = container.innerText ?? '';
          const trimmed = text.trim();
          setCharCount(text.length);
          setWordCount(trimmed ? trimmed.split(/\s+/).length : 0);
          setParagraphCount(container.querySelectorAll('p').length);
          const renderedPages = container.querySelectorAll('section.docx').length;
          if (renderedPages > 0) setTotalPagesCount(renderedPages);

          // Extract outline headings from faithful preview as well
          const headings = Array.from(
            container.querySelectorAll('h1, h2, h3, h4, p[class*="heading"], p[class*="Heading"], p[class*="titulo"], p[class*="Titulo"]')
          );
          if (headings.length > 0) {
            const nextOutline: OutlineItem[] = headings
              .map((h, idx) => {
                const tagLevel = /^H([1-4])$/i.exec(h.tagName);
                const clsLevel = /(\d)/.exec(h.className || '');
                const level = Math.max(
                  1,
                  Math.min(4, Number(tagLevel?.[1] ?? clsLevel?.[1] ?? 1))
                ) as 1 | 2 | 3 | 4;
                return { index: idx, level, text: (h.textContent ?? '').trim() };
              })
              .filter((it) => it.text.length > 0);
            if (nextOutline.length > 0) setOutline(nextOutline);
          }
        } catch {
          if (!cancelled && rawArrayBufferRef.current) {
            void hydrateEditableMammoth(rawArrayBufferRef.current).then(() => {
              if (!cancelled) setDocMode('edit');
            });
          }
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [buildDocxBlob, docMode, entry.path, hydrateEditableMammoth, loading]);

    // Undo / Redo snapshot helpers
    const pushUndoSnapshot = useCallback((force = false) => {
      const root = editorRef.current;
      if (!root) return;
      const current = root.innerHTML;
      if (!force && current === lastSnapshotHtmlRef.current) return;
      if (lastSnapshotHtmlRef.current && current !== lastSnapshotHtmlRef.current) {
        undoStackRef.current.push(lastSnapshotHtmlRef.current);
        if (undoStackRef.current.length > 80) undoStackRef.current.shift();
        redoStackRef.current = [];
        lastSnapshotHtmlRef.current = current;
        hydratedHtmlRef.current = current;
      }
    }, []);

    const markEdited = useCallback(() => {
      hasEditedInSessionRef.current = true;
      editRevisionRef.current += 1;
      onDirtyChange(true);
    }, [onDirtyChange]);

    const handleUndoDoc = useCallback(() => {
      const root = editorRef.current;
      if (!root) return;
      if (typingTimerRef.current) {
        window.clearTimeout(typingTimerRef.current);
        typingTimerRef.current = null;
      }
      const current = root.innerHTML;
      if (current !== lastSnapshotHtmlRef.current) {
        undoStackRef.current.push(lastSnapshotHtmlRef.current);
        lastSnapshotHtmlRef.current = current;
      }
      const prev = undoStackRef.current.pop();
      if (prev === undefined) {
        try {
          document.execCommand('undo');
          ensureParagraphWrapper(root);
          lastSnapshotHtmlRef.current = root.innerHTML;
          hydratedHtmlRef.current = root.innerHTML;
          markEdited();
          updateDocumentStats();
          syncFormattingState();
        } catch {
          // Ignore
        }
        return;
      }
      redoStackRef.current.push(current);
      root.innerHTML = prev;
      ensureParagraphWrapper(root);
      lastSnapshotHtmlRef.current = root.innerHTML;
      hydratedHtmlRef.current = root.innerHTML;
      root.focus();
      markEdited();
      updateDocumentStats();
      syncFormattingState();
    }, [markEdited, syncFormattingState, updateDocumentStats]);

    const handleRedoDoc = useCallback(() => {
      const root = editorRef.current;
      if (!root) return;
      const next = redoStackRef.current.pop();
      if (next === undefined) {
        try {
          document.execCommand('redo');
          ensureParagraphWrapper(root);
          lastSnapshotHtmlRef.current = root.innerHTML;
          hydratedHtmlRef.current = root.innerHTML;
          markEdited();
          updateDocumentStats();
          syncFormattingState();
        } catch {
          // Ignore
        }
        return;
      }
      undoStackRef.current.push(root.innerHTML);
      root.innerHTML = next;
      ensureParagraphWrapper(root);
      lastSnapshotHtmlRef.current = root.innerHTML;
      hydratedHtmlRef.current = root.innerHTML;
      root.focus();
      markEdited();
      updateDocumentStats();
      syncFormattingState();
    }, [markEdited, syncFormattingState, updateDocumentStats]);

    // Compute live find matches whenever findQuery or case sensitivity changes
    useEffect(() => {
      const root = editorRef.current;
      const q = findQuery.trim();
      if (!root || !q) {
        setFindCount(0);
        setFindMatchIndex(0);
        return;
      }
      const text = root.innerText ?? '';
      const re = new RegExp(escapeRegExp(q), findCaseSensitive ? 'g' : 'gi');
      const matches = text.match(re);
      const count = matches ? matches.length : 0;
      setFindCount(count);
      setFindMatchIndex((prev) => (count === 0 ? 0 : Math.min(prev, count - 1)));
    }, [findCaseSensitive, findQuery, charCount]);

    const saveCurrentSelection = useCallback(() => {
      const root = editorRef.current;
      const sel = window.getSelection();
      if (root && sel && sel.rangeCount > 0 && root.contains(sel.anchorNode)) {
        savedSelectionRef.current = sel.getRangeAt(0).cloneRange();
      }
    }, []);

    const restoreSavedSelection = useCallback(() => {
      const root = editorRef.current;
      if (!root) return;
      root.focus();
      const sel = window.getSelection();
      if (savedSelectionRef.current && sel) {
        try {
          sel.removeAllRanges();
          sel.addRange(savedSelectionRef.current);
        } catch {
          // Ignore stale range
        }
      }
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        async getPayload(): Promise<Blob> {
          return await buildDocxBlob();
        },
      }),
      [buildDocxBlob]
    );

    const execCommand = useCallback(
      (command: string, value?: string) => {
        const root = editorRef.current;
        if (!root) return;
        root.focus();
        try {
          document.execCommand('defaultParagraphSeparator', false, 'p');
        } catch {
          // Ignore
        }
        document.execCommand(command, false, value);
        ensureParagraphWrapper(root);
        pushUndoSnapshot();
        markEdited();
        updateDocumentStats();
        syncFormattingState();
      },
      [markEdited, pushUndoSnapshot, syncFormattingState, updateDocumentStats]
    );

    const applyBlockStyle = (tag: ActiveFormattingState['blockTag']) => {
      restoreSavedSelection();
      execCommand('formatBlock', tag);
    };

    const applyFontFamily = (family: string) => {
      restoreSavedSelection();
      const root = editorRef.current;
      if (!root) return;
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        document.execCommand('fontName', false, family);
        // Normalize legacy <font face="..."> to clean <span style="font-family:...">
        root.querySelectorAll('font[face]').forEach((fEl) => {
          const span = document.createElement('span');
          span.style.fontFamily = fEl.getAttribute('face') || family;
          while (fEl.firstChild) span.appendChild(fEl.firstChild);
          fEl.parentNode?.replaceChild(span, fEl);
        });
      } else {
        const blocks = getSelectedBlockElements(root);
        blocks.forEach((b) => {
          b.style.fontFamily = family;
        });
      }
      pushUndoSnapshot();
      markEdited();
      syncFormattingState();
    };

    const applyFontSizePt = (nextPt: number) => {
      const clamped = Math.max(8, Math.min(72, Math.round(nextPt)));
      const root = editorRef.current;
      if (!root) return;
      root.focus();
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed && root.contains(sel.anchorNode)) {
        // Use execCommand fontSize sentinel 7 then convert to exact pt span
        document.execCommand('fontSize', false, '7');
        root.querySelectorAll('font[size="7"]').forEach((fEl) => {
          const span = document.createElement('span');
          span.style.fontSize = `${clamped}pt`;
          while (fEl.firstChild) span.appendChild(fEl.firstChild);
          fEl.parentNode?.replaceChild(span, fEl);
        });
      } else {
        const blocks = getSelectedBlockElements(root);
        blocks.forEach((b) => {
          b.style.fontSize = `${clamped}pt`;
        });
      }
      pushUndoSnapshot();
      markEdited();
      syncFormattingState();
    };

    const toggleFirstLineParagraphIndent = useCallback(() => {
      const root = editorRef.current;
      if (!root) return;
      root.focus();
      ensureParagraphWrapper(root);
      const blocks = getSelectedBlockElements(root);
      if (blocks.length === 0) return;

      const allIndented = blocks.every(
        (b) => parseCssLengthToCm(b.style.textIndent) >= 0.4
      );
      blocks.forEach((b) => {
        if (allIndented) {
          b.style.textIndent = '';
          b.removeAttribute('data-indent');
        } else {
          b.style.textIndent = '1.25cm';
          b.setAttribute('data-indent', '1.25cm');
        }
      });
      pushUndoSnapshot();
      markEdited();
      syncFormattingState();
    }, [markEdited, pushUndoSnapshot, syncFormattingState]);

    const stepBlockMarginIndent = useCallback(
      (deltaCm: number) => {
        const root = editorRef.current;
        if (!root) return;
        root.focus();
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const anchorEl =
          anchor?.nodeType === Node.ELEMENT_NODE
            ? (anchor as HTMLElement)
            : anchor?.parentElement;
        if (anchorEl?.closest('li')) {
          execCommand(deltaCm > 0 ? 'indent' : 'outdent');
          return;
        }
        const blocks = getSelectedBlockElements(root);
        if (blocks.length === 0) return;
        blocks.forEach((b) => {
          const current = parseCssLengthToCm(b.style.marginLeft);
          const next = Math.max(0, Math.min(7.5, Math.round((current + deltaCm) * 100) / 100));
          b.style.marginLeft = next > 0 ? `${next}cm` : '';
        });
        pushUndoSnapshot();
        markEdited();
        syncFormattingState();
      },
      [execCommand, markEdited, pushUndoSnapshot, syncFormattingState]
    );

    const applyLineHeight = (lh: string) => {
      const root = editorRef.current;
      if (!root) return;
      root.focus();
      const blocks = getSelectedBlockElements(root);
      if (blocks.length > 0) {
        blocks.forEach((b) => {
          b.style.lineHeight = lh;
        });
      } else {
        root.querySelectorAll<HTMLElement>('p, li, blockquote').forEach((b) => {
          b.style.lineHeight = lh;
        });
      }
      setActivePopover(null);
      pushUndoSnapshot();
      markEdited();
      syncFormattingState();
    };

    const setAlignment = useCallback(
      (align: 'left' | 'center' | 'right' | 'justify') => {
        const cmdMap = {
          left: 'justifyLeft',
          center: 'justifyCenter',
          right: 'justifyRight',
          justify: 'justifyFull',
        };
        execCommand(cmdMap[align]);
        const root = editorRef.current;
        if (!root) return;
        const blocks = getSelectedBlockElements(root);
        blocks.forEach((b) => {
          b.style.textAlign = align;
          b.setAttribute('data-align', align);
        });
        pushUndoSnapshot();
        syncFormattingState();
      },
      [execCommand, pushUndoSnapshot, syncFormattingState]
    );

    const insertPageBreak = useCallback(() => {
      restoreSavedSelection();
      execCommand(
        'insertHTML',
        '<hr data-page-break="true" class="ld-page-break my-6 border-t-2 border-dashed border-blue-400/70" /><p><br></p>'
      );
    }, [execCommand, restoreSavedSelection]);

    const insertCalloutBox = useCallback(() => {
      restoreSavedSelection();
      execCommand(
        'insertHTML',
        '<div data-callout="true"><p>Nota: destaque importante aqui.</p></div><p><br></p>'
      );
    }, [execCommand, restoreSavedSelection]);

    const cycleSelectedTextCase = useCallback(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString();
      if (!text.trim()) return;
      let next = text.toUpperCase();
      if (text === text.toUpperCase()) {
        next = text.toLowerCase();
      } else if (text === text.toLowerCase()) {
        next = text.replace(/\b\w/g, (c) => c.toUpperCase());
      }
      execCommand('insertText', next);
    }, [execCommand]);

    const insertChecklistParagraph = useCallback(() => {
      restoreSavedSelection();
      execCommand('insertHTML', '<p data-checklist="true">☐ </p>');
    }, [execCommand, restoreSavedSelection]);

    const insertTodayDateText = useCallback(() => {
      restoreSavedSelection();
      const formatted = new Date().toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      });
      execCommand('insertText', formatted);
    }, [execCommand, restoreSavedSelection]);

    const filteredSlashCommands = SLASH_COMMANDS.filter((item) => {
      const q = slashMenu.query.trim().toLowerCase();
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.shortcut.toLowerCase().includes(q)
      );
    });

    const executeSlashCommand = useCallback(
      (cmdId: SlashCommandItem['id']) => {
        const root = editorRef.current;
        if (!root) return;
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const anchor = sel.anchorNode;
          const block = (
            anchor?.nodeType === Node.ELEMENT_NODE
              ? (anchor as HTMLElement)
              : anchor?.parentElement
          )?.closest('p,h1,h2,h3,h4,blockquote,li,div') as HTMLElement | null;
          if (block && block !== root) {
            const txt = block.textContent ?? '';
            const slashIdx = txt.lastIndexOf('/');
            if (slashIdx !== -1) {
              block.textContent = txt.slice(0, slashIdx);
              if (!block.textContent) {
                block.innerHTML = '<br>';
              }
              const r = document.createRange();
              r.selectNodeContents(block);
              r.collapse(false);
              sel.removeAllRanges();
              sel.addRange(r);
            }
          }
        }
        setSlashMenu((prev) => ({ ...prev, open: false, query: '' }));

        switch (cmdId) {
          case 'h1':
            execCommand('formatBlock', 'H1');
            break;
          case 'h2':
            execCommand('formatBlock', 'H2');
            break;
          case 'h3':
            execCommand('formatBlock', 'H3');
            break;
          case 'p':
            execCommand('formatBlock', 'P');
            break;
          case 'ul':
            execCommand('insertUnorderedList');
            break;
          case 'ol':
            execCommand('insertOrderedList');
            break;
          case 'checklist':
            execCommand('insertText', '☐ ');
            break;
          case 'quote':
            execCommand('formatBlock', 'BLOCKQUOTE');
            break;
          case 'callout':
            insertCalloutBox();
            break;
          case 'table':
          case 'table3x3':
            execCommand(
              'insertHTML',
              '<table><thead><tr><th>Coluna 1</th><th>Coluna 2</th><th>Coluna 3</th></tr></thead><tbody><tr><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr><tr><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr></tbody></table><p><br></p>'
            );
            break;
          case 'divider':
            execCommand('insertHorizontalRule');
            break;
          case 'pagebreak':
            insertPageBreak();
            break;
          case 'date': {
            const formatted = new Date().toLocaleDateString('pt-BR', {
              day: '2-digit',
              month: 'long',
              year: 'numeric',
            });
            execCommand('insertText', formatted);
            break;
          }
        }
      },
      [execCommand, insertCalloutBox, insertPageBreak]
    );

    // Rock-solid keyboard handling for Slash Menu, Markdown shortcuts, Tab indentation, tables, page breaks, and quotes
    const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      const root = editorRef.current;
      if (!root) return;

      // Navigate Slash Command Menu with ArrowUp / ArrowDown / Enter / Escape
      if (slashMenu.open && filteredSlashCommands.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSlashMenu((prev) => ({
            ...prev,
            selectedIndex: (prev.selectedIndex + 1) % filteredSlashCommands.length,
          }));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSlashMenu((prev) => ({
            ...prev,
            selectedIndex:
              (prev.selectedIndex - 1 + filteredSlashCommands.length) %
              filteredSlashCommands.length,
          }));
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          const chosen =
            filteredSlashCommands[slashMenu.selectedIndex] ??
            filteredSlashCommands[0];
          if (chosen) {
            executeSlashCommand(chosen.id);
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          setSlashMenu((prev) => ({ ...prev, open: false, query: '' }));
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedoDoc();
        } else {
          handleUndoDoc();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedoDoc();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        execCommand('removeFormat');
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'l') {
          e.preventDefault();
          setAlignment('left');
          return;
        }
        if (lower === 'e') {
          e.preventDefault();
          setAlignment('center');
          return;
        }
        if (lower === 'r') {
          e.preventDefault();
          setAlignment('right');
          return;
        }
        if (lower === 'j') {
          e.preventDefault();
          setAlignment('justify');
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        insertPageBreak();
        return;
      }

      // Live Markdown block auto-formatting on Space (#, ##, ###, >, -, *, 1., [])
      if (e.key === ' ' && !e.ctrlKey && !e.metaKey) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && sel.isCollapsed) {
          const anchor = sel.anchorNode;
          const block = (
            anchor?.nodeType === Node.ELEMENT_NODE
              ? (anchor as HTMLElement)
              : anchor?.parentElement
          )?.closest('p,div') as HTMLElement | null;
          if (block && block !== root) {
            const rawPrefix = (block.textContent ?? '').replace(/\u00a0/g, ' ');
            const markdownMap: Record<string, () => void> = {
              '#': () => execCommand('formatBlock', 'H1'),
              '##': () => execCommand('formatBlock', 'H2'),
              '###': () => execCommand('formatBlock', 'H3'),
              '>': () => execCommand('formatBlock', 'BLOCKQUOTE'),
              '-': () => execCommand('insertUnorderedList'),
              '*': () => execCommand('insertUnorderedList'),
              '1.': () => execCommand('insertOrderedList'),
              '[]': () => execCommand('insertText', '☐ '),
              '[ ]': () => execCommand('insertText', '☐ '),
              '[x]': () => execCommand('insertText', '☑ '),
            };
            const action = markdownMap[rawPrefix];
            if (action) {
              e.preventDefault();
              block.innerHTML = '<br>';
              const r = document.createRange();
              r.selectNodeContents(block);
              r.collapse(true);
              sel.removeAllRanges();
              sel.addRange(r);
              action();
              return;
            }
          }
        }
      }

      // Tab / Shift+Tab: indent paragraph (1.25cm ABNT/Docs), indent list item, or move between table cells
      if (e.key === 'Tab') {
        e.preventDefault();
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const anchorEl =
          anchor?.nodeType === Node.ELEMENT_NODE
            ? (anchor as HTMLElement)
            : anchor?.parentElement;

        // Table cell navigation
        const cell = anchorEl?.closest('td, th') as HTMLTableCellElement | null;
        if (cell) {
          const table = cell.closest('table');
          if (table) {
            const cells = Array.from(table.querySelectorAll<HTMLElement>('td, th'));
            const idx = cells.indexOf(cell);
            const nextCell = cells[e.shiftKey ? idx - 1 : idx + 1];
            if (nextCell && sel) {
              const r = document.createRange();
              r.selectNodeContents(nextCell);
              r.collapse(false);
              sel.removeAllRanges();
              sel.addRange(r);
              syncFormattingState();
            }
          }
          return;
        }

        // List item indentation
        if (anchorEl?.closest('li')) {
          execCommand(e.shiftKey ? 'outdent' : 'indent');
          return;
        }

        // Paragraph first-line indent (1.25cm) then left-margin steps
        ensureParagraphWrapper(root);
        const blocks = getSelectedBlockElements(root);
        if (blocks.length === 0) return;

        blocks.forEach((b) => {
          const firstCm = parseCssLengthToCm(b.style.textIndent);
          const leftCm = parseCssLengthToCm(b.style.marginLeft);
          if (e.shiftKey) {
            if (leftCm > 0.1) {
              const nextLeft = Math.max(0, Math.round((leftCm - 1.25) * 100) / 100);
              b.style.marginLeft = nextLeft > 0 ? `${nextLeft}cm` : '';
            } else if (firstCm > 0.1) {
              b.style.textIndent = '';
              b.removeAttribute('data-indent');
            }
          } else {
            if (firstCm < 0.4) {
              b.style.textIndent = '1.25cm';
              b.setAttribute('data-indent', '1.25cm');
            } else {
              const nextLeft = Math.min(6.25, Math.round((leftCm + 1.25) * 100) / 100);
              b.style.marginLeft = `${nextLeft}cm`;
            }
          }
        });
        onDirtyChange(true);
        syncFormattingState();
        return;
      }

      // Enter inside empty blockquote exits quote cleanly into a fresh <p>
      if (e.key === 'Enter' && !e.shiftKey) {
        try {
          document.execCommand('defaultParagraphSeparator', false, 'p');
        } catch {
          // Ignore
        }
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const anchorEl =
          anchor?.nodeType === Node.ELEMENT_NODE
            ? (anchor as HTMLElement)
            : anchor?.parentElement;
        const quote = anchorEl?.closest('blockquote');
        if (quote && !(quote.textContent ?? '').trim()) {
          e.preventDefault();
          execCommand('formatBlock', 'P');
          return;
        }

        // Convert --- + Enter to horizontal divider, === + Enter to A4 Page Break, and auto-continue ☐ checklist lines
        const block = anchorEl?.closest('p,div') as HTMLElement | null;
        if (block && block !== root) {
          const trimmed = (block.textContent ?? '').trim();
          if (trimmed === '---') {
            e.preventDefault();
            block.innerHTML = '<br>';
            execCommand('insertHorizontalRule');
            return;
          }
          if (trimmed === '===') {
            e.preventDefault();
            block.innerHTML = '<br>';
            insertPageBreak();
            return;
          }
          if (trimmed === '☐' || trimmed === '☑') {
            e.preventDefault();
            block.innerHTML = '<br>';
            return;
          }
          if (trimmed.startsWith('☐ ') || trimmed.startsWith('☑ ')) {
            e.preventDefault();
            execCommand('insertParagraph');
            execCommand('insertText', '☐ ');
            return;
          }
        }
      }
    };

    const handleEditorInput = useCallback(() => {
      const root = editorRef.current;
      if (!root) return;
      ensureParagraphWrapper(root);

      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const node = range.startContainer;

        // Smart typography replacements (-- -> —, ... -> …, -> -> →, <- -> ←, (c) -> ©, (r) -> ®, (tm) -> ™)
        if (smartTypography && node.nodeType === Node.TEXT_NODE) {
          const text = node.nodeValue ?? '';
          const offset = range.startOffset;
          const before = text.slice(0, offset);
          const after = text.slice(offset);
          const rules: Array<[RegExp, string]> = [
            [/--$/, '—'],
            [/\.\.\.$/, '…'],
            [/->$/, '→'],
            [/<-$/, '←'],
            [/\(c\)$/i, '©'],
            [/\(r\)$/i, '®'],
            [/\(tm\)$/i, '™'],
          ];
          for (const [regex, replacement] of rules) {
            if (regex.test(before)) {
              const updatedBefore = before.replace(regex, replacement);
              node.nodeValue = updatedBefore + after;
              const nextRange = document.createRange();
              nextRange.setStart(node, updatedBefore.length);
              nextRange.collapse(true);
              sel.removeAllRanges();
              sel.addRange(nextRange);
              break;
            }
          }
        }

        // Detect Slash Command trigger (`/`) at start of line
        const anchorEl =
          node.nodeType === Node.ELEMENT_NODE
            ? (node as HTMLElement)
            : node.parentElement;
        const block = anchorEl?.closest('p,div') as HTMLElement | null;
        if (block && block !== root) {
          const lineText = (block.textContent ?? '').trim();
          if (/^\/[a-zA-Z0-9À-ÿ-]*$/.test(lineText)) {
            const rect = range.getBoundingClientRect();
            setSlashMenu({
              open: true,
              query: lineText.slice(1),
              selectedIndex: 0,
              top: Math.min(window.innerHeight - 280, Math.max(80, rect.bottom + 8)),
              left: Math.min(window.innerWidth - 280, Math.max(24, rect.left)),
            });
          } else if (slashMenu.open) {
            setSlashMenu((prev) => ({ ...prev, open: false, query: '' }));
          }
        } else if (slashMenu.open) {
          setSlashMenu((prev) => ({ ...prev, open: false, query: '' }));
        }

        // Typewriter mode: smoothly keep active caret line vertically centered
        if (typewriterMode && canvasScrollRef.current) {
          const caretRect = range.getBoundingClientRect();
          const container = canvasScrollRef.current;
          const containerRect = container.getBoundingClientRect();
          if (caretRect.top > 0) {
            const targetCenter = containerRect.top + containerRect.height * 0.45;
            const delta = caretRect.top - targetCenter;
            if (Math.abs(delta) > 28) {
              container.scrollBy({ top: delta, behavior: 'smooth' });
            }
          }
        }
      }

      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = window.setTimeout(() => {
        pushUndoSnapshot();
      }, 450);

      markEdited();
      updateDocumentStats();
    }, [
      markEdited,
      pushUndoSnapshot,
      slashMenu.open,
      smartTypography,
      typewriterMode,
      updateDocumentStats,
    ]);

    // Click inside editor toggles interactive checklist boxes (☐ <-> ☑)
    const handleEditorClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const root = editorRef.current;
        if (!root) return;
        const target = e.target as HTMLElement;
        const block = target.closest('p,li,div') as HTMLElement | null;
        if (!block || !root.contains(block)) return;
        const text = block.textContent ?? '';
        if (!text.startsWith('☐ ') && !text.startsWith('☑ ')) return;

        const rect = block.getBoundingClientRect();
        if (e.clientX - rect.left <= 34) {
          const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
          const firstText = walker.nextNode();
          if (firstText && firstText.nodeValue) {
            if (firstText.nodeValue.startsWith('☐ ')) {
              firstText.nodeValue = '☑ ' + firstText.nodeValue.slice(2);
              block.style.textDecoration = 'line-through';
              block.style.opacity = '0.72';
            } else if (firstText.nodeValue.startsWith('☑ ')) {
              firstText.nodeValue = '☐ ' + firstText.nodeValue.slice(2);
              block.style.textDecoration = '';
              block.style.opacity = '';
            }
            pushUndoSnapshot();
            markEdited();
            updateDocumentStats();
          }
        }
      },
      [markEdited, pushUndoSnapshot, updateDocumentStats]
    );

    const handleEditorPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const htmlData = e.clipboardData.getData('text/html');
      const plainData = e.clipboardData.getData('text/plain');
      if (!htmlData && !plainData) return;

      e.preventDefault();
      if (htmlData) {
        const clean = sanitizeDocxHtml(htmlData);
        execCommand('insertHTML', clean);
      } else {
        const lines = plainData.replace(/\r\n/g, '\n').split('\n');
        if (lines.length <= 1) {
          execCommand('insertText', plainData);
        } else {
          const html = lines
            .map((line) => `<p>${line ? escapeHtml(line) : '<br>'}</p>`)
            .join('');
          execCommand('insertHTML', html);
        }
      }
    };

    const handleInsertTable = (rowsCount: number, colsCount: number) => {
      restoreSavedSelection();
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
      const html = `<table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table><p><br></p>`;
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
      pushUndoSnapshot();
      markEdited();
      updateDocumentStats();
    };

    const handleRemoveTableRow = () => {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const el =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement)
          : anchor?.parentElement;
      const tr = el?.closest('tr');
      const table = el?.closest('table');
      if (!tr || !table) return;
      const totalRows = table.querySelectorAll('tr').length;
      if (totalRows <= 1) {
        table.remove();
      } else {
        tr.remove();
      }
      pushUndoSnapshot();
      markEdited();
      updateDocumentStats();
      syncFormattingState();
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
      pushUndoSnapshot();
      markEdited();
      updateDocumentStats();
    };

    const handleRemoveTableColumn = () => {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const el =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement)
          : anchor?.parentElement;
      const cell = el?.closest('td, th') as HTMLTableCellElement | null;
      const table = el?.closest('table');
      if (!cell || !table) return;
      const colIndex = cell.cellIndex;
      const firstRowCols = table.querySelector('tr')?.children.length ?? 0;
      if (firstRowCols <= 1) {
        table.remove();
      } else {
        table.querySelectorAll('tr').forEach((tr) => {
          const target = tr.children[colIndex];
          if (target) target.remove();
        });
      }
      pushUndoSnapshot();
      markEdited();
      updateDocumentStats();
      syncFormattingState();
    };

    const handleDeleteTable = () => {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const el =
        anchor?.nodeType === Node.ELEMENT_NODE
          ? (anchor as HTMLElement)
          : anchor?.parentElement;
      const table = el?.closest('table');
      if (!table) return;
      table.remove();
      pushUndoSnapshot();
      markEdited();
      updateDocumentStats();
      syncFormattingState();
    };

    const openLinkPopover = useCallback(() => {
      saveCurrentSelection();
      const sel = window.getSelection();
      setLinkLabel(sel ? sel.toString() : '');
      setLinkUrl('https://');
      setActivePopover((prev) => (prev === 'link' ? null : 'link'));
    }, [saveCurrentSelection]);

    const confirmInsertLink = () => {
      const url = linkUrl.trim();
      if (!/^(?:https?|mailto):/i.test(url)) {
        onError('Informe uma URL válida começando com https://, http:// ou mailto:.');
        return;
      }
      restoreSavedSelection();
      const label = escapeHtml(linkLabel.trim() || url);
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
        restoreSavedSelection();
        const { dataUrl, width, height } =
          await rasterImageFileToPngOrJpgDataUrl(file);
        const imgTag = `<p><img src="${dataUrl}" width="${width}" height="${height}" alt="${file.name.replace(/"/g, '')}" style="max-width:100%;height:auto;" /></p><p><br></p>`;
        execCommand('insertHTML', imgTag);
      } catch (err) {
        onError(
          err instanceof Error
            ? `Não foi possível inserir imagem: ${err.message}`
            : 'Falha ao inserir imagem no documento.'
        );
      }
    };

    const jumpToFindMatch = useCallback(
      (direction: 1 | -1) => {
        const root = editorRef.current;
        const q = findQuery.trim();
        if (!root || !q || findCount === 0) return;

        const flags = findCaseSensitive ? 'g' : 'gi';
        const re = new RegExp(escapeRegExp(q), flags);
        const occurrences: Array<{ node: Text; start: number; end: number }> = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let tNode = walker.nextNode() as Text | null;
        while (tNode) {
          const val = tNode.nodeValue ?? '';
          re.lastIndex = 0;
          let m = re.exec(val);
          while (m) {
            occurrences.push({ node: tNode, start: m.index, end: m.index + m[0].length });
            if (m[0].length === 0) break;
            m = re.exec(val);
          }
          tNode = walker.nextNode() as Text | null;
        }
        if (occurrences.length === 0) return;

        const nextIdx = (findMatchIndex + direction + occurrences.length) % occurrences.length;
        setFindMatchIndex(nextIdx);
        const hit = occurrences[nextIdx];
        const range = document.createRange();
        range.setStart(hit.node, hit.start);
        range.setEnd(hit.node, hit.end);
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
        const parentEl = hit.node.parentElement;
        parentEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      },
      [findCaseSensitive, findCount, findMatchIndex, findQuery]
    );

    const replaceInEditorTextNodes = (replaceAll: boolean) => {
      const root = editorRef.current;
      const q = findQuery.trim();
      if (!root || !q) return;

      const flags = replaceAll
        ? findCaseSensitive
          ? 'g'
          : 'gi'
        : findCaseSensitive
          ? ''
          : 'i';
      const re = new RegExp(escapeRegExp(q), flags);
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
        pushUndoSnapshot();
        markEdited();
        updateDocumentStats();
      }
    };

    const scrollToHeading = (headingIndex: number) => {
      const root = docMode === 'read' ? faithfulPreviewRef.current : editorRef.current;
      if (!root) return;
      const selector =
        docMode === 'read'
          ? 'h1, h2, h3, h4, p[class*="heading"], p[class*="Heading"], p[class*="titulo"], p[class*="Titulo"]'
          : 'h1, h2, h3, h4';
      const headings = root.querySelectorAll(selector);
      const target = headings[headingIndex] as HTMLElement | undefined;
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };

    const handlePrintDocument = useCallback(() => {
      const safeHtml =
        docMode === 'read' && faithfulPreviewRef.current
          ? faithfulPreviewRef.current.innerHTML
          : sanitizeDocxHtml(editorRef.current?.innerHTML ?? '<p></p>');
      const printMargin = MARGIN_PRESETS[marginsPreset].printCm;
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
      const doc = iframe.contentDocument;
      if (!doc) {
        iframe.remove();
        return;
      }
      const headerHtml =
        showHeaderFooter && headerText.trim()
          ? `<div style="font-size:9pt;color:#64748b;border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin-bottom:14px">${escapeHtml(headerText.trim())}</div>`
          : '';
      const footerHtml =
        showHeaderFooter && footerText.trim()
          ? `<div style="font-size:9pt;color:#64748b;border-top:1px solid #e2e8f0;padding-top:6px;margin-top:18px">${escapeHtml(footerText.trim())}</div>`
          : '';
      doc.open();
      doc.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${escapeHtml(entry.name)}</title><style>@page{size:A4;margin:${printMargin}}body{font-family:Arial,system-ui,sans-serif;font-size:11pt;line-height:1.5;color:#0f172a}p{margin:0 0 0.7em;min-height:1.2em}h1{font-size:20pt;margin:0.8em 0 0.4em}h2{font-size:16pt;margin:0.8em 0 0.4em}h3{font-size:13pt;margin:0.6em 0 0.3em}table{border-collapse:collapse;width:100%;margin:0.8em 0}td,th{border:1px solid #cbd5e1;padding:6px 10px;text-align:left}th{background:#f1f5f9}blockquote{border-left:3px solid #94a3b8;margin:0.8em 0;padding-left:1em;color:#475569;font-style:italic}img{max-width:100%;height:auto}hr[data-page-break]{page-break-after:always;border:0;height:0;margin:0}</style></head><body>${headerHtml}${safeHtml}${footerHtml}</body></html>`);
      doc.close();
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => iframe.remove(), 1500);
      }, 150);
    }, [docMode, entry.name, footerText, headerText, marginsPreset, showHeaderFooter]);

    // Global pane shortcuts: Ctrl+F (find), Ctrl+K (link), Ctrl+P (print), Escape (close overlays)
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (!isEventInActiveEditorPane(canvasScrollRef.current ?? editorRef.current, e.target)) {
          return;
        }
        const key = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && key === 'f') {
          e.preventDefault();
          setShowFindBar(true);
        } else if ((e.ctrlKey || e.metaKey) && key === 'k' && docMode === 'edit') {
          e.preventDefault();
          openLinkPopover();
        } else if ((e.ctrlKey || e.metaKey) && key === 'p') {
          e.preventDefault();
          handlePrintDocument();
        } else if (e.key === 'Escape') {
          setActivePopover(null);
          if (showFindBar) setShowFindBar(false);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [docMode, handlePrintDocument, openLinkPopover, showFindBar]);

    const handleExportPdf = async () => {
      if (exportingPdf) return;
      setExportingPdf(true);
      setActivePopover(null);
      try {
        const rawHtml = editorRef.current?.innerHTML ?? '<p></p>';
        const safeHtml = sanitizeDocxHtml(rawHtml);
        const pdfBytes = await exportHtmlToPdfBytes(safeHtml, {
          marginX: MARGIN_PRESETS[marginsPreset].pdfMargin,
          headerText: showHeaderFooter ? headerText : undefined,
          footerText: showHeaderFooter ? footerText : undefined,
        });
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
        const fullHtml = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>${escapeHtml(baseName)}</title><style>body{font-family:Arial,system-ui,-apple-system,sans-serif;max-width:780px;margin:2rem auto;padding:0 1.5rem;line-height:1.6;color:#0f172a}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{border:1px solid #cbd5e1;padding:6px 10px;text-align:left}th{background:#f1f5f9}blockquote{border-left:3px solid #94a3b8;margin-left:0;padding-left:1rem;color:#475569}</style></head><body>${bodyHtml}</body></html>`;
        const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
        if (onSaveCompanionFile) {
          await onSaveCompanionFile(`${baseName}.html`, blob, 'text/html;charset=utf-8');
        } else {
          downloadBlobAsFile(blob, `${baseName}.html`, 'text/html;charset=utf-8');
        }
      }
    };

    const readingMinutes = Math.max(1, Math.ceil(wordCount / 200));

    const keepFocus = (e: React.MouseEvent) => {
      e.preventDefault();
    };

    const toolBtn = (active = false) =>
      `p-1.5 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        active
          ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
      }`;

    const pageWidthPx = Math.round((816 * zoomPct) / 100);
    const scaledMarginPx = Math.round((MARGIN_PRESETS[marginsPreset].px * zoomPct) / 100);

    // Menu bar with the familiar document-editor structure. Every item calls
    // an existing editor action; edit-only items are disabled in reading mode.
    const editing = docMode === 'edit';
    const docMenus: MenuBarMenu[] = [
      {
        label: 'Arquivo',
        items: [
          { label: 'Baixar como PDF', onSelect: () => void handleExportPdf() },
          { label: 'Baixar como página web (.html)', onSelect: () => void handleExportHtmlOrTxt('html') },
          { label: 'Baixar como texto (.txt)', onSelect: () => void handleExportHtmlOrTxt('txt') },
          'separator',
          ...(Object.keys(MARGIN_PRESETS) as MarginPreset[]).map((key) => ({
            label: `Margens: ${MARGIN_PRESETS[key].label}`,
            checked: marginsPreset === key,
            onSelect: () => setMarginsPreset(key),
          })),
          'separator',
          { label: 'Imprimir', shortcut: 'Ctrl+P', onSelect: handlePrintDocument },
        ],
      },
      {
        label: 'Editar',
        items: [
          { label: 'Desfazer', shortcut: 'Ctrl+Z', disabled: !editing, onSelect: handleUndoDoc },
          { label: 'Refazer', shortcut: 'Ctrl+Y', disabled: !editing, onSelect: handleRedoDoc },
          'separator',
          { label: 'Recortar', shortcut: 'Ctrl+X', disabled: !editing, onSelect: () => execCommand('cut') },
          { label: 'Copiar', shortcut: 'Ctrl+C', onSelect: () => execCommand('copy') },
          { label: 'Selecionar tudo', shortcut: 'Ctrl+A', onSelect: () => execCommand('selectAll') },
          'separator',
          { label: 'Localizar e substituir', shortcut: 'Ctrl+F', disabled: !editing, onSelect: () => setShowFindBar(true) },
        ],
      },
      {
        label: 'Ver',
        items: [
          { label: 'Modo de edição', checked: editing, onSelect: () => void handleSwitchDocMode('edit') },
          { label: 'Leitura fiel ao original', checked: !editing, onSelect: () => void handleSwitchDocMode('read') },
          'separator',
          { label: 'Estrutura do documento', checked: showOutline, onSelect: () => setShowOutline((v) => !v) },
          { label: 'Régua', checked: showRuler, onSelect: () => setShowRuler((v) => !v) },
          { label: 'Modo sem páginas (leitura fluida)', checked: pagelessMode, onSelect: () => setPagelessMode((v) => !v) },
          { label: 'Modo foco', checked: focusMode, onSelect: () => setFocusMode((v) => !v) },
          { label: 'Máquina de escrever (linha centralizada)', checked: typewriterMode, onSelect: () => setTypewriterMode((v) => !v) },
          'separator',
          { label: 'Folha automática', checked: paperTheme === 'white', onSelect: () => setPaperTheme('white') },
          { label: 'Folha sépia', checked: paperTheme === 'sepia', onSelect: () => setPaperTheme('sepia') },
          { label: 'Folha noturna', checked: paperTheme === 'night', onSelect: () => setPaperTheme('night') },
          'separator',
          ...ZOOM_LEVELS.map((z) => ({ label: `Zoom ${z}%`, checked: zoomPct === z, onSelect: () => setZoomPct(z) })),
        ],
      },
      {
        label: 'Inserir',
        items: [
          { label: 'Imagem…', disabled: !editing, onSelect: () => imageInputRef.current?.click() },
          { label: 'Link…', shortcut: 'Ctrl+K', disabled: !editing, onSelect: openLinkPopover },
          { label: 'Tabela 2 × 2', disabled: !editing, onSelect: () => handleInsertTable(2, 2) },
          { label: 'Tabela 3 × 3', disabled: !editing, onSelect: () => handleInsertTable(3, 3) },
          { label: 'Tabela 4 × 4', disabled: !editing, onSelect: () => handleInsertTable(4, 4) },
          'separator',
          { label: 'Lista de verificação', disabled: !editing, onSelect: insertChecklistParagraph },
          { label: 'Data de hoje', disabled: !editing, onSelect: insertTodayDateText },
          { label: 'Linha horizontal', disabled: !editing, onSelect: () => execCommand('insertHorizontalRule') },
          { label: 'Quebra de página', shortcut: 'Ctrl+Enter', disabled: !editing, onSelect: insertPageBreak },
          'separator',
          { label: 'Cabeçalho e rodapé', checked: showHeaderFooter, disabled: !editing, onSelect: () => setShowHeaderFooter((v) => !v) },
        ],
      },
      {
        label: 'Formatar',
        items: [
          { label: 'Negrito', shortcut: 'Ctrl+B', disabled: !editing, onSelect: () => execCommand('bold') },
          { label: 'Itálico', shortcut: 'Ctrl+I', disabled: !editing, onSelect: () => execCommand('italic') },
          { label: 'Sublinhado', shortcut: 'Ctrl+U', disabled: !editing, onSelect: () => execCommand('underline') },
          { label: 'Tachado', disabled: !editing, onSelect: () => execCommand('strikeThrough') },
          { label: 'Maiúsculas / minúsculas', disabled: !editing, onSelect: cycleSelectedTextCase },
          'separator',
          { label: 'Texto normal', disabled: !editing, onSelect: () => applyBlockStyle('P') },
          { label: 'Título 1', disabled: !editing, onSelect: () => applyBlockStyle('H1') },
          { label: 'Título 2', disabled: !editing, onSelect: () => applyBlockStyle('H2') },
          { label: 'Título 3', disabled: !editing, onSelect: () => applyBlockStyle('H3') },
          { label: 'Citação', disabled: !editing, onSelect: () => applyBlockStyle('BLOCKQUOTE') },
          'separator',
          { label: 'Alinhar à esquerda', shortcut: 'Ctrl+Shift+L', disabled: !editing, onSelect: () => setAlignment('left') },
          { label: 'Centralizar', shortcut: 'Ctrl+Shift+E', disabled: !editing, onSelect: () => setAlignment('center') },
          { label: 'Alinhar à direita', shortcut: 'Ctrl+Shift+R', disabled: !editing, onSelect: () => setAlignment('right') },
          { label: 'Justificar', shortcut: 'Ctrl+Shift+J', disabled: !editing, onSelect: () => setAlignment('justify') },
          'separator',
          ...LINE_HEIGHT_OPTIONS.map((opt) => ({ label: `Espaçamento ${opt.label}`, disabled: !editing, onSelect: () => applyLineHeight(opt.value) })),
          { label: 'Recuo da primeira linha (1,25 cm)', disabled: !editing, onSelect: toggleFirstLineParagraphIndent },
          'separator',
          { label: 'Limpar formatação', shortcut: 'Ctrl+\\', disabled: !editing, onSelect: () => execCommand('removeFormat') },
        ],
      },
      {
        label: 'Ferramentas',
        items: [
          { label: 'Localizar e substituir', shortcut: 'Ctrl+F', disabled: !editing, onSelect: () => setShowFindBar(true) },
          { label: 'Estrutura do documento', checked: showOutline, onSelect: () => setShowOutline((v) => !v) },
        ],
      },
    ];

    return (
      <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950">
        {/* Google Docs Style Rounded Formatting Bar + Mode Switch */}
        <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200/90 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2 pb-1">
            <MenuBar
              menus={docMenus}
              ariaLabel="Menu do documento"
              trailing={
                <button
                  type="button"
                  onClick={() => setMobileToolbarOpen((v) => !v)}
                  aria-expanded={mobileToolbarOpen}
                  aria-label={mobileToolbarOpen ? 'Ocultar barra de formatação' : 'Mostrar barra de formatação'}
                  className={`md:hidden ml-auto shrink-0 w-9 h-8 rounded-md text-[13px] font-semibold border ${mobileToolbarOpen ? 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/60 dark:text-blue-200 dark:border-blue-800' : 'text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'}`}
                >
                  Aa
                </button>
              }
            />
          </div>
          <div className={`relative ${mobileToolbarOpen ? 'flex' : 'hidden'} md:flex items-center flex-wrap gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800`}>
            <div
              className="inline-flex items-center p-0.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 mr-1"
              role="group"
              aria-label="Modo de abertura do documento"
            >
              <button
                type="button"
                onClick={() => void handleSwitchDocMode('read')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  docMode === 'read'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Leitura</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSwitchDocMode('edit')}
                disabled={hydratingEdit}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  docMode === 'edit'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {hydratingEdit ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Pencil className="w-3.5 h-3.5" />
                )}
                <span>Editar</span>
              </button>
            </div>

            {docMode === 'read' ? (
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 ml-1">
                <span>
                  Renderização fiel ao layout original (páginas, cabeçalhos, rodapés e tabelas preservados).
                </span>
                <button
                  type="button"
                  onClick={handlePrintDocument}
                  className={toolBtn()}
                  title="Imprimir visualização fiel (Ctrl+P)"
                  aria-label="Imprimir"
                >
                  <Printer className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <>
                {!focusMode && (
                  <>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={handleUndoDoc}
                  className={toolBtn()}
                  title="Desfazer (Ctrl+Z)"
                  aria-label="Desfazer"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={handleRedoDoc}
                  className={toolBtn()}
                  title="Refazer (Ctrl+Y)"
                  aria-label="Refazer"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handlePrintDocument}
                  className={toolBtn()}
                  title="Imprimir documento (Ctrl+P)"
                  aria-label="Imprimir"
                >
                  <Printer className="w-4 h-4" />
                </button>

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* Zoom */}
                <select
                  value={zoomPct}
                  onChange={(e) =>
                    setZoomPct(Number(e.target.value) as (typeof ZOOM_LEVELS)[number])
                  }
                  aria-label="Zoom do documento"
                  className="h-7 px-1.5 text-xs font-medium rounded-md bg-transparent hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 tabular-nums focus:outline-none"
                >
                  {ZOOM_LEVELS.map((z) => (
                    <option key={z} value={z} className="bg-white dark:bg-slate-900">
                      {z}%
                    </option>
                  ))}
                </select>

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* Google Docs Style Dropdown */}
                <select
                  value={fmt.blockTag}
                  onMouseDown={saveCurrentSelection}
                  onChange={(e) =>
                    applyBlockStyle(
                      e.target.value as ActiveFormattingState['blockTag']
                    )
                  }
                  aria-label="Estilo do parágrafo"
                  className="h-7 px-2 text-xs font-medium rounded-md bg-transparent hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none max-w-[126px]"
                >
                  <option value="P" className="bg-white dark:bg-slate-900">
                    Texto normal
                  </option>
                  <option value="H1" className="bg-white dark:bg-slate-900">
                    Título 1
                  </option>
                  <option value="H2" className="bg-white dark:bg-slate-900">
                    Título 2
                  </option>
                  <option value="H3" className="bg-white dark:bg-slate-900">
                    Título 3
                  </option>
                  <option value="BLOCKQUOTE" className="bg-white dark:bg-slate-900">
                    Citação
                  </option>
                </select>

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* Font Family */}
                <select
                  value={fmt.fontFamily}
                  onMouseDown={saveCurrentSelection}
                  onChange={(e) => applyFontFamily(e.target.value)}
                  aria-label="Fonte"
                  className="h-7 px-2 text-xs font-medium rounded-md bg-transparent hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none max-w-[118px]"
                >
                  {FONT_FAMILIES.map((font) => (
                    <option key={font} value={font} className="bg-white dark:bg-slate-900">
                      {font}
                    </option>
                  ))}
                </select>

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* Google Docs Font Size Stepper + Direct Select */}
                <div className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    onMouseDown={keepFocus}
                    onClick={() => applyFontSizePt(fmt.fontSizePt - 1)}
                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    title="Diminuir tamanho da fonte"
                    aria-label="Diminuir fonte"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <select
                    value={fmt.fontSizePt}
                    onMouseDown={saveCurrentSelection}
                    onChange={(e) => applyFontSizePt(Number(e.target.value))}
                    aria-label="Tamanho da fonte (pt)"
                    title="Tamanho da fonte (pt)"
                    className="h-6 px-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-medium text-slate-800 dark:text-slate-100 tabular-nums focus:outline-none"
                  >
                    {(!FONT_SIZE_PRESETS.includes(fmt.fontSizePt as (typeof FONT_SIZE_PRESETS)[number])
                      ? [fmt.fontSizePt, ...FONT_SIZE_PRESETS]
                      : [...FONT_SIZE_PRESETS]
                    )
                      .sort((a, b) => a - b)
                      .map((pt) => (
                        <option key={pt} value={pt} className="bg-white dark:bg-slate-900">
                          {pt}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onMouseDown={keepFocus}
                    onClick={() => applyFontSizePt(fmt.fontSizePt + 1)}
                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-slate-200/80 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    title="Aumentar tamanho da fonte"
                    aria-label="Aumentar fonte"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* B / I / U / S / Sub / Sup */}
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('bold')}
                  className={toolBtn(fmt.bold)}
                  title="Negrito (Ctrl+B)"
                >
                  <Bold className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('italic')}
                  className={toolBtn(fmt.italic)}
                  title="Itálico (Ctrl+I)"
                >
                  <Italic className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('underline')}
                  className={toolBtn(fmt.underline)}
                  title="Sublinhado (Ctrl+U)"
                >
                  <Underline className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('strikeThrough')}
                  className={toolBtn(fmt.strike)}
                  title="Tachado"
                >
                  <Strikethrough className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('subscript')}
                  className={toolBtn(fmt.subscript)}
                  title="Subscrito (H₂O)"
                >
                  <Subscript className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('superscript')}
                  className={toolBtn(fmt.superscript)}
                  title="Sobrescrito (m²)"
                >
                  <Superscript className="w-4 h-4" />
                </button>

                {/* Text Color Popover */}
                <div className="relative">
                  <button
                    type="button"
                    onMouseDown={keepFocus}
                    onClick={() =>
                      setActivePopover((p) => (p === 'color' ? null : 'color'))
                    }
                    className={toolBtn(activePopover === 'color')}
                    title="Cor do texto"
                  >
                    <Palette className="w-4 h-4" />
                  </button>
                  {activePopover === 'color' && (
                    <div className="absolute left-0 top-full mt-1.5 z-30 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg flex items-center gap-1.5">
                      {TEXT_COLORS.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          title={c.label}
                          onMouseDown={keepFocus}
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
                    onMouseDown={keepFocus}
                    onClick={() =>
                      setActivePopover((p) =>
                        p === 'highlight' ? null : 'highlight'
                      )
                    }
                    className={toolBtn(activePopover === 'highlight')}
                    title="Cor de destaque (marca-texto)"
                  >
                    <Highlighter className="w-4 h-4" />
                  </button>
                  {activePopover === 'highlight' && (
                    <div className="absolute left-0 top-full mt-1.5 z-30 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg flex items-center gap-1.5">
                      {HIGHLIGHT_COLORS.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          title={c.label}
                          onMouseDown={keepFocus}
                          onClick={() => {
                            execCommand('hiliteColor', c.value);
                            setActivePopover(null);
                          }}
                          className="w-5 h-5 rounded border border-slate-300 dark:border-slate-600 hover:scale-110 transition-transform flex items-center justify-center text-[11px]"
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

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* Alignment */}
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => setAlignment('left')}
                  className={toolBtn(fmt.align === 'left')}
                  title="Alinhar à esquerda"
                >
                  <AlignLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => setAlignment('center')}
                  className={toolBtn(fmt.align === 'center')}
                  title="Centralizar"
                >
                  <AlignCenter className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => setAlignment('right')}
                  className={toolBtn(fmt.align === 'right')}
                  title="Alinhar à direita"
                >
                  <AlignRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => setAlignment('justify')}
                  className={toolBtn(fmt.align === 'justify')}
                  title="Justificar"
                >
                  <AlignJustify className="w-4 h-4" />
                </button>

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* Paragraph First-Line Indent (1.25cm ABNT/Docs) + Line Spacing */}
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={toggleFirstLineParagraphIndent}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    fmt.firstLineIndent
                      ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800'
                  }`}
                  title="Recuo de parágrafo na 1ª linha (1,25 cm) — também funciona com a tecla Tab"
                >
                  <Pilcrow className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Parágrafo</span>
                </button>

                {/* Line Spacing Popover */}
                <div className="relative">
                  <button
                    type="button"
                    onMouseDown={keepFocus}
                    onClick={() =>
                      setActivePopover((p) => (p === 'spacing' ? null : 'spacing'))
                    }
                    className={`px-2 py-1 text-[11px] font-medium rounded-md tabular-nums transition-colors ${
                      activePopover === 'spacing'
                        ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800'
                    }`}
                    title="Espaçamento entre linhas"
                  >
                    ↕ {fmt.lineHeight}
                  </button>
                  {activePopover === 'spacing' && (
                    <div className="absolute left-0 top-full mt-1.5 z-30 w-44 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg text-xs">
                      <p className="px-2 py-1 text-[11px] font-medium text-slate-400">
                        Espaçamento entre linhas
                      </p>
                      {LINE_HEIGHT_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onMouseDown={keepFocus}
                          onClick={() => applyLineHeight(opt.value)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg transition-colors ${
                            fmt.lineHeight === opt.value
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Lists & Block Indent */}
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('insertUnorderedList')}
                  className={toolBtn()}
                  title="Lista com marcadores"
                >
                  <List className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('insertOrderedList')}
                  className={toolBtn()}
                  title="Lista numerada"
                >
                  <ListOrdered className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => stepBlockMarginIndent(-1.25)}
                  className={toolBtn()}
                  title="Diminuir recuo (Shift+Tab)"
                >
                  <IndentDecrease className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => stepBlockMarginIndent(1.25)}
                  className={toolBtn()}
                  title="Aumentar recuo"
                >
                  <IndentIncrease className="w-4 h-4" />
                </button>

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* Insert Table Menu */}
                <div className="relative">
                  <button
                    type="button"
                    onMouseDown={saveCurrentSelection}
                    onClick={() =>
                      setActivePopover((p) => (p === 'table' ? null : 'table'))
                    }
                    className={toolBtn(activePopover === 'table')}
                    title="Inserir tabela"
                  >
                    <Table2 className="w-4 h-4" />
                  </button>
                  {activePopover === 'table' && (
                    <div className="absolute left-0 top-full mt-1.5 z-30 p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg w-44 space-y-1 text-xs">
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
                          className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {fmt.inTable && (
                  <>
                    <button
                      type="button"
                      onMouseDown={keepFocus}
                      onClick={handleAddTableRow}
                      className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-medium rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                      title="Adicionar linha abaixo na tabela"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Linha</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={keepFocus}
                      onClick={handleAddTableColumn}
                      className="inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-medium rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300"
                      title="Adicionar coluna à direita na tabela"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Coluna</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={keepFocus}
                      onClick={handleRemoveTableRow}
                      className="px-1.5 py-1 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                      title="Remover linha atual da tabela"
                    >
                      −Linha
                    </button>
                    <button
                      type="button"
                      onMouseDown={keepFocus}
                      onClick={handleRemoveTableColumn}
                      className="px-1.5 py-1 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                      title="Remover coluna atual da tabela"
                    >
                      −Coluna
                    </button>
                    <button
                      type="button"
                      onMouseDown={keepFocus}
                      onClick={handleDeleteTable}
                      className="p-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md"
                      title="Excluir tabela inteira"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}

                {/* Link Popover */}
                <div className="relative">
                  <button
                    type="button"
                    onMouseDown={keepFocus}
                    onClick={openLinkPopover}
                    className={toolBtn(activePopover === 'link')}
                    title="Inserir link"
                  >
                    <Link2 className="w-4 h-4" />
                  </button>
                  {activePopover === 'link' && (
                    <div className="absolute left-0 top-full mt-1.5 z-30 p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg w-72 space-y-2 text-xs">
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
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="url"
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') confirmInsertLink();
                        }}
                        placeholder="https://exemplo.com"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono"
                      />
                      <button
                        type="button"
                        onClick={confirmInsertLink}
                        className="w-full py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium"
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
                  onMouseDown={saveCurrentSelection}
                  onClick={() => imageInputRef.current?.click()}
                  className={toolBtn()}
                  title="Inserir imagem local no documento"
                >
                  <ImagePlus className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onMouseDown={keepFocus}
                  onClick={() => execCommand('removeFormat')}
                  className={toolBtn()}
                  title="Limpar formatação"
                >
                  <RemoveFormatting className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onMouseDown={saveCurrentSelection}
                  onClick={insertCalloutBox}
                  className={toolBtn()}
                  title="Inserir caixa de destaque (ou /callout)"
                >
                  <Info className="w-4 h-4" />
                </button>

                <div className="w-px h-5 bg-slate-300/80 dark:bg-slate-700 mx-1" />

                {/* Quebra de página */}
                <button
                  type="button"
                  onMouseDown={saveCurrentSelection}
                  onClick={insertPageBreak}
                  className={toolBtn()}
                  title="Inserir quebra de página (Ctrl+Enter)"
                >
                  <SeparatorHorizontal className="w-4 h-4" />
                </button>

                {/* Margens */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() =>
                      setActivePopover((p) => (p === 'margins' ? null : 'margins'))
                    }
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors ${
                      activePopover === 'margins'
                        ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800'
                    }`}
                    title="Configurar margens da página"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">
                      {MARGIN_PRESETS[marginsPreset].shortLabel}
                    </span>
                  </button>
                  {activePopover === 'margins' && (
                    <div className="absolute left-0 top-full mt-1.5 z-30 w-44 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg text-xs">
                      <p className="px-2 py-1 text-[11px] font-medium text-slate-400">
                        Margens A4
                      </p>
                      {(Object.keys(MARGIN_PRESETS) as MarginPreset[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            setMarginsPreset(key);
                            setActivePopover(null);
                            markEdited();
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg transition-colors ${
                            marginsPreset === key
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {MARGIN_PRESETS[key].label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Cabeçalho & Rodapé */}
                <button
                  type="button"
                  onClick={() => setShowHeaderFooter((v) => !v)}
                  className={toolBtn(showHeaderFooter)}
                  title="Ativar cabeçalho e rodapé da página"
                >
                  <PanelTop className="w-4 h-4" />
                </button>
                  </>
                )}

            <div className="flex items-center flex-wrap gap-1 ml-auto">
              <button
                type="button"
                onClick={() => setShowOutline((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg transition-colors ${
                  showOutline
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
                title="Mostrar/ocultar estrutura de tópicos"
              >
                <ListTree className="w-3.5 h-3.5" />
                <span className="hidden 2xl:inline">Estrutura</span>
              </button>

              <button
                type="button"
                onClick={() => setShowRuler((v) => !v)}
                className={`hidden sm:inline-flex items-center px-2 py-1 text-[11px] font-medium rounded-lg transition-colors ${
                  showRuler
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
                title="Mostrar/ocultar régua horizontal"
              >
                Régua
              </button>

              <button
                type="button"
                onClick={() => setShowFindBar((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg transition-colors ${
                  showFindBar
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
                title="Localizar e substituir (Ctrl+F)"
              >
                <Search className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setFocusMode((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg transition-colors ${
                  focusMode
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/70 dark:text-blue-200'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
                title="Alternar modo foco"
              >
                <BookOpen className="w-3.5 h-3.5" />
              </button>

              {/* Export dropdown */}
              <div className="relative">
                <button
                  type="button"
                  disabled={loading || exportingPdf}
                  onClick={() =>
                    setActivePopover((p) => (p === 'export' ? null : 'export'))
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {exportingPdf ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileDown className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                  )}
                  <span>Exportar</span>
                </button>
                {activePopover === 'export' && (
                  <div className="absolute right-0 top-full mt-1.5 z-30 w-48 p-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg text-xs space-y-0.5">
                    <button
                      type="button"
                      onClick={() => void handleExportPdf()}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <FileDown className="w-3.5 h-3.5 text-red-600" />
                      <span>PDF (A4 paginado)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportHtmlOrTxt('html')}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <FileCode2 className="w-3.5 h-3.5 text-blue-600" />
                      <span>Página Web (.html)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportHtmlOrTxt('txt')}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-500" />
                      <span>Texto puro (.txt)</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="h-5 w-px bg-slate-300/70 dark:bg-slate-700 mx-0.5" />

              {/* Checklist & Date Quick Insert + Smart Typography + Typewriter + Paper Tone */}
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertChecklistParagraph();
                }}
                className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                title="Inserir item de checklist interativo (ou digite [] + espaço)"
              >
                <CheckSquare className="w-4 h-4" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertTodayDateText();
                }}
                className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                title="Inserir data de hoje por extenso"
              >
                <Calendar className="w-4 h-4" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  cycleSelectedTextCase();
                }}
                className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                title="Alternar MAIÚSCULAS / minúsculas / título no texto selecionado"
              >
                <CaseSensitive className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setTypewriterMode((v) => !v)}
                className={`px-2 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                  typewriterMode
                    ? 'bg-blue-100/90 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
                title="Modo máquina de escrever: mantém a linha em digitação sempre centralizada na tela"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Máquina</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setPaperTheme((prev) =>
                    prev === 'white' ? 'sepia' : prev === 'sepia' ? 'night' : 'white'
                  )
                }
                className="px-2 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                title="Tom da folha: automático (segue o tema do app), sépia ou noturno"
              >
                {paperTheme === 'night' ? (
                  <Moon className="w-3.5 h-3.5 text-blue-500" />
                ) : (
                  <Sun
                    className={`w-3.5 h-3.5 ${
                      paperTheme === 'sepia' ? 'text-amber-600' : 'text-slate-500'
                    }`}
                  />
                )}
                <span className="hidden xl:inline">
                  {paperTheme === 'white'
                    ? 'Folha automática'
                    : paperTheme === 'sepia'
                      ? 'Sépia'
                      : 'Noturno'}
                </span>
              </button>
            </div>
              </>
            )}
          </div>
        </div>

        {/* Google Docs Horizontal Ruler (cm) */}
        {docMode === 'edit' && showRuler && !focusMode && !loading && (
          <div className="hidden sm:flex items-center justify-center bg-white dark:bg-slate-900 border-b border-slate-200/90 dark:border-slate-800 h-6 select-none overflow-hidden shrink-0">
            <div
              className="relative h-full flex items-center text-[11px] font-mono text-slate-400 dark:text-slate-500"
              style={{ width: `${pageWidthPx}px` }}
            >
              {/* Shaded left/right page margins (scaled with zoomPct) */}
              <div
                style={{ width: `${scaledMarginPx}px` }}
                className="absolute inset-y-0 left-0 bg-slate-100 dark:bg-slate-800/80 border-r border-slate-200 dark:border-slate-700 transition-all"
              />
              <div
                style={{ width: `${scaledMarginPx}px` }}
                className="absolute inset-y-0 right-0 bg-slate-100 dark:bg-slate-800/80 border-l border-slate-200 dark:border-slate-700 transition-all"
              />
              {/* First-line indent indicator triangle */}
              <div
                className="absolute top-0.5 w-2.5 h-1.5 bg-blue-500 rounded-xs transition-all"
                style={{
                  left: `${scaledMarginPx + (fmt.firstLineIndent ? Math.round((44 * zoomPct) / 100) : 0)}px`,
                }}
                title={
                  fmt.firstLineIndent
                    ? 'Recuo de 1ª linha ativo (1,25 cm)'
                    : 'Sem recuo de 1ª linha (pressione Tab ou clique em Parágrafo)'
                }
              />
              <div
                style={{ paddingLeft: `${scaledMarginPx}px`, paddingRight: `${scaledMarginPx}px` }}
                className="relative z-10 w-full flex justify-between transition-all"
              >
                {Array.from({ length: 17 }, (_, cm) => (
                  <div key={cm} className="flex flex-col items-center">
                    <span>{cm}</span>
                    <span className="w-px h-1.5 bg-slate-300 dark:bg-slate-600" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Find & Replace Bar */}
        {showFindBar && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToFindMatch(e.shiftKey ? -1 : 1);
                  }
                }}
                placeholder="Localizar no documento..."
                autoFocus
                className="w-48 pl-8 pr-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              onClick={() => setFindCaseSensitive((v) => !v)}
              aria-pressed={findCaseSensitive}
              title="Diferenciar maiúsculas de minúsculas"
              className={`px-2 py-1 rounded-md font-mono text-[11px] border transition-colors ${
                findCaseSensitive
                  ? 'bg-blue-100 border-blue-300 text-blue-800 dark:bg-blue-900/60 dark:border-blue-700 dark:text-blue-200'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              Aa
            </button>
            <div className="inline-flex items-center gap-0.5">
              <button
                type="button"
                disabled={findCount === 0}
                onClick={() => jumpToFindMatch(-1)}
                title="Ocorrência anterior (Shift+Enter)"
                aria-label="Ocorrência anterior"
                className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={findCount === 0}
                onClick={() => jumpToFindMatch(1)}
                title="Próxima ocorrência (Enter)"
                aria-label="Próxima ocorrência"
                className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <span className="text-slate-500 dark:text-slate-400 tabular-nums min-w-[82px]">
              {findQuery.trim()
                ? findCount > 0
                  ? `${findMatchIndex + 1} de ${findCount}`
                  : '0 ocorrências'
                : 'Digite para buscar'}
            </span>
            <div className="relative">
              <Replace className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                placeholder="Substituir por..."
                className="w-44 pl-8 pr-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              disabled={findCount === 0}
              onClick={() => replaceInEditorTextNodes(false)}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
            >
              Substituir 1ª
            </button>
            <button
              type="button"
              disabled={findCount === 0}
              onClick={() => replaceInEditorTextNodes(true)}
              className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-40"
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
          <div className="flex items-center justify-between gap-2 px-4 py-1.5 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200/80 dark:border-amber-900/60 shrink-0">
            <span className="truncate">
              Aviso de conversão Mammoth: {warnings.join(' · ')}
            </span>
            <button
              type="button"
              onClick={() => setWarnings([])}
              className="p-0.5 text-amber-700 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-100 shrink-0"
              aria-label="Fechar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Main Workspace: Google Docs Left Document Outline + A4/Pageless Paper Sheet */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {showOutline && !focusMode && !loading && (
            <aside className="hidden lg:flex flex-col w-56 shrink-0 bg-slate-50 dark:bg-slate-950 border-r border-slate-200/80 dark:border-slate-800 overflow-y-auto p-3.5">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-2 px-1">
                Estrutura do documento
              </div>
              {outline.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500 px-1 leading-relaxed">
                  Os títulos (Título 1, 2 ou 3) adicionados ao documento aparecerão aqui.
                </p>
              ) : (
                <nav className="space-y-0.5">
                  {outline.map((item) => (
                    <button
                      key={`${item.index}-${item.text}`}
                      type="button"
                      onClick={() => scrollToHeading(item.index)}
                      className="w-full text-left py-1.5 px-2 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white truncate transition-colors"
                      style={{ paddingLeft: `${(item.level - 1) * 12 + 8}px` }}
                      title={item.text}
                    >
                      {item.text}
                    </button>
                  ))}
                </nav>
              )}
            </aside>
          )}

          {/* Document A4 Paper Canvas */}
          <div
            ref={canvasScrollRef}
            tabIndex={0}
            role="region"
            aria-label="Página do documento"
            className={`relative flex-1 overflow-y-auto px-4 sm:px-8 ${
              typewriterMode ? 'py-[32vh]' : 'py-6'
            }`}
            onClick={(e) => {
              // Clicking the paper desk outside the text focuses the editor cleanly
              if (e.target === e.currentTarget) {
                editorRef.current?.focus();
              }
            }}
          >
            {/* Floating Selection Bubble Toolbar */}
            {bubbleMenu.visible && (
              <div
                style={{
                  top: `${bubbleMenu.top}px`,
                  left: `${bubbleMenu.left}px`,
                }}
                onMouseDown={(e) => e.preventDefault()}
                className="fixed z-50 -translate-x-1/2 flex items-center gap-0.5 px-1.5 py-1 rounded-xl bg-slate-900/95 dark:bg-slate-800/95 text-white shadow-xl border border-slate-700/80 backdrop-blur-xs"
                role="toolbar"
                aria-label="Formatação rápida da seleção"
              >
                <button
                  type="button"
                  onClick={() => execCommand('bold')}
                  className={`p-1.5 rounded-lg hover:bg-slate-700/80 ${
                    fmt.bold ? 'bg-blue-600 text-white' : ''
                  }`}
                  title="Negrito (Ctrl+B)"
                >
                  <Bold className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => execCommand('italic')}
                  className={`p-1.5 rounded-lg hover:bg-slate-700/80 ${
                    fmt.italic ? 'bg-blue-600 text-white' : ''
                  }`}
                  title="Itálico (Ctrl+I)"
                >
                  <Italic className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => execCommand('underline')}
                  className={`p-1.5 rounded-lg hover:bg-slate-700/80 ${
                    fmt.underline ? 'bg-blue-600 text-white' : ''
                  }`}
                  title="Sublinhado (Ctrl+U)"
                >
                  <Underline className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => execCommand('strikeThrough')}
                  className={`p-1.5 rounded-lg hover:bg-slate-700/80 ${
                    fmt.strike ? 'bg-blue-600 text-white' : ''
                  }`}
                  title="Tachado"
                >
                  <Strikethrough className="w-3.5 h-3.5" />
                </button>
                <div className="h-4 w-px bg-slate-700 mx-0.5" />
                <button
                  type="button"
                  onClick={() => execCommand('hiliteColor', '#fef08a')}
                  className="p-1.5 rounded-lg hover:bg-slate-700/80 text-amber-300"
                  title="Marca-texto amarelo"
                >
                  <Highlighter className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => applyBlockStyle('H1')}
                  className={`p-1.5 rounded-lg hover:bg-slate-700/80 ${
                    fmt.blockTag === 'H1' ? 'bg-blue-600 text-white' : ''
                  }`}
                  title="Título 1"
                >
                  <Heading1 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => applyBlockStyle('H2')}
                  className={`p-1.5 rounded-lg hover:bg-slate-700/80 ${
                    fmt.blockTag === 'H2' ? 'bg-blue-600 text-white' : ''
                  }`}
                  title="Título 2"
                >
                  <Heading2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => applyBlockStyle('BLOCKQUOTE')}
                  className={`p-1.5 rounded-lg hover:bg-slate-700/80 ${
                    fmt.blockTag === 'BLOCKQUOTE' ? 'bg-blue-600 text-white' : ''
                  }`}
                  title="Citação"
                >
                  <Quote className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={cycleSelectedTextCase}
                  className="p-1.5 rounded-lg hover:bg-slate-700/80"
                  title="Alternar MAIÚSCULAS / minúsculas / título"
                >
                  <CaseSensitive className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={openLinkPopover}
                  className="p-1.5 rounded-lg hover:bg-slate-700/80"
                  title="Inserir link"
                >
                  <Link2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => execCommand('removeFormat')}
                  className="p-1.5 rounded-lg hover:bg-slate-700/80 text-slate-300"
                  title="Limpar formatação"
                >
                  <RemoveFormatting className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Slash Command Menu (`/`) */}
            {slashMenu.open && filteredSlashCommands.length > 0 && (
              <div
                style={{
                  top: `${slashMenu.top}px`,
                  left: `${slashMenu.left}px`,
                }}
                onMouseDown={(e) => e.preventDefault()}
                className="fixed z-50 w-68 max-h-72 overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-1.5 text-xs"
                role="listbox"
                aria-label="Comandos rápidos de bloco (/)"
              >
                <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400 flex items-center justify-between">
                  <span>Inserir bloco rápido</span>
                  <span className="font-mono text-[11px]">↑↓ Enter</span>
                </div>
                {filteredSlashCommands.map((cmd, idx) => {
                  const active = idx === slashMenu.selectedIndex;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      onClick={() => executeSlashCommand(cmd.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-medium'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {cmd.id === 'h1' ? (
                          <Heading1 className="w-3.5 h-3.5 shrink-0 text-blue-600" />
                        ) : cmd.id === 'h2' ? (
                          <Heading2 className="w-3.5 h-3.5 shrink-0 text-blue-600" />
                        ) : cmd.id === 'h3' ? (
                          <Heading3 className="w-3.5 h-3.5 shrink-0 text-blue-600" />
                        ) : cmd.id === 'checklist' ? (
                          <CheckSquare className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                        ) : cmd.id === 'quote' ? (
                          <Quote className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                        ) : cmd.id === 'date' ? (
                          <Calendar className="w-3.5 h-3.5 shrink-0 text-blue-600" />
                        ) : (
                          <Type className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                        )}
                        <span className="truncate">{cmd.label}</span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                        {cmd.shortcut}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Faithful Read Mode Container (always mounted so refs are never null) */}
            <div
              className={
                docMode === 'read' ? 'mx-auto max-w-6xl block' : 'hidden'
              }
            >
              {loading ? (
                <div className="flex flex-col items-center justify-center py-28 gap-2 text-sm text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                  <span>Renderizando layout fiel do Word...</span>
                </div>
              ) : null}
              <div
                ref={faithfulPreviewRef}
                style={
                  zoomPct !== 100
                    ? { zoom: zoomPct / 100 }
                    : undefined
                }
                className={`overflow-x-auto [&_.docx-wrapper]:bg-transparent [&_.docx-wrapper]:p-0 [&_section.docx]:mx-auto [&_section.docx]:shadow-md [&_section.docx]:mb-6 [&_section.docx]:bg-white [&_section.docx]:text-slate-900 [&_section.docx]:rounded-[2px] ${
                  loading ? 'hidden' : 'block'
                }`}
              />
            </div>

            {/* Editable A4 / Pageless Paper Sheet (always mounted so editorRef.current is never null and edits persist across mode toggles) */}
            <div
              className={`${
                docMode === 'edit' ? 'flex' : 'hidden'
              } relative mx-auto ${
                pagelessMode
                  ? 'min-h-[820px] rounded-xl border-transparent shadow-none'
                  : 'min-h-[1056px] border shadow-[0_1px_3px_rgba(15,23,42,0.08),0_4px_16px_rgba(15,23,42,0.04)] rounded-[2px]'
              } flex-col ${
                paperTheme === 'sepia'
                  ? 'bg-[#fbf7ee] border-[#e6dcc6] text-[#2c2216]'
                  : paperTheme === 'night'
                    ? 'bg-[#111827] border-slate-800 text-slate-100'
                    : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800 text-slate-900 dark:text-slate-100'
              } ${MARGIN_PRESETS[marginsPreset].paperPadClass} transition-all`}
              style={{
                width: '100%',
                maxWidth: pagelessMode
                  ? `${Math.round((1120 * zoomPct) / 100)}px`
                  : `${pageWidthPx}px`,
                fontSize: `${zoomPct}%`,
                paddingLeft: pagelessMode ? '32px' : `${scaledMarginPx}px`,
                paddingRight: pagelessMode ? '32px' : `${scaledMarginPx}px`,
                backgroundImage:
                  !pagelessMode && totalPagesCount > 1
                    ? 'repeating-linear-gradient(to bottom, transparent 0px, transparent 1054px, rgba(148, 163, 184, 0.22) 1055px, transparent 1056px)'
                    : undefined,
              }}
            >
              {showHeaderFooter && !loading && (
                <div className="mb-5 pb-2 border-b border-dashed border-slate-200 dark:border-slate-700">
                  <input
                    type="text"
                    value={headerText}
                    onChange={(e) => {
                      setHeaderText(e.target.value);
                      onDirtyChange(true);
                    }}
                    placeholder="Cabeçalho do documento (exportado no .docx e PDF)..."
                    className="w-full text-xs text-slate-500 dark:text-slate-400 bg-transparent focus:outline-none placeholder:text-slate-300 dark:placeholder:text-slate-600"
                  />
                </div>
              )}

              {loading ? (
                <div className="flex flex-col items-center justify-center py-28 gap-2 text-sm text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                  <span>Carregando documento Word...</span>
                </div>
              ) : null}

              <div
                ref={editorRef}
                contentEditable={!loading}
                suppressContentEditableWarning
                spellCheck
                onFocus={() => {
                  try {
                    document.execCommand('defaultParagraphSeparator', false, 'p');
                  } catch {
                    // Ignore
                  }
                  if (editorRef.current) {
                    ensureParagraphWrapper(editorRef.current);
                  }
                  syncFormattingState();
                }}
                onClick={handleEditorClick}
                onKeyDown={handleEditorKeyDown}
                onPaste={handleEditorPaste}
                onKeyUp={syncFormattingState}
                onMouseUp={syncFormattingState}
                onInput={handleEditorInput}
                className={`ld-prose flex-1 outline-none min-h-[780px] ${
                  paperTheme === 'sepia'
                    ? 'text-[#2c2216]'
                    : paperTheme === 'night'
                      ? 'text-slate-100'
                      : 'text-slate-900 dark:text-slate-100'
                } ${loading ? 'hidden' : 'block'}`}
                aria-label="Editor de documento Word"
              />

              {showHeaderFooter && !loading && (
                <div className="mt-6 pt-2 border-t border-dashed border-slate-200 dark:border-slate-700">
                  <input
                    type="text"
                    value={footerText}
                    onChange={(e) => {
                      setFooterText(e.target.value);
                      onDirtyChange(true);
                    }}
                    placeholder="Rodapé do documento (exportado no .docx e PDF)..."
                    className="w-full text-xs text-slate-500 dark:text-slate-400 bg-transparent focus:outline-none placeholder:text-slate-300 dark:placeholder:text-slate-600"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Compact Elite Status Bar */}
        <div className="flex items-center justify-between gap-4 px-4 py-1.5 whitespace-nowrap overflow-hidden bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              Página {Math.min(currentPageNum, Math.max(totalPagesCount, pageBreaksCount + 1))} de {Math.max(totalPagesCount, pageBreaksCount + 1)}
            </span>
            <span aria-hidden="true">·</span>
            <span>{wordCount} palavras</span>
            <span aria-hidden="true">·</span>
            <span>{charCount} caracteres</span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">{paragraphCount} parágrafos</span>
          </div>
          <div className="flex items-center gap-3">
            <label
              className="hidden lg:inline-flex items-center gap-1.5 cursor-pointer select-none"
              title="Converte automaticamente -- em travessão (—), ... em reticências (…), -> em seta (→) e atalhos Markdown (#, -, 1., [])"
            >
              <input
                type="checkbox"
                checked={smartTypography}
                onChange={(e) => setSmartTypography(e.target.checked)}
                className="w-3 h-3 rounded accent-blue-600"
              />
              <span>Autoformatação</span>
            </label>
            <span>
              ~{readingMinutes} min leitura · ~{Math.max(1, Math.ceil(wordCount / 130))} min fala
            </span>
            <span className="hidden xl:inline text-slate-500 dark:text-slate-400">
              Digite <kbd className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px]">/</kbd> para comandos · <kbd className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px]">Tab</kbd> recuo
            </span>
          </div>
        </div>
      </div>
    );
  }
);
