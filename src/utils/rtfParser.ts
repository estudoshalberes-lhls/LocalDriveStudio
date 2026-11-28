import { sanitizeHtmlContent } from './fileHelpers';

interface RtfStyleState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  skip: boolean;
}

const SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'footer',
  'headerl',
  'headerr',
  'headerf',
  'footerl',
  'footerr',
  'footerf',
  'footnote',
  'fldinst',
  'xmlopen',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'rsidtbl',
  'listtable',
  'listoverridetable',
  'pgdsctbl',
  'generator',
]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeWindows1252Byte(byte: number): string {
  try {
    return new TextDecoder('windows-1252').decode(new Uint8Array([byte]));
  } catch {
    return String.fromCharCode(byte);
  }
}

/**
 * Pure TypeScript RTF-to-HTML parser for faithful local RTF reading.
 * Handles Windows-1252 hex escapes (\'hh), Unicode escapes (\uN),
 * paragraph/line breaks, tabs, and bold/italic/underline spans.
 */
export function parseRtfToSafeHtml(rawRtf: string): {
  html: string;
  plainText: string;
} {
  const stack: RtfStyleState[] = [];
  let state: RtfStyleState = {
    bold: false,
    italic: false,
    underline: false,
    skip: false,
  };

  let unicodeSkipCount = 1;
  let pendingSkipChars = 0;

  interface SpanChunk {
    text: string;
    bold: boolean;
    italic: boolean;
    underline: boolean;
  }

  const paragraphs: SpanChunk[][] = [[]];

  const appendChar = (ch: string) => {
    if (state.skip) return;
    if (pendingSkipChars > 0) {
      pendingSkipChars -= 1;
      return;
    }
    const currentPara = paragraphs[paragraphs.length - 1];
    const last = currentPara[currentPara.length - 1];
    if (
      last &&
      last.bold === state.bold &&
      last.italic === state.italic &&
      last.underline === state.underline
    ) {
      last.text += ch;
    } else {
      currentPara.push({
        text: ch,
        bold: state.bold,
        italic: state.italic,
        underline: state.underline,
      });
    }
  };

  let i = 0;
  const len = rawRtf.length;

  while (i < len) {
    const ch = rawRtf[i];

    if (ch === '{') {
      stack.push({ ...state });
      i += 1;
      continue;
    }

    if (ch === '}') {
      state = stack.pop() ?? {
        bold: false,
        italic: false,
        underline: false,
        skip: false,
      };
      pendingSkipChars = 0;
      i += 1;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }

    if (ch === '\\') {
      i += 1;
      if (i >= len) break;
      const next = rawRtf[i];

      // Ignorable destination marker \*
      if (next === '*') {
        state.skip = true;
        i += 1;
        continue;
      }

      // Hex escape \'hh
      if (next === "'") {
        const hex = rawRtf.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          appendChar(decodeWindows1252Byte(parseInt(hex, 16)));
          i += 3;
          continue;
        }
      }

      // Literal escaped characters \\ \{ \}
      if (next === '\\' || next === '{' || next === '}') {
        appendChar(next);
        i += 1;
        continue;
      }

      if (next === '~') {
        appendChar('\u00A0');
        i += 1;
        continue;
      }
      if (next === '_') {
        appendChar('-');
        i += 1;
        continue;
      }
      if (next === '-') {
        i += 1;
        continue;
      }

      // Control word: [a-zA-Z]+ followed by optional numeric parameter and optional delimiter space
      const wordMatch = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rawRtf.slice(i));
      if (!wordMatch) {
        i += 1;
        continue;
      }

      const word = wordMatch[1];
      const paramStr = wordMatch[2];
      const param = paramStr !== undefined ? parseInt(paramStr, 10) : undefined;
      i += wordMatch[0].length;

      if (SKIP_DESTINATIONS.has(word)) {
        state.skip = true;
        continue;
      }

      if (state.skip) continue;

      switch (word) {
        case 'par':
        case 'page':
          paragraphs.push([]);
          break;
        case 'line':
          appendChar('\n');
          break;
        case 'tab':
          appendChar('\t');
          break;
        case 'emdash':
          appendChar('—');
          break;
        case 'endash':
          appendChar('–');
          break;
        case 'lquote':
          appendChar('‘');
          break;
        case 'rquote':
          appendChar('’');
          break;
        case 'ldblquote':
          appendChar('“');
          break;
        case 'rdblquote':
          appendChar('”');
          break;
        case 'bullet':
          appendChar('•');
          break;
        case 'b':
          state.bold = param !== 0;
          break;
        case 'i':
          state.italic = param !== 0;
          break;
        case 'ul':
          state.underline = param !== 0;
          break;
        case 'ulnone':
          state.underline = false;
          break;
        case 'plain':
          state.bold = false;
          state.italic = false;
          state.underline = false;
          break;
        case 'uc':
          if (param !== undefined && param >= 0) {
            unicodeSkipCount = param;
          }
          break;
        case 'u':
          if (param !== undefined) {
            const code = param < 0 ? param + 65536 : param;
            appendChar(String.fromCodePoint(code));
            pendingSkipChars = unicodeSkipCount;
          }
          break;
        default:
          break;
      }
      continue;
    }

    appendChar(ch);
    i += 1;
  }

  const plainLines: string[] = [];
  const htmlParas = paragraphs.map((chunks) => {
    const lineText = chunks.map((c) => c.text).join('');
    plainLines.push(lineText);
    if (!lineText.trim()) {
      return '<p><br/></p>';
    }
    const inner = chunks
      .map((c) => {
        let frag = escapeHtml(c.text).replace(/\n/g, '<br/>').replace(/\t/g, '&emsp;');
        if (c.underline) frag = `<u>${frag}</u>`;
        if (c.italic) frag = `<em>${frag}</em>`;
        if (c.bold) frag = `<strong>${frag}</strong>`;
        return frag;
      })
      .join('');
    return `<p>${inner}</p>`;
  });

  return {
    html: sanitizeHtmlContent(htmlParas.join('\n')),
    plainText: plainLines.join('\n'),
  };
}
